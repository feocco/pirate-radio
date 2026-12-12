import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { LIBRARY_CARD_CACHE_CONTROL } from "../src/cardImage.js";
import type { PirateRadioConfig } from "../src/config.js";
import { appendLibraryItem, readLibraryManifest } from "../src/library.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { ensureArticleThumbnail } from "../src/thumbnails.js";
import { FakeAuthenticator, MemoryStore } from "./support/fakes.js";

const SLUG = "busy-harbor";
const SOURCE_WIDTH = 1280;
const SOURCE_HEIGHT = 800;

async function detailedJpeg(): Promise<Buffer> {
  const row = Buffer.alloc(SOURCE_WIDTH * 3);
  for (let x = 0; x < SOURCE_WIDTH; x += 1) {
    row[x * 3] = (x * 17) & 255;
    row[x * 3 + 1] = (x * 9) & 255;
    row[x * 3 + 2] = (255 - x * 3) & 255;
  }
  const raw = Buffer.alloc(SOURCE_WIDTH * SOURCE_HEIGHT * 3);
  for (let y = 0; y < SOURCE_HEIGHT; y += 1) {
    row.copy(raw, y * SOURCE_WIDTH * 3);
    raw[y * SOURCE_WIDTH * 3] = y & 255;
  }
  return sharp(raw, { raw: { width: SOURCE_WIDTH, height: SOURCE_HEIGHT, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}

describe("library card images", () => {
  const servers: Array<ReturnType<typeof createServer>> = [];
  let libraryDir: string | undefined;
  let originalJpeg: Buffer;

  beforeAll(async () => {
    originalJpeg = await detailedJpeg();
    const source = await sharp(originalJpeg).metadata();
    expect(source.width).toBeGreaterThan(600);
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    })));
    if (libraryDir) await rm(libraryDir, { recursive: true, force: true });
    libraryDir = undefined;
  });

  test("serves a resized WebP for a large stored image and leaves the original in place", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-card-"));
    const images = join(libraryDir, "images");
    await mkdir(images, { recursive: true });
    const original = originalJpeg;
    const sourcePath = join(images, `${SLUG}.jpg`);
    await writeFile(sourcePath, original);
    await mkdir(join(libraryDir, "audio"), { recursive: true });
    const audioPath = join(libraryDir, "audio", `${SLUG}.mp3`);
    await writeFile(audioPath, Buffer.alloc(128));
    await appendLibraryItem(libraryDir, {
      slug: SLUG,
      title: "Busy Harbor",
      sourceUrl: "https://example.com/busy-harbor",
      sourceName: "Example",
      audioPath,
      jsonPath: join(libraryDir, "stories", `${SLUG}.json`),
      textPath: join(libraryDir, "text", `${SLUG}.txt`),
      imagePath: sourcePath,
      imageUrl: `/images/${SLUG}.jpg`,
      publishedAt: "",
      generatedAt: "2026-01-01T00:00:00.000Z",
      estimatedCostUsd: 0,
      wordCount: 1,
      characterCount: 1,
    });

    const baseUrl = await startServer(libraryDir);
    const hero = await fetch(`${baseUrl}/images/${SLUG}.jpg`);
    expect(hero.status).toBe(200);
    expect(hero.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await hero.arrayBuffer())).toEqual(original);

    const first = await fetch(`${baseUrl}/images/${SLUG}.card.webp`);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/webp");
    expect(first.headers.get("cache-control")).toBe("private, max-age=604800");
    const cardBytes = Buffer.from(await first.arrayBuffer());
    expect(cardBytes.byteLength).toBeLessThan(original.byteLength / 4);
    expect(cardBytes.byteLength).toBeLessThan(100_000);
    const meta = await sharp(cardBytes).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBeLessThanOrEqual(600);
    expect(meta.height).toBeLessThanOrEqual(600);
    expect(await readFile(sourcePath)).toEqual(original);

    const cardPath = join(images, `${SLUG}.card.webp`);
    const written = await stat(cardPath);
    const second = await fetch(`${baseUrl}/images/${SLUG}.card.webp`);
    expect(Buffer.from(await second.arrayBuffer())).toEqual(cardBytes);
    expect((await stat(cardPath)).mtimeMs).toBe(written.mtimeMs);

    const manifest = await readLibraryManifest(libraryDir);
    expect(manifest.items[0]?.imageUrl).toBe(`/images/${SLUG}.jpg`);
    expect(manifest.items[0]?.imageWidth).toBeUndefined();

    const replaced = await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: 220, g: 20, b: 20 } },
    }).jpeg().toBuffer();
    await writeFile(sourcePath, replaced);
    await utimes(sourcePath, new Date(Date.now() + 5_000), new Date(Date.now() + 5_000));
    const refreshed = await fetch(`${baseUrl}/images/${SLUG}.card.webp`);
    const refreshedBytes = Buffer.from(await refreshed.arrayBuffer());
    expect(refreshedBytes.equals(cardBytes)).toBe(false);
    const red = await sharp(refreshedBytes).raw().toBuffer({ resolveWithObject: true });
    const pixel = red.info.width * Math.floor(red.info.height / 2) + Math.floor(red.info.width / 2);
    const offset = pixel * red.info.channels;
    expect(red.data[offset]).toBeGreaterThan(180);
    expect(red.data[offset + 1]).toBeLessThan(80);
    expect(await readFile(sourcePath)).toEqual(replaced);
  });

  test("stores a card at ingest and keeps the larger hero file", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-card-"));
    const original = originalJpeg;
    const outcome = await ensureArticleThumbnail({
      pageUrl: "https://example.com/busy-harbor",
      title: "Busy Harbor",
      libraryDir,
      slug: SLUG,
      candidates: [{ url: "https://cdn.example/cover.jpg", origin: "og" }],
      fetchImage: async () => new Response(new Uint8Array(original), { headers: { "content-type": "image/jpeg" } }),
    });
    expect(outcome.action).toBe("found");
    const hero = await readFile(outcome.thumbnail!.imagePath);
    const card = await readFile(join(libraryDir, "images", `${SLUG}.card.webp`));
    const heroMeta = await sharp(hero).metadata();
    const cardMeta = await sharp(card).metadata();
    expect(heroMeta.format).toBe("webp");
    expect(heroMeta.width).toBeGreaterThan(cardMeta.width ?? 0);
    expect(cardMeta.format).toBe("webp");
    expect(cardMeta.width).toBeLessThanOrEqual(600);
    expect(cardMeta.height).toBeLessThanOrEqual(600);
    expect(card.byteLength).toBeLessThan(100_000);
    expect(card.byteLength).toBeLessThan(hero.byteLength);
    expect(outcome.thumbnail).toMatchObject({
      imageUrl: `/images/${SLUG}.webp`,
      cardWidth: cardMeta.width,
      cardHeight: cardMeta.height,
    });
  });

  test("the reader page's card URL is the image route that serves the card", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-card-"));
    const images = join(libraryDir, "images");
    await mkdir(images, { recursive: true });
    const sourcePath = join(images, `${SLUG}.jpg`);
    await writeFile(sourcePath, originalJpeg);
    await mkdir(join(libraryDir, "audio"), { recursive: true });
    await writeFile(join(libraryDir, "audio", `${SLUG}.mp3`), Buffer.alloc(128));
    await appendLibraryItem(libraryDir, {
      slug: SLUG,
      title: "Busy Harbor",
      sourceUrl: "https://example.com/busy-harbor",
      sourceName: "Example",
      audioPath: join(libraryDir, "audio", `${SLUG}.mp3`),
      jsonPath: join(libraryDir, "stories", `${SLUG}.json`),
      textPath: join(libraryDir, "text", `${SLUG}.txt`),
      imagePath: sourcePath,
      imageUrl: `/images/${SLUG}.jpg`,
      publishedAt: "",
      generatedAt: "2026-01-01T00:00:00.000Z",
      estimatedCostUsd: 0,
      wordCount: 1,
      characterCount: 1,
    });

    const baseUrl = await startServer(libraryDir);
    const page = await fetch(`${baseUrl}/`);
    expect(page.status).toBe(200);
    const html = await page.text();
    const manifest = await fetch(`${baseUrl}/library.json`).then((response) => response.json()) as {
      items: Array<{ imageUrl?: string }>;
    };
    const imageUrl = manifest.items[0]?.imageUrl;
    if (!imageUrl) throw new Error("library.json did not include the stored image");
    const cardUrl = readerCardUrl(html, imageUrl);
    expect(cardUrl).not.toBe(imageUrl);

    const card = await fetch(`${baseUrl}${cardUrl}`);
    expect(await isServedCard(card)).toBe(true);

    const drifted = await fetch(`${baseUrl}${readerCardUrl(driftedReader(), imageUrl)}`);
    expect(await isServedCard(drifted)).toBe(false);
  });

  test("a card request without a source image is 404, including a path that leaves the library", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-card-"));
    await mkdir(join(libraryDir, "images"), { recursive: true });
    const baseUrl = await startServer(libraryDir);
    expect((await fetch(`${baseUrl}/images/missing-article.card.webp`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/images/${encodeURIComponent("../../etc/passwd.card.webp")}`)).status).toBe(404);
    const anonymousAuthenticator = new FakeAuthenticator();
    anonymousAuthenticator.principal = undefined;
    const anonymous = await startServer(libraryDir, anonymousAuthenticator);
    expect((await fetch(`${anonymous}/images/missing-article.card.webp`)).status).toBe(401);
  });

  async function startServer(dir: string, authenticator = new FakeAuthenticator()): Promise<string> {
    const config: PirateRadioConfig = {
      port: 0,
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1:8123",
      libraryDir: dir,
      statePath: join(dir, "state.json"),
      pollIntervalMs: 60_000,
      maxNotificationsPerPoll: 1,
      feedUrl: "https://example.com/feed.xml",
      feeds: [],
      enableAlignment: false,
      oidcScopes: "openid",
      memberGroup: "pirate-radio-users",
      adminGroup: "pirate-radio-admins",
      sessionLifetimeHours: 24,
    };
    const handler = createPirateRadioRequestHandler({
      config,
      store: new MemoryStore(),
      authenticator,
    });
    const server = createServer((request, response) => {
      void handler(request, response);
    });
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.listen(0, "127.0.0.1", () => resolve());
      server.once("error", reject);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a TCP port");
    return `http://127.0.0.1:${address.port}`;
  }
});

function readerCardUrl(html: string, imageUrl: string): string {
  const start = html.indexOf("function libraryCardImageUrl(");
  if (start < 0) throw new Error("Reader HTML does not define libraryCardImageUrl");
  const open = html.indexOf("{", start);
  if (open < 0) throw new Error("Reader HTML libraryCardImageUrl has no body");
  let depth = 0;
  for (let index = open; index < html.length; index += 1) {
    const char = html[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        const source = html.slice(start, index + 1);
        let cardUrl: unknown;
        try {
          cardUrl = new Function(`return (${source})`)()(imageUrl);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error(`Reader card URL function failed: ${detail}`);
        }
        if (typeof cardUrl !== "string" || !cardUrl.startsWith("/")) {
          throw new Error(`Reader card URL for ${imageUrl} is ${JSON.stringify(cardUrl)}`);
        }
        return cardUrl;
      }
    }
  }
  throw new Error("Reader HTML libraryCardImageUrl function did not end");
}

function driftedReader(): string {
  return `<script>
function libraryCardImageUrl(imageUrl) {
  return imageUrl.replace(/\\.jpg$/, ".card.png");
}
</script>`;
}

async function isServedCard(response: Response): Promise<boolean> {
  if (response.status !== 200) return false;
  if (response.headers.get("content-type") !== "image/webp") return false;
  if (response.headers.get("cache-control") !== LIBRARY_CARD_CACHE_CONTROL) return false;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
}
