import { mkdir, rename } from "node:fs/promises";
import { chromium, type BrowserContext } from "playwright";
import { startQaStack } from "./stack.js";

const artifacts = "/opt/cursor/artifacts";
const title = "Harbor Lights After Midnight";

const stack = await startQaStack();
const browser = await chromium.launch({ headless: true });
const failures: string[] = [];

try {
  const login = await browser.newContext({ ignoreHTTPSErrors: true });
  const loginPage = await login.newPage();
  await loginPage.goto(`${stack.baseUrl}/auth/login?returnTo=/`);
  await loginPage.waitForURL(`${stack.baseUrl}/`);
  const storage = await login.storageState();
  await login.close();
  await mkdir(artifacts, { recursive: true });

  for (const size of ["desktop", "mobile"] as const) {
    const viewport = size === "desktop" ? { width: 1280, height: 800 } : { width: 390, height: 844 };
    const slug = `harbor-final-${size}-${Date.now().toString(36)}`;
    try {
      await recordFlow(browser, storage, viewport, size, stack.fixtureArticleUrl(slug));
      console.log(`[record] ${size} queued`);
    } catch (error) {
      failures.push(`${size}: ${error instanceof Error ? error.message : String(error)}`);
      console.error(`[record] ${size} failed`, error);
    }
  }
} finally {
  await browser.close();
  await stack.stop();
}

if (failures.length) {
  console.error(failures.join("\n"));
  console.error(stack.serveLog());
  process.exit(1);
}

async function recordFlow(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  storage: Awaited<ReturnType<BrowserContext["storageState"]>>,
  viewport: { width: number; height: number },
  size: "desktop" | "mobile",
  articleUrl: string,
) {
  const context = await browser.newContext({
    storageState: storage,
    viewport,
    permissions: ["clipboard-read", "clipboard-write"],
    recordVideo: { dir: artifacts, size: viewport },
  });
  const page = await context.newPage();
  const video = page.video();
  let failed: unknown;
  try {
    await page.goto(`${stack.baseUrl}/`);
    await page.waitForSelector("#library");
    await page.waitForFunction(() => (document.querySelector("#library")?.textContent || "") !== "Loading...");
    await page.waitForTimeout(800);
    if (size === "desktop") await page.keyboard.press("Control+k");
    else await page.click("#add-open");
    await page.locator("#add-url").waitFor();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${artifacts}/option-c-final-${size}-open.png` });
    await page.locator("#add-clipboard").focus();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${artifacts}/option-c-final-${size}-clipboard.png` });
    await page.evaluate(async (url) => navigator.clipboard.writeText(url), articleUrl);
    const before = await page.locator("#library .item").count();
    await page.click("#add-clipboard");
    await page.waitForFunction(
      (expected) => document.querySelector("#add-preview-title")?.textContent === expected,
      title,
      { timeout: 15_000 },
    );
    await page.waitForTimeout(1400);
    await page.click("#add-submit");
    await page.waitForFunction(
      () => /^Queued\.|^Already /.test(document.querySelector("#add-status")?.textContent || ""),
      { timeout: 15_000 },
    );
    await page.waitForTimeout(1200);
    await page.waitForFunction(
      (count) => document.querySelectorAll("#library .item").length > count,
      before,
      { timeout: 50_000 },
    );
    await page.keyboard.press("Escape");
    const card = page.locator("#library .item", { hasText: title }).first();
    await card.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
  } catch (error) {
    failed = error;
  } finally {
    await context.close();
    const recorded = video ? await video.path() : "";
    if (recorded) await rename(recorded, `${artifacts}/option-c-final-${size}.webm`);
  }
  if (failed) throw failed;
}
