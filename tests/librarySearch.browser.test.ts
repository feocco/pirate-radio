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

const seedRoot = join(dirname(fileURLToPath(import.meta.url)), "../scripts/dev/seed-assets");
const seedAudio = join(seedRoot, "audio/notes-on-shipping-audio.mp3");
const seedImage = join(seedRoot, "images/return-of-the-generalist-engineer.jpg");

const articles = [
  {
    slug: "data-center",
    title: "Regulators Discover the Data Center",
    author: "Ryan Hassan",
    sourceName: "Pirate Wires",
    generatedAt: "2026-01-04T00:00:00.000Z",
    text: "The hearings started with a prop. The buildout of compute has outrun the grid.",
  },
  {
    slug: "generalist",
    title: "The Quiet Return of the Generalist Engineer",
    author: "Mara Whitfield",
    sourceName: "Hyperdimensional",
    generatedAt: "2026-01-03T00:00:00.000Z",
    text: "Teams hired for one framework. Judgment across boundaries is the scarce skill.",
  },
  {
    slug: "notes",
    title: "Notes on Shipping Software That Reads Itself Aloud",
    sourceName: "Custom Text",
    generatedAt: "2026-01-02T00:00:00.000Z",
    text: "Turning articles into audio sounds simple until you try it.",
  },
] as const;

function cardTitles(page: Page): Promise<string[]> {
  return page.locator(".item h2 a").evaluateAll((links) =>
    links.map((link) =>
      [...link.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE || (node as HTMLElement).tagName === "MARK")
        .map((node) => node.textContent ?? "")
        .join(""),
    ),
  );
}

describe.skipIf(!existsSync(chromium.executablePath()))("library search and filter sheet", () => {
  const store = new MemoryStore();
  let browser: Browser;
  let baseUrl: string;
  let libraryDir: string;
  let server: ReturnType<typeof createServer>;

  beforeAll(async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-search-"));
    for (const dir of ["audio", "stories", "images", "text"]) await mkdir(join(libraryDir, dir));
    for (const article of articles) {
      const audioPath = join(libraryDir, "audio", `${article.slug}.mp3`);
      const jsonPath = join(libraryDir, "stories", `${article.slug}.json`);
      const textPath = join(libraryDir, "text", `${article.slug}.txt`);
      const imagePath = join(libraryDir, "images", `${article.slug}.jpg`);
      await copyFile(seedAudio, audioPath);
      await copyFile(seedImage, imagePath);
      await writeFile(jsonPath, JSON.stringify({ title: article.title, text: article.text, author: "author" in article ? article.author : undefined }));
      await writeFile(textPath, `${article.title}\n\n${article.text}\n`);
      await appendLibraryItem(libraryDir, {
        slug: article.slug,
        title: article.title,
        author: "author" in article ? article.author : undefined,
        sourceName: article.sourceName,
        sourceUrl: `https://example.com/${article.slug}`,
        audioPath,
        jsonPath,
        textPath,
        imagePath,
        imageUrl: `/images/${article.slug}.jpg`,
        publishedAt: article.generatedAt,
        generatedAt: article.generatedAt,
        estimatedCostUsd: 0,
        wordCount: 8,
        characterCount: article.text.length,
      });
    }
    store.progressRows.set(`${adminUser.id}:notes`, {
      positionSeconds: 12,
      durationSeconds: 60,
      updatedAt: "2026-01-04T00:00:00.000Z",
    });
    const config = {
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1",
      libraryDir,
      enableAlignment: false,
    } as PirateRadioConfig;
    const handler = createPirateRadioRequestHandler({
      config,
      store,
      authenticator: new FakeAuthenticator(),
    });
    server = createServer((request, response) => void handler(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = config.publicBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    if (libraryDir) await rm(libraryDir, { recursive: true, force: true });
  });

  for (const viewport of [
    { width: 412, height: 915 },
    { width: 1280, height: 800 },
  ]) {
    test(`searches, filters, and clears a chip at ${viewport.width}px`, { timeout: 90_000 }, async () => {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: "light",
      });
      const page = await context.newPage();
      const errors: Error[] = [];
      page.on("pageerror", (error) => errors.push(error));

      await page.goto(`${baseUrl}/`);
      await expect.poll(() => cardTitles(page)).toEqual([
        "Regulators Discover the Data Center",
        "The Quiet Return of the Generalist Engineer",
        "Notes on Shipping Software That Reads Itself Aloud",
      ]);
      expect(await page.locator("#source-filter").count()).toBe(0);
      expect(await page.locator("#reading-filter").count()).toBe(0);
      expect(await page.locator("#sort-order").count()).toBe(0);

      await page.locator("#library-search").click();
      await page.locator("#library-search").fill("grid");
      await expect.poll(() => page.locator(".library-snippet").count()).toBeGreaterThan(0);
      await expect.poll(() => cardTitles(page)).toEqual(["Regulators Discover the Data Center"]);
      expect(await page.locator(".library-snippet").textContent()).toContain("In article");
      expect(await page.locator(".library-status").textContent()).toContain("1 result");
      expect(new URL(page.url()).searchParams.get("q")).toBe("grid");

      await page.locator("#library-search").fill("data center");
      await expect.poll(() => cardTitles(page)).toEqual(["Regulators Discover the Data Center"]);
      expect(await page.locator(".item h2 mark").count()).toBeGreaterThan(0);

      await page.locator("#library-filter-open").click();
      const panel = page.locator("#library-filter-panel");
      await panel.waitFor();
      if (viewport.width <= 760) {
        expect(await page.locator(".library-filter-scrim").count()).toBe(1);
      }
      await panel.getByRole("button", { name: /Unread/ }).click();
      await panel.getByRole("button", { name: /Pirate Wires/ }).click();
      await panel.getByRole("button", { name: "Title" }).click();
      await panel.getByRole("button", { name: /Show \d+ articles?/ }).click();
      await panel.waitFor({ state: "hidden" });

      await expect.poll(() => cardTitles(page)).toEqual(["Regulators Discover the Data Center"]);
      expect(new URL(page.url()).searchParams.get("unread")).toBe("1");
      expect(new URL(page.url()).searchParams.get("source")).toBe("Pirate Wires");
      expect(new URL(page.url()).searchParams.get("sort")).toBe("title-asc");
      expect(await page.locator(".library-chip").count()).toBe(3);
      expect(await page.getByRole("button", { name: "Clear all" }).count()).toBe(1);

      await page.locator('.library-chip[data-clear="unread"]').click();
      expect(await page.locator('.library-chip[data-clear="unread"]').count()).toBe(0);
      expect(new URL(page.url()).searchParams.has("unread")).toBe(false);

      await page.locator("#library-search").focus();
      await page.keyboard.press("Escape");
      expect(await page.locator("#library-search").inputValue()).toBe("");
      expect(errors).toEqual([]);
      await context.close();
    });
  }
});
