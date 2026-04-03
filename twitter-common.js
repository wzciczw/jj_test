const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const PROJECT_DIR = __dirname;
const DEFAULT_CONFIG = {
  outputRoot: "D:\\LLMRAG",
  authStatePath: ".\\auth\\twitter-state.json",
  baseUrl: "https://x.com",
  browserChannel: "msedge",
  browserHeadless: true,
  intervalHours: 24,
  maxItemsPerUser: 40,
  scrollRounds: 8,
  scrollDelayMs: 1500,
  users: ["karpathy", "sama", "AndrewYNg", "fchollet", "ylecun"],
};

function nowIso() {
  return new Date().toISOString();
}

function sha1(text) {
  return crypto.createHash("sha1").update(text).digest("hex");
}

function safeDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    return "";
  }
  return d.toISOString();
}

function fmtDateForFile(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
  sssss
  sdsaq
  saqqq
  qqqq
  safa1
}

function fmtDateTime(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

function resolveProjectPath(inputPath) {
  if (!inputPath) {
    return inputPath;
  }
  return path.isAbsolute(inputPath) ? inputPath : path.join(PROJECT_DIR, inputPath);
}

async function ensureDir(dirPath) {
  await fsp.mkdir(dirPath, { recursive: true });
}

async function ensureParentDir(filePath) {
  await ensureDir(path.dirname(filePath));
}

async function readJson(filePath, fallbackValue) {
  try {
    const raw = await fsp.readFile(filePath, "utf-8");
    return JSON.parse(raw);
  } catch {
    return fallbackValue;
  }
}

async function writeJson(filePath, data) {
  await ensureParentDir(filePath);
  await fsp.writeFile(filePath, JSON.stringify(data, null, 2) + "\n", "utf-8");
}

async function appendFileLines(filePath, lines) {
  if (!lines.length) {
    return;
  }
  await ensureParentDir(filePath);
  await fsp.appendFile(filePath, lines.join("\n") + "\n", "utf-8");
}

function pathExists(filePath) {
  return fs.existsSync(filePath);
}

function buildPaths(outputRoot) {
  const base = path.join(outputRoot, "twitter_kol");
  return {
    base,
    usersDir: path.join(base, "users"),
    runsDir: path.join(base, "runs"),
    logsDir: path.join(base, "logs"),
    configSnapshot: path.join(base, "crawler.runtime.json"),
    logFile: path.join(base, "logs", "crawler.log"),
    latestRunMarkdown: path.join(base, "latest_run.md"),
  };
}

async function loadConfig() {
  const envConfigPath = process.env.CRAWLER_CONFIG_PATH;
  const configPath = resolveProjectPath(envConfigPath || ".\\crawler.config.json");
  const localConfig = await readJson(configPath, {});
  const merged = {
    ...DEFAULT_CONFIG,
    ...localConfig,
  };

  merged.outputRoot = resolveProjectPath(merged.outputRoot);
  merged.authStatePath = resolveProjectPath(merged.authStatePath);
  merged.baseUrl = String(merged.baseUrl || DEFAULT_CONFIG.baseUrl).replace(/\/+$/, "");
  merged.browserChannel = String(merged.browserChannel || DEFAULT_CONFIG.browserChannel).trim();
  merged.browserHeadless = merged.browserHeadless !== false;
  merged.intervalHours = Number.isFinite(Number(merged.intervalHours)) && Number(merged.intervalHours) > 0
    ? Number(merged.intervalHours)
    : DEFAULT_CONFIG.intervalHours;
  merged.maxItemsPerUser = Number.isFinite(Number(merged.maxItemsPerUser)) && Number(merged.maxItemsPerUser) > 0
    ? Number(merged.maxItemsPerUser)
    : DEFAULT_CONFIG.maxItemsPerUser;
  merged.scrollRounds = Number.isFinite(Number(merged.scrollRounds)) && Number(merged.scrollRounds) > 0
    ? Number(merged.scrollRounds)
    : DEFAULT_CONFIG.scrollRounds;
  merged.scrollDelayMs = Number.isFinite(Number(merged.scrollDelayMs)) && Number(merged.scrollDelayMs) > 0
    ? Number(merged.scrollDelayMs)
    : DEFAULT_CONFIG.scrollDelayMs;
  merged.users = Array.isArray(merged.users)
    ? merged.users.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 32)
    : [...DEFAULT_CONFIG.users];

  return merged;
}

async function logLine(logFile, message) {
  const line = `[${fmtDateTime(new Date())}] ${message}`;
  console.log(line);
  await appendFileLines(logFile, [line]);
}

async function launchTwitterContext(config, options = {}) {
  const headless = options.headless ?? config.browserHeadless;
  const requireAuth = options.requireAuth !== false;
  const useStoredAuth = options.useStoredAuth !== false;
  const hasAuth = useStoredAuth && pathExists(config.authStatePath);

  if (requireAuth && !hasAuth) {
    throw new Error(`missing auth state: ${config.authStatePath}. Run "npm run login-twitter" first.`);
  }

  const browser = await chromium.launch({
    headless,
    channel: config.browserChannel || undefined,
    args: ["--disable-blink-features=AutomationControlled"],
  });

  const context = await browser.newContext({
    storageState: hasAuth ? config.authStatePath : undefined,
    viewport: { width: 1440, height: 2400 },
    locale: "en-US",
  });

  const page = await context.newPage();
  return { browser, context, page };
}

async function isTwitterAuthenticated(context, baseUrl) {
  const cookies = await context.cookies(baseUrl);
  const names = new Set(cookies.map((cookie) => cookie.name));
  return names.has("auth_token") && names.has("ct0");
}

async function saveStorageState(context, authStatePath) {
  await ensureParentDir(authStatePath);
  await context.storageState({ path: authStatePath });
}

module.exports = {
  PROJECT_DIR,
  buildPaths,
  appendFileLines,
  ensureDir,
  ensureParentDir,
  fmtDateForFile,
  fmtDateTime,
  isTwitterAuthenticated,
  launchTwitterContext,
  loadConfig,
  logLine,
  nowIso,
  pathExists,
  readJson,
  resolveProjectPath,
  safeDate,
  saveStorageState,
  sha1,
  writeJson,
};
