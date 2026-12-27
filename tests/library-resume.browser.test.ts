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
  { slug: "first-post", title: "First Post" },
  { slug: "second-post", title: "Second Post" },
  { slug: "third-post", title: "Third Post" },
  { slug: "fourth-post", title: "Fourth Post" },
  { slug: "fifth-post", title: "Fifth Post" },
  { slug: "sixth-post", title: "Sixth Post" },
] as const;

function cardTitles(page: Page): Promise<string[]> {
  return page.locator(".item h2 a").evaluateAll((links) => links.map((link) => link.textContent ?? ""));
}

async function addArticle(libraryDir: string, slug: string, title: string, generatedAt: string): Promise<void> {
  const audioPath = join(libraryDir, "audio", `${slug}.mp3`);
  const jsonPath = join(libraryDir, "stories", `${slug}.json`);
  const textPath = join(libraryDir, "text", `${slug}.txt`);
  const imagePath = join(libraryDir, "images", `${slug}.jpg`);
  await copyFile(seedAudio, audioPath);
  await copyFile(seedImage, imagePath);
  await writeFile(jsonPath, JSON.stringify({ title, text: title }));
  await writeFile(textPath, `${title}\n`);
  await appendLibraryItem(libraryDir, {
    slug,
    title,
    sourceName: "Fixture",
    sourceUrl: `https://example.com/${slug}`,
    audioPath,
    jsonPath,
    textPath,
    imagePath,
    imageUrl: `/images/${slug}.jpg`,
    publishedAt: generatedAt,
    generatedAt,
    estimatedCostUsd: 0,
    wordCount: 3,
    characterCount: title.length,
  });
}

async function resumeLibrary(page: Page, kind: "visibility" | "pageshow" | "focus"): Promise<void> {
  await page.evaluate((eventKind) => {
    if (eventKind === "visibility") {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      return;
    }
    if (eventKind === "pageshow") {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      return;
    }
    window.dispatchEvent(new Event("focus"));
  }, kind);
}

describe.skipIf(!existsSync(chromium.executablePath()))("library resume refresh", () => {
  const store = new MemoryStore();
  let browser: Browser;
  let baseUrl: string;
  let libraryDir: string;
  let server: ReturnType<typeof createServer>;
  let added = 0;

  beforeAll(async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-resume-"));
    for (const dir of ["audio", "stories", "images", "text"]) await mkdir(join(libraryDir, dir));
    for (const [index, article] of articles.entries()) {
      await addArticle(libraryDir, article.slug, article.title, `2026-01-0${index + 1}T00:00:00.000Z`);
      const submission = await store.createSubmission({
        slug: article.slug,
        type: "url",
        title: article.title,
        submittedBy: adminUser,
      });
      await store.updateSubmission(submission.id, "succeeded", { slug: article.slug });
    }
    const config = {
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1",
      libraryDir,
      enableAlignment: false,
    } as PirateRadioConfig;
    const handler = createPirateRadioRequestHandler({
      config,
      store,
      authenticator: new FakeAuthenticator({ user: adminUser, isAdmin: true }),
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

  test("refetches the article list when the page becomes visible again", { timeout: 60_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 412, height: 800 } });
    try {
      await page.goto(`${baseUrl}/`);
      await expect.poll(() => cardTitles(page)).toContain("Sixth Post");
      expect(await cardTitles(page)).not.toContain("Resume Visible Post");

      added += 1;
      await addArticle(libraryDir, `resume-visible-${added}`, "Resume Visible Post", "2026-12-27T17:00:00.000Z");
      const libraryFetches: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/library.json") libraryFetches.push(request.url());
      });

      await resumeLibrary(page, "visibility");
      await expect.poll(() => libraryFetches.length).toBeGreaterThan(0);
      await expect.poll(() => cardTitles(page)).toContain("Resume Visible Post");
    } finally {
      await page.close();
    }
  });

  test("refetches on persisted pageshow and window focus", { timeout: 60_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 412, height: 800 } });
    try {
      await page.goto(`${baseUrl}/`);
      await expect.poll(() => cardTitles(page)).toContain("Sixth Post");

      added += 1;
      await addArticle(libraryDir, `resume-pageshow-${added}`, "Resume Pageshow Post", "2026-12-27T17:10:00.000Z");
      await resumeLibrary(page, "pageshow");
      await expect.poll(() => cardTitles(page)).toContain("Resume Pageshow Post");

      added += 1;
      await addArticle(libraryDir, `resume-focus-${added}`, "Resume Focus Post", "2026-12-27T17:20:00.000Z");
      await resumeLibrary(page, "focus");
      await expect.poll(() => cardTitles(page)).toContain("Resume Focus Post");
    } finally {
      await page.close();
    }
  });

  test("keeps scroll position and offers a new-articles pill when the reader is mid-list", { timeout: 60_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 412, height: 640 } });
    try {
      await page.goto(`${baseUrl}/`);
      await expect.poll(() => cardTitles(page)).toContain("Sixth Post");
      await page.evaluate(() => window.scrollTo(0, 420));
      const before = await page.evaluate(() => window.scrollY);
      expect(before).toBeGreaterThan(80);

      added += 1;
      await addArticle(libraryDir, `resume-pill-${added}`, "Resume Pill Post", "2026-12-27T17:30:00.000Z");
      await resumeLibrary(page, "visibility");

      const pill = page.getByRole("button", { name: /1 new article/i });
      await pill.waitFor();
      expect(await cardTitles(page)).not.toContain("Resume Pill Post");
      const mid = await page.evaluate(() => window.scrollY);
      expect(Math.abs(mid - before)).toBeLessThan(8);

      await pill.click();
      await expect.poll(() => cardTitles(page)).toContain("Resume Pill Post");
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(8);
    } finally {
      await page.close();
    }
  });

  test("resume does not stop a playing library card", { timeout: 60_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 412, height: 800 } });
    try {
      await page.goto(`${baseUrl}/`);
      await expect.poll(() => cardTitles(page)).toContain("Sixth Post");
      const card = page.locator(".item").first();
      await card.locator(".shk-btn_toggle").click();
      await expect.poll(async () => {
        const [minutes, seconds] = ((await card.locator(".shk-time_now").textContent()) ?? "00:00").split(":").map(Number);
        return minutes * 60 + seconds;
      }, { timeout: 10_000 }).toBeGreaterThan(0);
      const clockSeconds = async () => {
        const [minutes, seconds] = ((await card.locator(".shk-time_now").textContent()) ?? "00:00").split(":").map(Number);
        return minutes * 60 + seconds;
      };
      const before = await clockSeconds();

      await resumeLibrary(page, "visibility");
      await page.waitForTimeout(1500);
      const after = await clockSeconds();
      const label = await card.locator(".shk-btn_toggle").getAttribute("aria-label");
      expect(label ?? "", `clock ${before} -> ${after}`).toMatch(/pause/i);
      expect(after).toBeGreaterThanOrEqual(before);
    } finally {
      await page.close();
    }
  });

  test("a cold open shows the latest list", { timeout: 60_000 }, async () => {
    added += 1;
    await addArticle(libraryDir, `cold-open-${added}`, "Cold Open Post", "2026-12-27T17:40:00.000Z");
    const page = await browser.newPage({ viewport: { width: 412, height: 800 } });
    try {
      await page.goto(`${baseUrl}/`);
      await expect.poll(() => cardTitles(page)).toContain("Cold Open Post");
    } finally {
      await page.close();
    }
  });
});
