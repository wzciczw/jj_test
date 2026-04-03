const {
  ensureParentDir,
  isTwitterAuthenticated,
  launchTwitterContext,
  loadConfig,
  saveStorageState,
} = require("../twitter-common");

async function waitForLogin(context, baseUrl, timeoutMs) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await isTwitterAuthenticated(context, baseUrl)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

async function openLoginFlow(page, baseUrl) {
  const loginUrl = `${baseUrl}/i/flow/login?redirect_after_login=%2Fhome`;
  await page.goto(loginUrl, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });

  const signInLocator = page.getByRole("link", { name: /sign in/i }).or(
    page.getByRole("button", { name: /sign in/i }),
  );

  if (await signInLocator.count()) {
    await signInLocator.first().click({ timeout: 5000 }).catch(() => {});
  }
}

async function main() {
  const config = await loadConfig();
  await ensureParentDir(config.authStatePath);

  const twitter = await launchTwitterContext(config, {
    headless: false,
    requireAuth: false,
    useStoredAuth: false,
  });

  try {
    console.log(`Opening fresh login flow for ${config.baseUrl}`);
    console.log("Complete login and 2FA in the Edge window. Waiting up to 10 minutes.");
    await openLoginFlow(twitter.page, config.baseUrl);

    const loggedIn = await waitForLogin(twitter.context, config.baseUrl, 10 * 60 * 1000);
    if (!loggedIn) {
      throw new Error("login timed out before auth cookies were detected");
    }

    await saveStorageState(twitter.context, config.authStatePath);
    console.log(`Twitter auth saved to ${config.authStatePath}`);
  } finally {
    await twitter.context.close();
    await twitter.browser.close();
  }
}

main().catch((error) => {
  const reason = error && error.stack ? error.stack : String(error);
  console.error(reason);
  process.exitCode = 1;
});
