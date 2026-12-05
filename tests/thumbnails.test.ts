import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, test, vi } from "vitest";
import { appendLibraryItem, readLibraryManifest } from "../src/library.js";
import { backfillThumbnails } from "../src/thumbnailBackfill.js";
import { ensureArticleThumbnail, selectThumbnailCandidates } from "../src/thumbnails.js";

const pageUrl = "https://example.com/posts/harbor";

async function jpeg(width: number, height: number, red = 30): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: red, g: 60, b: 90 } },
  }).jpeg().toBuffer();
}

function response(bytes: Buffer, type = "image/jpeg", status = 200): Response {
  return new Response(new Uint8Array(bytes), { status, headers: { "content-type": type } });
}

describe("selectThumbnailCandidates", () => {
  test("reads og:image before later images", () => {
    const html = `<html><head><meta property="og:image" content="/cover.jpg"></head>
      <body><img src="later.png" width="800" height="500"></body></html>`;
    expect(selectThumbnailCandidates(html, pageUrl)).toEqual([
      { url: "https://example.com/cover.jpg", origin: "og" },
      { url: "https://example.com/posts/later.png", origin: "article" },
    ]);
  });

  test("reads a JSON-LD image when the page has no social image", () => {
    const html = `<html><head><script type="application/ld+json">{"thumbnailUrl":"/cover.jpg"}</script></head></html>`;
    expect(selectThumbnailCandidates(html, pageUrl)).toEqual([
      { url: "https://example.com/cover.jpg", origin: "jsonld" },
    ]);
  });

  test("reads link rel=image_src", () => {
    const html = `<html><head><link rel="image_src" href="https://cdn.example/wide.jpg"></head></html>`;
    expect(selectThumbnailCandidates(html, pageUrl)).toEqual([
      { url: "https://cdn.example/wide.jpg", origin: "image_src" },
    ]);
  });

  test("keeps the first large article image and skips logos, avatars, pixels, and svg icons", () => {
    const html = `<html><body>
      <img class="site-logo" src="/logo.png" width="400" height="400">
      <img alt="author avatar" src="/avatar.png" width="400" height="400">
      <img src="/pixel.gif" width="1" height="1">
      <img src="/icon.svg" width="400" height="400">
      <img src="story.png" width="800" height="500">
    </body></html>`;
    expect(selectThumbnailCandidates(html, pageUrl)).toEqual([
      { url: "https://example.com/posts/story.png", origin: "article" },
    ]);
  });

  test("puts an explicit override after the page candidates", () => {
    const html = `<html><head><meta property="og:image" content="https://cdn.example/og.jpg"></head></html>`;
    expect(selectThumbnailCandidates(html, pageUrl, "https://cdn.example/override.jpg")).toEqual([
      { url: "https://cdn.example/og.jpg", origin: "og" },
      { url: "https://cdn.example/override.jpg", origin: "override" },
    ]);
  });

  test("returns nothing when the page has no image", () => {
    const html = `<html><head><title>Great powers have many great cities</title></head>
      <body><article><h1>Great powers have many great cities</h1><p>A redacted fixture paragraph.</p></article></body></html>`;
    expect(selectThumbnailCandidates(html, "https://example.com/great-powers")).toEqual([]);
  });
});

describe("ensureArticleThumbnail", () => {
  let libraryDir: string;

  afterEach(async () => {
    if (libraryDir) await rm(libraryDir, { recursive: true, force: true });
  });

  test("downloads the first image that is large enough and stores a local webp", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-thumbs-"));
    const small = await jpeg(120, 80);
    const large = await jpeg(640, 400, 80);
    const fetched: string[] = [];
    const outcome = await ensureArticleThumbnail({
      pageUrl,
      title: "Harbor Notes",
      libraryDir,
      slug: "harbor-notes",
      candidates: [
        { url: "https://cdn.example/small.jpg", origin: "og" },
        { url: "https://cdn.example/large.jpg", origin: "article" },
      ],
      fetchImage: async (url) => {
        fetched.push(String(url));
        if (String(url).endsWith("small.jpg")) return response(small);
        if (String(url).endsWith("large.jpg")) return response(large);
        return response(Buffer.from("nope"), "text/html", 404);
      },
    });

    expect(fetched).toEqual(["https://cdn.example/small.jpg", "https://cdn.example/large.jpg"]);
    expect(outcome.action).toBe("found");
    expect(outcome.thumbnail).toMatchObject({
      imageUrl: "/images/harbor-notes.webp",
      origin: "article",
      generated: false,
      originalUrl: "https://cdn.example/large.jpg",
    });
    const meta = await sharp(await readFile(outcome.thumbnail!.imagePath)).metadata();
    expect(meta.format).toBe("webp");
    expect(Math.min(meta.width ?? 0, meta.height ?? 0)).toBeGreaterThanOrEqual(300);
  });

  test("rejects a non-image content type and does not store a letter tile", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-thumbs-"));
    const outcome = await ensureArticleThumbnail({
      pageUrl: "https://example.com/great-powers",
      title: "Great powers have many great cities",
      libraryDir,
      slug: "great-powers",
      html: `<html><head><meta property="og:image" content="https://cdn.example/track.gif"></head></html>`,
      canGenerate: false,
      fetchImage: async () => response(Buffer.from("<svg></svg>"), "image/svg+xml"),
    });

    expect(outcome.action).toBe("failed");
    expect(outcome.thumbnail).toBeUndefined();
    await expect(readFile(join(libraryDir, "images", "great-powers.webp"))).rejects.toThrow();
  });

  test("stores a generated image with a corner mark and records the cost on the thumbnail", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-thumbs-"));
    const source = await sharp({
      create: { width: 800, height: 500, channels: 3, background: { r: 20, g: 40, b: 60 } },
    }).png().toBuffer();
    const logs: string[] = [];
    const spy = vi.spyOn(console, "info").mockImplementation((message) => {
      logs.push(String(message));
    });
    let prompt = "";
    try {
      const outcome = await ensureArticleThumbnail({
        pageUrl,
        title: "Harbor Notes",
        summary: "A short deck.",
        libraryDir,
        slug: "harbor-notes",
        generate: async (value) => {
          prompt = value;
          return { bytes: source, estimatedCostUsd: 0.02 };
        },
      });
      expect(prompt).toContain("Harbor Notes");
      expect(prompt).toContain("A short deck.");
      expect(prompt).toContain("No text");
      expect(outcome.action).toBe("generated");
      expect(outcome.thumbnail).toMatchObject({ origin: "generated", generated: true, estimatedCostUsd: 0.02 });
      const marked = await sharp(await readFile(outcome.thumbnail!.imagePath)).raw().toBuffer({ resolveWithObject: true });
      const plain = await sharp(source)
        .resize({ width: marked.info.width, height: marked.info.height, fit: "fill" })
        .raw()
        .toBuffer();
      const mark = Math.max(12, Math.round(marked.info.width * 0.025));
      let lighter = 0;
      for (let y = marked.info.height - mark; y < marked.info.height - 4; y += 1) {
        for (let x = marked.info.width - mark; x < marked.info.width - 4; x += 1) {
          const index = (y * marked.info.width + x) * marked.info.channels;
          if ((marked.data[index] ?? 0) > (plain[index] ?? 0)) lighter += 1;
        }
      }
      expect(lighter).toBeGreaterThan(0);
      const line = logs.join("\n");
      expect(line).not.toContain("thumbnail_generated");
      expect(line).not.toContain(prompt);
      expect(line).not.toContain("xai-");
    } finally {
      spy.mockRestore();
    }
  });

  test("keeps the previous image when generation throws and stores a picture on the next try", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-thumbs-"));
    const source = await jpeg(640, 400);
    const failed = await ensureArticleThumbnail({
      pageUrl,
      title: "Harbor Notes",
      libraryDir,
      slug: "harbor-notes",
      generate: async () => {
        throw new Error("xAI image failed (500)");
      },
    });
    expect(failed.action).toBe("failed");
    expect(failed.thumbnail).toBeUndefined();
    await expect(readFile(join(libraryDir, "images", "harbor-notes.webp"))).rejects.toThrow();

    const stored = await ensureArticleThumbnail({
      pageUrl,
      title: "Harbor Notes",
      libraryDir,
      slug: "harbor-notes",
      generate: async () => ({ bytes: source, estimatedCostUsd: 0.02 }),
    });
    expect(stored.action).toBe("generated");
    expect(stored.thumbnail?.origin).toBe("generated");
  });

  test("a dry run reports a found image and does not write a file", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-thumbs-"));
    const large = await jpeg(640, 400);
    const outcome = await ensureArticleThumbnail({
      pageUrl,
      title: "Harbor Notes",
      libraryDir,
      slug: "harbor-notes",
      dryRun: true,
      candidates: [{ url: "https://cdn.example/large.jpg", origin: "og" }],
      fetchImage: async () => response(large),
    });
    expect(outcome).toEqual({ action: "found" });
    await expect(readFile(join(libraryDir, "images", "harbor-notes.webp"))).rejects.toThrow();
  });
});

describe("backfillThumbnails", () => {
  let libraryDir: string;

  afterEach(async () => {
    if (libraryDir) await rm(libraryDir, { recursive: true, force: true });
  });

  test("fills a missing thumbnail once and leaves audio in place", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-thumbs-"));
    await mkdir(join(libraryDir, "images"), { recursive: true });
    await mkdir(join(libraryDir, "audio"), { recursive: true });
    await mkdir(join(libraryDir, "stories"), { recursive: true });
    const readyPath = join(libraryDir, "images", "ready.jpg");
    const readyAudio = join(libraryDir, "audio", "ready.mp3");
    await writeFile(readyPath, Buffer.from("ready-image"));
    await writeFile(readyAudio, Buffer.from("ready-audio"));
    await appendLibraryItem(libraryDir, {
      slug: "ready",
      title: "Ready",
      sourceUrl: "https://example.com/ready",
      sourceName: "Example",
      audioPath: readyAudio,
      jsonPath: join(libraryDir, "stories", "ready.json"),
      textPath: join(libraryDir, "text", "ready.txt"),
      imagePath: readyPath,
      imageUrl: "/images/ready.jpg",
      imageOrigin: "og",
      publishedAt: "",
      generatedAt: "2026-01-01T00:00:00.000Z",
      estimatedCostUsd: 0,
      wordCount: 1,
      characterCount: 5,
    });
    const audioPath = join(libraryDir, "audio", "missing.mp3");
    await writeFile(audioPath, Buffer.from("audio-bytes"));
    await writeFile(join(libraryDir, "stories", "missing.json"), JSON.stringify({
      title: "Missing",
      sourceUrl: "https://example.com/missing",
      text: "Body",
    }));
    await appendLibraryItem(libraryDir, {
      slug: "missing",
      title: "Missing",
      sourceUrl: "https://example.com/missing",
      sourceName: "Example",
      audioPath,
      jsonPath: join(libraryDir, "stories", "missing.json"),
      textPath: join(libraryDir, "text", "missing.txt"),
      publishedAt: "",
      generatedAt: "2026-01-02T00:00:00.000Z",
      estimatedCostUsd: 0,
      wordCount: 1,
      characterCount: 4,
    });

    const large = await jpeg(640, 400);
    const fetchPage = async () => new Response(
      `<html><head><meta property="og:image" content="https://cdn.example/cover.jpg"></head></html>`,
      { status: 200, headers: { "content-type": "text/html" } },
    );
    const fetchImage = async () => response(large);
    const dry = await backfillThumbnails({ libraryDir, dryRun: true, canGenerate: false, fetchPage, fetchImage });
    expect(dry).toEqual({ skipped: 1, found: 1, generated: 0, failed: 0, deferred: 0 });
    await expect(readFile(join(libraryDir, "images", "missing.webp"))).rejects.toThrow();

    const written = await backfillThumbnails({ libraryDir, canGenerate: false, fetchPage, fetchImage });
    expect(written).toEqual({ skipped: 1, found: 1, generated: 0, failed: 0, deferred: 0 });
    const again = await backfillThumbnails({ libraryDir, canGenerate: false, fetchPage, fetchImage });
    expect(again).toEqual({ skipped: 2, found: 0, generated: 0, failed: 0, deferred: 0 });
    expect(await readFile(audioPath)).toEqual(Buffer.from("audio-bytes"));
    const manifest = await readLibraryManifest(libraryDir);
    expect(manifest.items.find((item) => item.slug === "missing")).toMatchObject({
      audioPath,
      imageUrl: "/images/missing.webp",
      imageOrigin: "og",
    });
    const story = JSON.parse(await readFile(join(libraryDir, "stories", "missing.json"), "utf8")) as { heroImageUrl?: string };
    expect(story.heroImageUrl).toBe("/images/missing.webp");
  });

  test("a dry run with generation enabled counts a missing picture and does not call the model", async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-thumbs-"));
    await mkdir(join(libraryDir, "images"), { recursive: true });
    await mkdir(join(libraryDir, "audio"), { recursive: true });
    const audioPath = join(libraryDir, "audio", "notes.mp3");
    const imagePath = join(libraryDir, "images", "notes.webp");
    await writeFile(audioPath, Buffer.from("audio-bytes"));
    await writeFile(imagePath, Buffer.from("letter-tile"));
    await appendLibraryItem(libraryDir, {
      slug: "notes",
      title: "Notes on Shipping Software That Reads Itself Aloud",
      sourceUrl: "custom-text://notes",
      sourceName: "Custom Text",
      sourceType: "custom-text",
      audioPath,
      jsonPath: join(libraryDir, "stories", "notes.json"),
      textPath: join(libraryDir, "text", "notes.txt"),
      imagePath,
      imageUrl: "/images/notes.webp",
      imageOrigin: "placeholder",
      publishedAt: "",
      generatedAt: "2026-01-01T00:00:00.000Z",
      estimatedCostUsd: 0,
      wordCount: 1,
      characterCount: 4,
    });

    const dry = await backfillThumbnails({
      libraryDir,
      dryRun: true,
      canGenerate: true,
      generate: async () => {
        throw new Error("dry run called the model");
      },
      fetchPage: async () => new Response("", { status: 404 }),
    });
    expect(dry).toEqual({ skipped: 0, found: 0, generated: 1, failed: 0, deferred: 0 });
    expect(await readFile(imagePath)).toEqual(Buffer.from("letter-tile"));

    const picture = await jpeg(640, 400, 180);
    const written = await backfillThumbnails({
      libraryDir,
      canGenerate: true,
      generate: async () => ({ bytes: picture, estimatedCostUsd: 0.02 }),
      fetchPage: async () => new Response("", { status: 404 }),
    });
    expect(written).toEqual({ skipped: 0, found: 0, generated: 1, failed: 0, deferred: 0 });
    const manifest = await readLibraryManifest(libraryDir);
    expect(manifest.items[0]).toMatchObject({
      imageOrigin: "generated",
      imageGenerated: true,
      estimatedCostUsd: 0.02,
    });
    expect((await sharp(await readFile(imagePath)).metadata()).format).toBe("webp");
  });
});
