import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PirateRadioConfig } from "../src/config.js";
import { appendLibraryItem } from "../src/library.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { FakeAuthenticator, MemoryStore, adminUser } from "./support/fakes.js";

const SLUG = "long-listen";
const TITLE = "Long Listen";
const POSITION = 5;
const seedAudio = join(dirname(fileURLToPath(import.meta.url)), "../scripts/dev/seed-assets/audio/return-of-the-generalist-engineer.mp3");

function clockSeconds(text: string): number {
  const parts = text.trim().split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return Number.NaN;
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  return Number.NaN;
}

function minutesLeftFromClock(now: string, duration: string): number {
  return Math.max(1, Math.round((clockSeconds(duration) - clockSeconds(now)) / 60));
}

async function dockState(page: Page) {
  return page.evaluate(() => {
    const audio = (window as unknown as { __pirateRadioDock?: { audio: HTMLAudioElement } }).__pirateRadioDock?.audio;
    const player = document.querySelector("#article-player");
    return {
      label: document.getElementById("listen-dock-status")?.textContent ?? "",
      now: player?.querySelector(".shk-time_now")?.textContent ?? "",
      duration: player?.querySelector(".shk-time_duration")?.textContent ?? "",
      currentTime: audio?.currentTime ?? Number.NaN,
      paused: audio?.paused ?? true,
      scrollY: window.scrollY,
    };
  });
}

async function touchScroll(page: Page, x: number, y: number, dx: number, dy: number) {
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  const steps = 10;
  for (let i = 1; i <= steps; i++) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }],
    });
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

describe.skipIf(!existsSync(chromium.executablePath()))("listen dock scroll at 412px", () => {
  const store = new MemoryStore();
  let browser: Browser;
  let baseUrl: string;
  let libraryDir: string | undefined;
  let server: ReturnType<typeof createServer> | undefined;
  let durationSeconds = 0;

  beforeAll(async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-dock-scroll-"));
    for (const dir of ["audio", "stories", "alignment", "text"]) await mkdir(join(libraryDir, dir));
    const paragraphs = Array.from({ length: 80 }, (_, index) => `Paragraph ${index} keeps the article long enough to scroll on a phone.`);
    const text = paragraphs.join("\n\n");
    await copyFile(seedAudio, join(libraryDir, "audio", `${SLUG}.mp3`));
    await writeFile(join(libraryDir, "stories", `${SLUG}.json`), JSON.stringify({
      sourceUrl: "https://example.test/long-listen",
      title: TITLE,
      text,
      contentBlocks: paragraphs.map((paragraph) => ({ type: "paragraph", text: paragraph })),
      wordCount: text.split(/\s+/).length,
      characterCount: text.length,
      extractedAt: "2026-12-26T00:00:00.000Z",
    }));
    await writeFile(join(libraryDir, "text", `${SLUG}.txt`), text);
    const manifest = await appendLibraryItem(libraryDir, {
      slug: SLUG,
      title: TITLE,
      sourceName: "Fixture",
      sourceUrl: "https://example.test/long-listen",
      audioPath: join(libraryDir, "audio", `${SLUG}.mp3`),
      jsonPath: join(libraryDir, "stories", `${SLUG}.json`),
      textPath: join(libraryDir, "text", `${SLUG}.txt`),
      publishedAt: "",
      generatedAt: "2026-12-26T00:00:00.000Z",
      estimatedCostUsd: 0,
      wordCount: text.split(/\s+/).length,
      characterCount: text.length,
    });
    durationSeconds = manifest.items.find((item) => item.slug === SLUG)?.durationSeconds ?? 0;
    await store.saveProgress(adminUser.id, SLUG, POSITION, durationSeconds, false);
    const config = {
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1",
      libraryDir,
      enableAlignment: false,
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
    if (server) await new Promise((resolve) => server?.close(resolve));
    if (libraryDir) await rm(libraryDir, { recursive: true, force: true });
  });

  async function open(path: string) {
    const context = await browser.newContext({
      ...devices["Pixel 7"],
      viewport: { width: 412, height: 839 },
    });
    const page = await context.newPage();
    const writes: number[] = [];
    page.on("request", (request) => {
      if (request.method() === "PUT" && new URL(request.url()).pathname.startsWith("/progress/")) {
        writes.push(JSON.parse(request.postData() ?? "{}").positionSeconds);
      }
    });
    await page.goto(`${baseUrl}${path}`);
    await page.waitForFunction(() => !document.getElementById("listen-dock")?.hidden);
    await page.waitForFunction(() => (document.querySelector("#article-player .shk-time_now")?.textContent ?? "") !== "00:00");
    return { context, page, writes };
  }

  test("a vertical touch-scroll over the article dock does not change position, progress, or the label", async () => {
    await store.saveProgress(adminUser.id, SLUG, POSITION, durationSeconds, false);
    const { context, page, writes } = await open(`/article/${SLUG}`);
    try {
      const before = await dockState(page);
      expect(before.paused).toBe(true);
      expect(before.now).toBe("00:05");
      expect(before.label).toBe(`Resume · ${minutesLeftFromClock(before.now, before.duration)} min left`);
      const bar = await page.locator("#article-player .shk-bar_wrap").boundingBox();
      expect(bar).toBeTruthy();
      await touchScroll(page, bar!.x + bar!.width * 0.9, bar!.y + bar!.height / 2, 0, -180);
      await page.waitForTimeout(600);
      const after = await dockState(page);
      expect(after.scrollY).toBeGreaterThan(before.scrollY);
      expect(after.currentTime).toBeCloseTo(before.currentTime, 1);
      expect(after.now).toBe(before.now);
      expect(after.label).toBe(before.label);
      expect(after.label).toBe(`Resume · ${minutesLeftFromClock(after.now, after.duration)} min left`);
      expect(writes).toEqual([]);
      expect((await store.progress(adminUser.id, SLUG))?.positionSeconds).toBe(POSITION);
    } finally {
      await context.close();
    }
  });

  test("a vertical page scroll on the article and the library leaves the dock position alone", async () => {
    await store.saveProgress(adminUser.id, SLUG, POSITION, durationSeconds, false);
    const article = await open(`/article/${SLUG}`);
    try {
      const before = await dockState(article.page);
      const dock = await article.page.locator("#listen-dock").boundingBox();
      await touchScroll(article.page, 206, Math.max(80, (dock?.y ?? 200) - 80), 0, -240);
      await article.page.waitForTimeout(600);
      const after = await dockState(article.page);
      expect(after.scrollY).toBeGreaterThan(before.scrollY);
      expect(after.currentTime).toBeCloseTo(before.currentTime, 1);
      expect(after.now).toBe(before.now);
      expect(after.label).toBe(`Resume · ${minutesLeftFromClock(after.now, after.duration)} min left`);
      expect(article.writes).toEqual([]);
    } finally {
      await article.context.close();
    }

    const library = await open("/");
    try {
      const before = await dockState(library.page);
      const dock = await library.page.locator("#listen-dock").boundingBox();
      await touchScroll(library.page, 206, Math.max(80, (dock?.y ?? 200) - 80), 0, -240);
      await library.page.waitForTimeout(600);
      const after = await dockState(library.page);
      expect(after.now).toBe(before.now);
      expect(after.label).toBe(`Resume · ${minutesLeftFromClock(after.now, after.duration)} min left`);
      expect(library.writes).toEqual([]);
      expect((await store.progress(adminUser.id, SLUG))?.positionSeconds).toBe(POSITION);
    } finally {
      await library.context.close();
    }
  });

  test("a vertical touch-scroll over a library card scrubber does not change that card or saved progress", async () => {
    await store.saveProgress(adminUser.id, SLUG, POSITION, durationSeconds, false);
    const { context, page, writes } = await open("/");
    try {
      const card = page.locator(".item .shk-bar_wrap").first();
      await card.scrollIntoViewIfNeeded();
      const before = await page.locator(".item .shk-time_now").first().textContent();
      const box = await card.boundingBox();
      expect(box).toBeTruthy();
      await touchScroll(page, box!.x + box!.width * 0.9, box!.y + box!.height / 2, 0, -160);
      await page.waitForTimeout(600);
      expect(await page.locator(".item .shk-time_now").first().textContent()).toBe(before);
      expect(writes).toEqual([]);
      expect((await store.progress(adminUser.id, SLUG))?.positionSeconds).toBe(POSITION);
    } finally {
      await context.close();
    }
  });

  test("a tap on the dock scrubber still seeks", async () => {
    await store.saveProgress(adminUser.id, SLUG, POSITION, durationSeconds, false);
    const { context, page } = await open(`/article/${SLUG}`);
    try {
      const bar = await page.locator("#article-player .shk-bar_wrap").boundingBox();
      expect(bar).toBeTruthy();
      await page.touchscreen.tap(bar!.x + bar!.width * 0.5, bar!.y + bar!.height / 2);
      await page.waitForFunction(() => {
        const audio = (window as unknown as { __pirateRadioDock?: { audio: HTMLAudioElement } }).__pirateRadioDock?.audio;
        return Boolean(audio && audio.currentTime > 15);
      }, null, { timeout: 5000 });
      const after = await dockState(page);
      expect(after.currentTime).toBeGreaterThan(15);
      expect(after.label).toBe(`Resume · ${minutesLeftFromClock(after.now, after.duration)} min left`);
    } finally {
      await context.close();
    }
  });
});
