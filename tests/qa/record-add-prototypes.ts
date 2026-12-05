import { mkdir, rename } from "node:fs/promises";
import { chromium, type BrowserContext, type Page } from "playwright";
import { startQaStack } from "./stack.js";

const artifacts = "/opt/cursor/artifacts";
const title = "Harbor Lights After Midnight";

const browser = await chromium.launch({ headless: true });
const failures: string[] = [];
await mkdir(artifacts, { recursive: true });

try {
  for (const variant of ["a", "b", "c"] as const) {
    const stack = await startQaStack();
    try {
      const login = await browser.newContext({ ignoreHTTPSErrors: true });
      const loginPage = await login.newPage();
      await loginPage.goto(`${stack.baseUrl}/auth/login?returnTo=/`);
      await loginPage.waitForURL(`${stack.baseUrl}/`);
      const storage = await login.storageState();
      await login.close();
      const slug = `harbor-${variant}-${Date.now().toString(36)}`;
      const articleUrl = stack.fixtureArticleUrl(slug);
      await shootStill(browser, storage, stack.baseUrl, variant, "mobile", { width: 390, height: 844 });
      await recordFlow(browser, storage, stack.baseUrl, variant, articleUrl);
      console.log(`[record] ${variant} queued ${articleUrl}`);
    } catch (error) {
      failures.push(`${variant}: ${error instanceof Error ? error.message : String(error)}\n${stack.serveLog()}`);
      console.error(`[record] ${variant} failed`, error);
    } finally {
      await stack.stop();
    }
  }
} finally {
  await browser.close();
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

async function shootStill(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  storage: Awaited<ReturnType<BrowserContext["storageState"]>>,
  baseUrl: string,
  variant: "a" | "b" | "c",
  size: "mobile" | "desktop",
  viewport: { width: number; height: number },
) {
  const context = await browser.newContext({
    storageState: storage,
    viewport,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  try {
    await openAdd(page, baseUrl, variant);
    await page.screenshot({ path: `${artifacts}/option-${variant}-${size}-open.png` });
    await page.locator("#add-clipboard").focus();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${artifacts}/option-${variant}-${size}-clipboard.png` });
  } finally {
    await context.close();
  }
}

async function recordFlow(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  storage: Awaited<ReturnType<BrowserContext["storageState"]>>,
  baseUrl: string,
  variant: "a" | "b" | "c",
  articleUrl: string,
) {
  const context = await browser.newContext({
    storageState: storage,
    viewport: { width: 1280, height: 800 },
    permissions: ["clipboard-read", "clipboard-write"],
    recordVideo: { dir: artifacts, size: { width: 1280, height: 800 } },
  });
  const page = await context.newPage();
  const video = page.video();
  let failed: unknown;
  try {
    await openAdd(page, baseUrl, variant);
    await page.screenshot({ path: `${artifacts}/option-${variant}-desktop-open.png` });
    await page.locator("#add-clipboard").focus();
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${artifacts}/option-${variant}-desktop-clipboard.png` });
    await page.evaluate(async (url) => navigator.clipboard.writeText(url), articleUrl);
    const before = await page.locator("#library .item").count();
    await page.click("#add-clipboard");
    await page.waitForFunction(
      (expected) => document.querySelector("#add-preview-title")?.textContent === expected,
      title,
      { timeout: 15_000 },
    );
    await page.waitForTimeout(1600);
    await page.click("#add-submit");
    await page.waitForFunction(
      () => /^Queued\.|^Already /.test(document.querySelector("#add-status")?.textContent || ""),
      { timeout: 15_000 },
    );
    await page.waitForTimeout(1400);
    await page.waitForFunction(
      (count) => document.querySelectorAll("#library .item").length > count,
      before,
      { timeout: 50_000 },
    );
    if (variant !== "b") await page.keyboard.press("Escape");
    const card = page.locator("#library .item", { hasText: title }).first();
    await card.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1800);
  } catch (error) {
    failed = error;
  } finally {
    await context.close();
    const recorded = video ? await video.path() : "";
    if (recorded) await rename(recorded, `${artifacts}/option-${variant}-add-article.webm`);
  }
  if (failed) throw failed;
}

async function openAdd(page: Page, baseUrl: string, variant: "a" | "b" | "c") {
  await page.goto(`${baseUrl}/?add=${variant}`);
  await page.waitForSelector("#library");
  await page.waitForFunction(() => (document.querySelector("#library")?.textContent || "") !== "Loading...");
  await page.waitForTimeout(1200);
  if (variant === "a") await page.keyboard.press("Control+k");
  if (variant === "c") await page.click("#add-open");
  await page.waitForSelector("#add-url");
  await page.locator("#add-url").focus();
  await page.waitForTimeout(900);
}
