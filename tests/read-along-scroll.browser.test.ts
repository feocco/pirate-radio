import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PirateRadioConfig } from "../src/config.js";
import { appendLibraryItem } from "../src/library.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { FakeAuthenticator, MemoryStore } from "./support/fakes.js";

const seedDir = join(dirname(fileURLToPath(import.meta.url)), "../scripts/dev/seed-assets");
const SLUG = "return-of-the-generalist-engineer";

async function currentWordBand(page: Page) {
  return page.evaluate(() => {
    const current = document.querySelector(".word.current");
    if (!current) return undefined;
    const box = current.getBoundingClientRect();
    const dock = document.getElementById("listen-dock");
    const dockHeight = dock && !dock.hidden ? dock.getBoundingClientRect().height + 12 : 0;
    const height = (window.visualViewport?.height ?? window.innerHeight) - dockHeight;
    const center = (box.top + box.bottom) / 2;
    return {
      word: current.textContent ?? "",
      ratio: center / height,
      inDeadZone: center >= height * 0.3 && center <= height * 0.7,
      scrollY: window.scrollY,
    };
  });
}

describe.skipIf(!existsSync(chromium.executablePath()))("read-along follow scroll in Chromium", () => {
  const store = new MemoryStore();
  let browser: Browser;
  let baseUrl: string;
  let libraryDir: string | undefined;
  let server: ReturnType<typeof createServer> | undefined;

  beforeAll(async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-readalong-"));
    for (const dir of ["audio", "stories", "alignment", "text"]) await mkdir(join(libraryDir, dir));
    const story = JSON.parse(await readFile(join(seedDir, "articles.json"), "utf8"))[0];
    await copyFile(join(seedDir, "audio", `${SLUG}.mp3`), join(libraryDir, "audio", `${SLUG}.mp3`));
    await copyFile(join(seedDir, "alignment", `${SLUG}.json`), join(libraryDir, "alignment", `${SLUG}.json`));
    await writeFile(join(libraryDir, "stories", `${SLUG}.json`), JSON.stringify({
      sourceUrl: story.url,
      title: story.title,
      author: story.author,
      tagline: story.tagline,
      text: story.text,
      contentBlocks: story.blocks,
      wordCount: story.text.split(/\s+/).length,
      characterCount: story.text.length,
      extractedAt: "2026-07-13T00:00:00.000Z",
    }));
    await writeFile(join(libraryDir, "text", `${SLUG}.txt`), story.text);
    await appendLibraryItem(libraryDir, {
      slug: SLUG,
      title: story.title,
      author: story.author,
      sourceName: story.sourceName,
      sourceUrl: story.url,
      audioPath: join(libraryDir, "audio", `${SLUG}.mp3`),
      jsonPath: join(libraryDir, "stories", `${SLUG}.json`),
      textPath: join(libraryDir, "text", `${SLUG}.txt`),
      alignmentPath: join(libraryDir, "alignment", `${SLUG}.json`),
      alignmentUrl: `/alignment/${SLUG}.json`,
      hasAlignment: true,
      publishedAt: "",
      generatedAt: "2026-07-13T00:00:00.000Z",
      estimatedCostUsd: 0,
      wordCount: story.text.split(/\s+/).length,
      characterCount: story.text.length,
    });
    const config = {
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1",
      libraryDir,
      enableAlignment: true,
    } as PirateRadioConfig;
    const handler = createPirateRadioRequestHandler({ config, store, authenticator: new FakeAuthenticator() });
    const listening = createServer((request, response) => void handler(request, response));
    server = listening;
    await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
    baseUrl = config.publicBaseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    const listening = server;
    if (listening) await new Promise((resolve) => listening.close(resolve));
    if (libraryDir) await rm(libraryDir, { recursive: true, force: true });
  });

  async function openArticle(viewport: { width: number; height: number }) {
    const page = await browser.newPage({ viewport, colorScheme: "light" });
    await page.goto(`${baseUrl}/article/${SLUG}`);
    await page.locator("#article-player .shk-btn_toggle").waitFor();
    await page.waitForFunction(() => {
      const text = document.querySelector("#article-player .shk-time_duration")?.textContent?.trim() ?? "";
      return Boolean(text && text !== "00:00" && text !== "--:--");
    });
    return page;
  }

  test.each([
    { width: 412, height: 800 },
    { width: 1280, height: 720 },
  ])("keeps the spoken word in the middle band at $width px", async (viewport) => {
    const page = await openArticle(viewport);
    try {
      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => document.querySelector("#story-body .word.current"), null, { timeout: 15000 });
      const samples = [];
      for (let i = 0; i < 8; i++) {
        await page.waitForTimeout(700);
        const sample = await currentWordBand(page);
        expect(sample, `missing current word at sample ${i}`).toBeDefined();
        samples.push(sample);
      }
      expect(samples.every((sample) => sample?.inDeadZone), JSON.stringify(samples)).toBe(true);
      expect(await page.locator("#resume-following").isHidden()).toBe(true);
    } finally {
      await page.close();
    }
  }, 20_000);

  test("pauses following on a manual scroll and resumes from the control", async () => {
    const page = await openArticle({ width: 412, height: 720 });
    try {
      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => document.querySelector("#story-body .word.current"), null, { timeout: 15000 });
      await page.waitForTimeout(800);
      await page.mouse.wheel(0, 480);
      await page.locator("#resume-following").waitFor({ state: "visible", timeout: 5000 });
      const pausedY = await page.evaluate(() => window.scrollY);
      await page.waitForTimeout(900);
      expect(Math.abs((await page.evaluate(() => window.scrollY)) - pausedY)).toBeLessThan(8);
      await page.locator("#resume-following").click();
      await page.locator("#resume-following").waitFor({ state: "hidden", timeout: 5000 });
      await page.waitForFunction(() => {
        const current = document.querySelector(".word.current");
        if (!current) return false;
        const box = current.getBoundingClientRect();
        const dock = document.getElementById("listen-dock");
        const dockHeight = dock && !dock.hidden ? dock.getBoundingClientRect().height + 12 : 0;
        const height = (window.visualViewport?.height ?? window.innerHeight) - dockHeight;
        const center = (box.top + box.bottom) / 2;
        return center >= height * 0.3 && center <= height * 0.7;
      }, null, { timeout: 5000 });
      const resumed = await currentWordBand(page);
      expect(resumed?.inDeadZone).toBe(true);
    } finally {
      await page.close();
    }
  }, 20_000);

  test("pauses following on keyboard scroll keys", async () => {
    const page = await openArticle({ width: 1280, height: 720 });
    try {
      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => document.querySelector("#story-body .word.current"), null, { timeout: 15000 });
      await page.keyboard.press("PageDown");
      await page.locator("#resume-following").waitFor({ state: "visible", timeout: 5000 });
    } finally {
      await page.close();
    }
  }, 20_000);

  test("pauses following when the page scrolls without a wheel or touch event", async () => {
    const page = await openArticle({ width: 1280, height: 720 });
    try {
      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => document.querySelector("#story-body .word.current"), null, { timeout: 15000 });
      await page.waitForTimeout(1100);
      const moved = await page.evaluate(() => {
        const before = window.scrollY;
        window.scrollBy(0, before > 40 ? -480 : 480);
        return window.scrollY !== before;
      });
      expect(moved).toBe(true);
      await page.locator("#resume-following").waitFor({ state: "visible", timeout: 5000 });
      const pausedY = await page.evaluate(() => window.scrollY);
      await page.waitForTimeout(900);
      expect(Math.abs((await page.evaluate(() => window.scrollY)) - pausedY)).toBeLessThan(8);
    } finally {
      await page.close();
    }
  }, 20_000);

  test("does not pause following when Space activates a focused button", async () => {
    const page = await openArticle({ width: 1280, height: 720 });
    try {
      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => document.querySelector("#story-body .word.current"), null, { timeout: 15000 });
      await page.locator("#account-trigger").evaluate((node) => node.focus({ preventScroll: true }));
      await page.keyboard.press(" ");
      expect(await page.locator("#account-trigger").getAttribute("aria-expanded")).toBe("true");
      await page.waitForTimeout(400);
      expect(await page.locator("#resume-following").isHidden()).toBe(true);
      expect(await page.locator("#article-player .shk").getAttribute("data-play")).toBe("playing");
      expect(await page.locator("#story-body .word.current").count()).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  }, 20_000);
});
