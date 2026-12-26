import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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
import { FakeAuthenticator, MemoryStore, adminUser } from "./support/fakes.js";

const artifactsDir = "/opt/cursor/artifacts";
const seedRoot = join(dirname(fileURLToPath(import.meta.url)), "../scripts/dev/seed-assets");
const seedAudio = join(seedRoot, "audio/notes-on-shipping-audio.mp3");
const seedImages = [
  "images/regulators-discover-the-data-center.jpg",
  "images/return-of-the-generalist-engineer.jpg",
];

const articles = [
  { slug: "delta", title: "Delta", sourceName: "Fixture", generatedAt: "2026-01-04T00:00:00.000Z" },
  { slug: "charlie", title: "Charlie", sourceName: "Letters", generatedAt: "2026-01-03T00:00:00.000Z" },
  { slug: "bravo", title: "Bravo", sourceName: "Fixture", generatedAt: "2026-01-02T00:00:00.000Z" },
  { slug: "alpha", title: "Alpha", sourceName: "Fixture", generatedAt: "2026-01-01T00:00:00.000Z" },
] as const;

function linkTitles(page: Page): Promise<string[]> {
  return page.locator(".item h2 a").evaluateAll((links) =>
    links.map((link) =>
      [...link.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? "")
        .join(""),
    ),
  );
}

function markedUnread(page: Page): Promise<string[]> {
  return page.locator(".item").evaluateAll((items) =>
    items.flatMap((item) => {
      if (!item.querySelector(".unread-mark")) return [];
      const link = item.querySelector("h2 a");
      const title = [...(link?.childNodes ?? [])]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? "")
        .join("");
      return [title];
    }),
  );
}

describe.skipIf(!existsSync(chromium.executablePath()))("library unread filter", () => {
  const store = new MemoryStore();
  let browser: Browser;
  let baseUrl: string;
  let libraryDir: string;
  let server: ReturnType<typeof createServer>;

  beforeAll(async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-unread-"));
    for (const dir of ["audio", "stories", "images"]) await mkdir(join(libraryDir, dir));
    for (const [index, article] of articles.entries()) {
      const audioPath = join(libraryDir, "audio", `${article.slug}.mp3`);
      const jsonPath = join(libraryDir, "stories", `${article.slug}.json`);
      const imageFile = `${article.slug}.jpg`;
      const seedImage = seedImages[index % seedImages.length] ?? seedImages[0];
      await copyFile(seedAudio, audioPath);
      await copyFile(join(seedRoot, seedImage), join(libraryDir, "images", imageFile));
      await writeFile(jsonPath, JSON.stringify({ title: article.title, text: "Body." }));
      await appendLibraryItem(libraryDir, {
        slug: article.slug,
        title: article.title,
        sourceName: article.sourceName,
        sourceUrl: `https://example.com/${article.slug}`,
        audioPath,
        jsonPath,
        textPath: join(libraryDir, "text", `${article.slug}.txt`),
        imagePath: join(libraryDir, "images", imageFile),
        imageUrl: `/images/${imageFile}`,
        publishedAt: "",
        generatedAt: article.generatedAt,
        estimatedCostUsd: 0,
        wordCount: 1,
        characterCount: 5,
      });
    }
    const config = {
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1",
      libraryDir,
      enableAlignment: false,
    } as PirateRadioConfig;
    const handler = createPirateRadioRequestHandler({ config, store, authenticator: new FakeAuthenticator() });
    server = createServer((request, response) => void handler(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = config.publicBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch();
    if (existsSync(artifactsDir)) await mkdir("/tmp/unread-filter-video", { recursive: true });
  });

  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    if (libraryDir) await rm(libraryDir, { recursive: true, force: true });
  });

  function seedProgress() {
    store.progressRows.clear();
    store.progressRows.set(`${adminUser.id}:alpha`, {
      positionSeconds: 20,
      durationSeconds: 60,
      updatedAt: "2026-01-04T00:00:00.000Z",
    });
    store.progressRows.set(`${adminUser.id}:bravo`, {
      positionSeconds: 90,
      durationSeconds: 100,
      updatedAt: "2026-01-04T00:00:00.000Z",
      completedAt: "2026-01-05T00:00:00.000Z",
    });
    store.progressRows.set(`${adminUser.id}:delta`, {
      positionSeconds: 0,
      durationSeconds: 60,
      updatedAt: "2026-01-04T00:00:00.000Z",
    });
  }

  test("shows only articles with no playback row, and keeps that choice in the URL", { timeout: 90_000 }, async () => {
    for (const viewport of [
      { label: "mobile", width: 412, height: 915 },
      { label: "desktop", width: 1280, height: 800 },
    ]) {
      seedProgress();
      const record = existsSync(artifactsDir);
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: "light",
        ...(record ? { recordVideo: { dir: "/tmp/unread-filter-video", size: { width: viewport.width, height: viewport.height } } } : {}),
      });
      const page = await context.newPage();
      const errors: Error[] = [];
      page.on("pageerror", (error) => errors.push(error));
      const shot = async (name: string) => {
        if (!record) return;
        await page.waitForTimeout(900);
        await page.screenshot({ path: join(artifactsDir, `unread-filter-${viewport.label}-${name}.png`) });
      };

      await page.goto(`${baseUrl}/`);
      await expect.poll(() => linkTitles(page)).toEqual(["Delta", "Charlie", "Bravo", "Alpha"]);
      expect(await markedUnread(page)).toEqual(["Charlie"]);
      await page.locator("#library-filter-open").click();
      expect(await page.locator('#library-filter-panel [data-unread="1"]').textContent()).toContain("Unread 1");
      await page.keyboard.press("Escape");
      const toolbar = await page.locator(".toolbar").boundingBox();
      const add = await page.locator("#add-open").boundingBox();
      expect(toolbar && add && toolbar.y + toolbar.height <= add.y).toBe(true);
      await shot("all");

      await page.locator("#library-filter-open").click();
      await page.locator('#library-filter-panel [data-unread="1"]').click();
      await page.locator("#library-filter-panel [data-close].primary").click();
      await expect.poll(() => linkTitles(page)).toEqual(["Charlie"]);
      expect(new URL(page.url()).searchParams.get("unread")).toBe("1");
      expect(await page.evaluate(() => Object.keys(localStorage).some((key) => key.includes("unread")))).toBe(false);
      await shot("unread");

      await page.reload();
      await expect.poll(() => linkTitles(page)).toEqual(["Charlie"]);
      expect(new URL(page.url()).searchParams.get("unread")).toBe("1");

      await page.locator("#library-filter-open").click();
      await page.locator('#library-filter-panel [data-source="Fixture"]').click();
      await page.locator("#library-filter-panel [data-close].primary").click();
      await expect.poll(() => linkTitles(page)).toEqual([]);
      expect(await page.locator(".empty").textContent()).toBe("No unread articles for this source.");
      await page.locator("#library-filter-open").click();
      expect(await page.locator('#library-filter-panel [data-unread="1"]').textContent()).toContain("Unread 0");
      await page.locator('#library-filter-panel [data-source=""]').click();
      await page.locator("#library-filter-panel [data-close].primary").click();
      await expect.poll(() => linkTitles(page)).toEqual(["Charlie"]);

      await page.locator('.library-chip[data-clear="unread"]').click();
      await expect.poll(() => linkTitles(page)).toEqual(["Delta", "Charlie", "Bravo", "Alpha"]);
      expect(new URL(page.url()).searchParams.has("unread")).toBe(false);

      const saved = await page.request.put(`${baseUrl}/progress/charlie`, {
        headers: { origin: baseUrl, "content-type": "application/json" },
        data: { positionSeconds: 5, durationSeconds: 60 },
      });
      expect(saved.status()).toBe(200);
      await page.goto(`${baseUrl}/?unread=1`);
      expect(await page.locator(".empty-title").textContent()).toBe("No unread articles.");
      expect(await page.locator(".empty-note").textContent()).toBe("Every article has been started.");
      await shot("empty");

      await page.locator("#library-filter-open").click();
      await page.locator('#library-filter-panel [data-unread="0"]').click();
      await page.locator("#library-filter-panel [data-close].primary").click();
      await expect.poll(() => linkTitles(page)).toEqual(["Delta", "Charlie", "Bravo", "Alpha"]);
      expect(await markedUnread(page)).toEqual([]);
      expect(errors).toEqual([]);

      const video = page.video();
      await page.close();
      await context.close();
      if (video && record) await video.saveAs(join(artifactsDir, `unread-filter-${viewport.label}.webm`));
    }
  });
});
