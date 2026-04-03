const {
  appendFileLines,
  buildPaths,
  ensureDir,
  fmtDateForFile,
  fmtDateTime,
  launchTwitterContext,
  loadConfig,
  logLine,
  nowIso,
  safeDate,
  sha1,
  writeJson,
} = require("./twitter-common");

function statusIdFromLink(link) {
  const match = String(link || "").match(/\/status\/(\d+)/i);
  return match ? match[1] : "";
}

function normalizeTweet(raw, username, baseUrl) {
  const relativeLink = String(raw.link || "");
  const link = relativeLink.startsWith("http") ? relativeLink : `${baseUrl}${relativeLink}`;
  const publishedAt = safeDate(raw.publishedAt);
  const idSource = raw.statusId || statusIdFromLink(link) || `${username}:${raw.text}:${publishedAt}`;
  return {
    id: sha1(idSource).slice(0, 16),
    username,
    displayName: raw.displayName || username,
    text: String(raw.text || "").replace(/\s+/g, " ").trim(),
    link,
    statusId: raw.statusId || statusIdFromLink(link),
    publishedAt,
    fetchedAt: nowIso(),
  };
}

async function extractVisibleTweets(page, username, baseUrl) {
  const rows = await page.evaluate((targetUser) => {
    const items = [];
    const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));

    for (const article of articles) {
      const statusAnchor = Array.from(article.querySelectorAll('a[href*="/status/"]')).find((node) => {
        const href = node.getAttribute("href") || "";
        return /\/status\/\d+/i.test(href);
      });

      if (!statusAnchor) {
        continue;
      }

      const href = statusAnchor.getAttribute("href") || "";
      const match = href.match(/^\/([^\/?#]+)\/status\/(\d+)/i);
      if (!match) {
        continue;
      }

      const articleUser = match[1];
      const statusId = match[2];
      if (articleUser.toLowerCase() !== targetUser.toLowerCase()) {
        continue;
      }

      const tweetTextNode = article.querySelector('[data-testid="tweetText"]');
      const timeNode = article.querySelector("time");
      const displayNameNode = article.querySelector('div[data-testid="User-Name"] span');
      const tweetText = tweetTextNode ? tweetTextNode.innerText.trim() : article.innerText.trim();

      items.push({
        username: articleUser,
        statusId,
        link: href,
        publishedAt: timeNode ? timeNode.getAttribute("datetime") || "" : "",
        displayName: displayNameNode ? displayNameNode.textContent.trim() : articleUser,
        text: tweetText,
      });
    }

    return items;
  }, username);

  return rows
    .map((row) => normalizeTweet(row, username, baseUrl))
    .filter((row) => row.text || row.link);
}

async function scrapeUserTimeline(page, username, config) {
  const profileUrl = `${config.baseUrl}/${encodeURIComponent(username)}`;
  await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

  const currentUrl = page.url();
  if (/\/i\/flow\/login|\/login/i.test(currentUrl)) {
    throw new Error("twitter session is not authenticated");
  }

  await page.waitForSelector('article[data-testid="tweet"]', { timeout: 30000 });

  const tweetsById = new Map();
  for (let round = 0; round < config.scrollRounds; round += 1) {
    const visibleTweets = await extractVisibleTweets(page, username, config.baseUrl);
    for (const tweet of visibleTweets) {
      if (!tweet.id || tweetsById.has(tweet.id)) {
        continue;
      }
      tweetsById.set(tweet.id, tweet);
    }

    if (tweetsById.size >= config.maxItemsPerUser) {
      break;
    }

    await page.evaluate(() => {
      window.scrollBy(0, window.innerHeight * 0.9);
    });
    await page.waitForTimeout(config.scrollDelayMs);
  }

  return Array.from(tweetsById.values())
    .sort((a, b) => {
      const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return tb - ta;
    })
    .slice(0, config.maxItemsPerUser);
}

async function readKnownIds(jsonlPath) {
  try {
    const rows = await require("node:fs/promises").readFile(jsonlPath, "utf-8");
    const ids = new Set();
    for (const line of rows.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      try {
        const row = JSON.parse(trimmed);
        if (row && row.id) {
          ids.add(String(row.id));
        }
      } catch {
        continue;
      }
    }
    return ids;
  } catch {
    return new Set();
  }
}

async function readAllRows(jsonlPath) {
  try {
    const rows = await require("node:fs/promises").readFile(jsonlPath, "utf-8");
    return rows
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function toJsonlLines(rows) {
  return rows.map((row) => JSON.stringify(row));
}

function formatTweetLine(tweet) {
  const dt = tweet.publishedAt ? fmtDateTime(new Date(tweet.publishedAt)) : "unknown_time";
  const text = String(tweet.text || "").replace(/\s+/g, " ").trim() || "(empty)";
  return `- [${dt}] ${text}${tweet.link ? `\n  Link: ${tweet.link}` : ""}`;
}

async function writeDailyMarkdown(userDir, username, sourceUrl, newTweets) {
  if (!newTweets.length) {
    return null;
  }

  const dateKey = fmtDateForFile(new Date());
  const mdPath = require("node:path").join(userDir, `${dateKey}.md`);
  const lines = [
    `# @${username} Daily Crawl`,
    "",
    `- Date: ${dateKey}`,
    `- Crawl Time: ${fmtDateTime(new Date())}`,
    `- Source: ${sourceUrl}`,
    `- New Items: ${newTweets.length}`,
    "",
    "## New Content",
    "",
    ...newTweets.map((tweet) => formatTweetLine(tweet)),
    "",
  ];

  await require("node:fs/promises").writeFile(mdPath, lines.join("\n"), "utf-8");
  return mdPath;
}

async function writeLatestMarkdown(userDir, username, allRows, limit) {
  const sorted = [...allRows].sort((a, b) => {
    const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    return tb - ta;
  });

  const lines = [
    `# @${username} Aggregated Posts (latest ${Math.min(sorted.length, limit)})`,
    "",
    `- Generated At: ${fmtDateTime(new Date())}`,
    "",
  ];

  if (!sorted.length) {
    lines.push("No data yet.");
  } else {
    lines.push("## Items");
    lines.push("");
    lines.push(...sorted.slice(0, limit).map((tweet) => formatTweetLine(tweet)));
  }

  const latestPath = require("node:path").join(userDir, "latest.md");
  await require("node:fs/promises").writeFile(latestPath, lines.join("\n") + "\n", "utf-8");
}

async function crawlUser(page, username, config, paths) {
  const userDir = require("node:path").join(paths.usersDir, username);
  await ensureDir(userDir);
  const jsonlPath = require("node:path").join(userDir, "tweets.jsonl");
  const knownIds = await readKnownIds(jsonlPath);
  const tweets = await scrapeUserTimeline(page, username, config);
  const newTweets = tweets.filter((tweet) => !knownIds.has(tweet.id));

  if (newTweets.length) {
    await appendFileLines(jsonlPath, toJsonlLines(newTweets));
  }

  const allRows = await readAllRows(jsonlPath);
  const sourceUrl = `${config.baseUrl}/${username}`;
  const dailyMarkdown = await writeDailyMarkdown(userDir, username, sourceUrl, newTweets);
  await writeLatestMarkdown(userDir, username, allRows, config.maxItemsPerUser);

  return {
    username,
    fetched: tweets.length,
    inserted: newTweets.length,
    total: allRows.length,
    sourceUrl,
    dailyMarkdown,
  };
}

async function writeRunReport(paths, runData) {
  const dateKey = fmtDateForFile(new Date());
  const reportPath = require("node:path").join(paths.runsDir, `${dateKey}.json`);
  await writeJson(reportPath, runData);

  const lines = [
    "# Twitter AI KOL Crawl Report",
    "",
    `- Crawl Window: ${runData.startedAt} ~ ${runData.finishedAt}`,
    `- User Count: ${runData.users.length}`,
    "",
    "## Details",
    "",
  ];

  for (const row of runData.users) {
    if (row.error) {
      lines.push(`- @${row.username}: failed (${row.error})`);
      continue;
    }
    lines.push(
      `- @${row.username}: fetched ${row.fetched}, inserted ${row.inserted}, total ${row.total}, source ${row.sourceUrl}`,
    );
  }

  if (runData.errors.length) {
    lines.push("");
    lines.push("## Errors");
    lines.push("");
    lines.push(...runData.errors.map((item) => `- @${item.username}: ${item.error}`));
  }

  lines.push("");
  await require("node:fs/promises").writeFile(paths.latestRunMarkdown, lines.join("\n"), "utf-8");
}

async function initRuntime(config, paths) {
  await ensureDir(paths.base);
  await ensureDir(paths.usersDir);
  await ensureDir(paths.runsDir);
  await ensureDir(paths.logsDir);
  await writeJson(paths.configSnapshot, config);
}

async function runOnce(config, paths) {
  const startedAt = nowIso();
  const users = [];
  const errors = [];
  const twitter = await launchTwitterContext(config, { headless: config.browserHeadless, requireAuth: true });

  try {
    for (const username of config.users) {
      try {
        const result = await crawlUser(twitter.page, username, config, paths);
        users.push(result);
        await logLine(
          paths.logFile,
          `@${username} success fetched=${result.fetched} inserted=${result.inserted} total=${result.total}`,
        );
      } catch (error) {
        const reason = error && error.message ? error.message : String(error);
        const row = { username, error: reason };
        users.push(row);
        errors.push(row);
        await logLine(paths.logFile, `@${username} failed ${reason}`);
      }
    }
  } finally {
    await twitter.context.close();
    await twitter.browser.close();
  }

  const finishedAt = nowIso();
  const runData = { startedAt, finishedAt, users, errors };
  await writeRunReport(paths, runData);
  return runData;
}

async function main() {
  const config = await loadConfig();
  const paths = buildPaths(config.outputRoot);
  await initRuntime(config, paths);

  const execute = async () => {
    await logLine(paths.logFile, `run started users=${config.users.join(",")} output=${config.outputRoot}`);
    const result = await runOnce(config, paths);
    await logLine(paths.logFile, `run finished errors=${result.errors.length}`);
  };

  const once = process.argv.includes("--once");
  await execute();
  if (once) {
    return;
  }

  const intervalMs = Math.floor(config.intervalHours * 60 * 60 * 1000);
  setInterval(() => {
    execute().catch(async (error) => {
      const reason = error && error.message ? error.message : String(error);
      await logLine(paths.logFile, `scheduler error ${reason}`);
    });
  }, intervalMs);
}

main().catch((error) => {
  const reason = error && error.stack ? error.stack : String(error);
  console.error(reason);
  process.exitCode = 1;
});
