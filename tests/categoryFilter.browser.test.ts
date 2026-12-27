import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { PirateRadioConfig } from "../src/config.js";
import { appendLibraryItem, updateLibraryTopic } from "../src/library.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { FakeAuthenticator, MemoryStore, adminUser, memberUser } from "./support/fakes.js";

const seedRoot = join(dirname(fileURLToPath(import.meta.url)), "../scripts/dev/seed-assets");
const seedAudio = join(seedRoot, "audio/notes-on-shipping-audio.mp3");
const seedImage = join(seedRoot, "images/return-of-the-generalist-engineer.jpg");

const articles = [
  { slug: "agents", title: "Among the Agents", topic: "work", uploadedBy: memberUser },
  { slug: "micron", title: "Inside Micron", topic: "industry", uploadedBy: adminUser },
  { slug: "holiday", title: "Holiday Notes", topic: "other", uploadedBy: memberUser },
] as const;

function cardTitles(page: Page): Promise<string[]> {
  return page.locator(".item h2 a").evaluateAll((links) => links.map((link) => link.textContent ?? ""));
}

describe.skipIf(!existsSync(chromium.executablePath()))("category filter sheet", () => {
  const store = new MemoryStore();
  const authenticator = new FakeAuthenticator({ user: memberUser, isAdmin: false });
  let browser: Browser;
  let baseUrl: string;
  let libraryDir: string;
  let server: ReturnType<typeof createServer>;

  beforeAll(async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-topics-"));
    for (const dir of ["audio", "stories", "images", "text"]) await mkdir(join(libraryDir, dir));
    for (const [index, article] of articles.entries()) {
      const audioPath = join(libraryDir, "audio", `${article.slug}.mp3`);
      const jsonPath = join(libraryDir, "stories", `${article.slug}.json`);
      const textPath = join(libraryDir, "text", `${article.slug}.txt`);
      const imagePath = join(libraryDir, "images", `${article.slug}.jpg`);
      await copyFile(seedAudio, audioPath);
      await copyFile(seedImage, imagePath);
      await writeFile(jsonPath, JSON.stringify({ title: article.title, text: article.title }));
      await writeFile(textPath, `${article.title}\n`);
      await appendLibraryItem(libraryDir, {
        slug: article.slug,
        title: article.title,
        sourceName: "Fixture",
        sourceUrl: `https://example.com/${article.slug}`,
        audioPath,
        jsonPath,
        textPath,
        imagePath,
        imageUrl: `/images/${article.slug}.jpg`,
        publishedAt: `2026-01-0${index + 1}T00:00:00.000Z`,
        generatedAt: `2026-01-0${index + 1}T00:00:00.000Z`,
        estimatedCostUsd: 0,
        wordCount: 3,
        characterCount: article.title.length,
        topic: article.topic,
        topicSource: "grok",
      });
      const submission = await store.createSubmission({
        slug: article.slug,
        type: "url",
        title: article.title,
        submittedBy: article.uploadedBy,
      });
      await store.updateSubmission(submission.id, "succeeded", { slug: article.slug });
    }
    const config = {
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1",
      libraryDir,
      enableAlignment: false,
    } as PirateRadioConfig;
    const handler = createPirateRadioRequestHandler({ config, store, authenticator });
    server = createServer((request, response) => void handler(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = config.publicBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch();
  });

  beforeEach(async () => {
    for (const article of articles) {
      await updateLibraryTopic(libraryDir, article.slug, { topic: article.topic, topicSource: "grok" });
    }
    store.filterDefaults.clear();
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
    test(`hides Work for a member and saves a default at ${viewport.width}px`, { timeout: 90_000 }, async () => {
      authenticator.principal = { user: memberUser, isAdmin: false };
      store.filterDefaults.delete(memberUser.id);
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: "light",
      });
      const page = await context.newPage();
      const errors: Error[] = [];
      page.on("pageerror", (error) => errors.push(error));

      await page.goto(`${baseUrl}/`);
      await expect.poll(() => cardTitles(page)).toEqual(["Holiday Notes", "Inside Micron"]);
      expect(new URL(page.url()).searchParams.get("hideWork")).toBe("1");

      await page.locator("#library-filter-open").click();
      const panel = page.locator("#library-filter-panel");
      await panel.waitFor();
      expect(await panel.getByRole("button", { name: /All topics/ }).count()).toBe(1);
      expect(await panel.getByRole("button", { name: /^Work/ }).count()).toBe(1);
      expect(await panel.getByRole("button", { name: /^Industry/ }).count()).toBe(1);
      expect(await panel.getByRole("button", { name: /^Other/ }).count()).toBe(1);
      expect(await panel.getByRole("button", { name: /Only mine/ }).count()).toBe(1);
      await panel.getByRole("button", { name: /^Industry/ }).click();
      await panel.getByRole("button", { name: /Only mine/ }).click();
      await expect.poll(() => cardTitles(page)).toEqual([]);
      await panel.getByRole("button", { name: "Anyone" }).click();
      await expect.poll(() => cardTitles(page)).toEqual(["Inside Micron"]);
      await panel.getByRole("button", { name: "Save as my default" }).click();
      await panel.getByRole("button", { name: /Show \d+ articles?/ }).click();

      await page.goto(`${baseUrl}/`);
      await expect.poll(() => cardTitles(page)).toEqual(["Inside Micron"]);
      expect(new URL(page.url()).searchParams.get("topic")).toBe("industry");

      await page.locator(".item-topic [data-topic-change]").click();
      await page.locator('.item-topic [data-topic-fix="other"]').click();
      await expect.poll(() => cardTitles(page)).toEqual([]);

      expect(errors).toEqual([]);
      await context.close();
    });
  }

  test("shows Work for an admin with no saved default", { timeout: 90_000 }, async () => {
    authenticator.principal = { user: adminUser, isAdmin: true };
    store.filterDefaults.delete(adminUser.id);
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(`${baseUrl}/`);
    await expect.poll(() => cardTitles(page)).toEqual(["Holiday Notes", "Inside Micron", "Among the Agents"]);
    await page.locator("#library-filter-open").click();
    await page.locator('#library-filter-panel [data-uploader="user-member"]').click();
    await expect.poll(() => cardTitles(page)).toEqual(["Holiday Notes", "Among the Agents"]);
    await context.close();
  });
});
