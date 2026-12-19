import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { appendLibraryItem, readLibraryManifest } from "../src/library.js";
import { refreshLibraryArticle } from "../src/workflow.js";

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

async function seedLegacyArticle(libraryDir: string, slug = "legacy-article") {
  await mkdir(join(libraryDir, "audio"), { recursive: true });
  await mkdir(join(libraryDir, "stories"), { recursive: true });
  await mkdir(join(libraryDir, "text"), { recursive: true });
  const audioPath = join(libraryDir, "audio", `${slug}.mp3`);
  const jsonPath = join(libraryDir, "stories", `${slug}.json`);
  const textPath = join(libraryDir, "text", `${slug}.txt`);
  await writeFile(audioPath, Buffer.from("legacy mp3"));
  await writeFile(jsonPath, JSON.stringify({ title: "Legacy", text: "Body text.", sourceUrl: "https://example.com/legacy" }));
  await writeFile(textPath, "Legacy\n\nBody text.\n");
  await appendLibraryItem(libraryDir, {
    slug,
    title: "Legacy",
    sourceUrl: "https://example.com/legacy",
    sourceName: "Example",
    audioPath,
    jsonPath,
    textPath,
    publishedAt: "",
    generatedAt: "2026-01-01T00:00:00.000Z",
    estimatedCostUsd: 0,
    wordCount: 2,
    characterCount: 10,
  });
  return { audioPath, jsonPath, textPath };
}

describe("refreshLibraryArticle alignment", () => {
  test("refresh without regenerating audio writes alignment for a legacy MP3", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-refresh-align-"));
    const { audioPath } = await seedLegacyArticle(tempDir);
    const transcribe = vi.fn(async () => ({
      words: [
        { word: "Legacy", start: 0, end: 0.3 },
        { word: "Body", start: 0.3, end: 0.6 },
      ],
    }));

    const result = await refreshLibraryArticle({
      slug: "legacy-article",
      libraryDir: tempDir,
      transcribe,
      readArticle: vi.fn(async () => ({
        sourceUrl: "https://example.com/legacy",
        title: "Legacy refreshed",
        text: "Body text.",
        wordCount: 2,
        characterCount: 10,
        extractedAt: "2026-12-19T00:00:00.000Z",
      })),
    });

    expect(transcribe).toHaveBeenCalledWith(audioPath);
    expect(result.status).toBe("refreshed");
    expect(result.libraryItem).toMatchObject({
      hasAlignment: true,
      alignmentUrl: "/alignment/legacy-article.json",
    });
    const written = JSON.parse(await readFile(join(tempDir, "alignment", "legacy-article.json"), "utf8")) as {
      words: Array<{ word: string }>;
    };
    expect(written.words.map((word) => word.word)).toEqual(["Legacy", "Body"]);
  });

  test("refresh with regenerateAudio requests TTS timestamps and writes alignment", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-refresh-align-"));
    await seedLegacyArticle(tempDir);
    const synthesize = vi.fn(async ({ outputPath, includeTimestamps }) => {
      expect(includeTimestamps).toBe(true);
      await writeFile(outputPath, Buffer.from("regenerated mp3"));
      return {
        provider: "mock",
        outputPath,
        estimatedCostUsd: 0.02,
        words: [
          { word: "Updated", start: 0, end: 0.4 },
          { word: "story", start: 0.4, end: 0.8 },
        ],
      };
    });
    const transcribe = vi.fn(async () => {
      throw new Error("STT should not run when TTS timestamps exist");
    });

    const result = await refreshLibraryArticle({
      slug: "legacy-article",
      libraryDir: tempDir,
      regenerateAudio: true,
      synthesize,
      transcribe,
      readArticle: vi.fn(async () => ({
        sourceUrl: "https://example.com/legacy",
        title: "Updated story",
        text: "Updated story body.",
        wordCount: 3,
        characterCount: 19,
        extractedAt: "2026-12-19T01:00:00.000Z",
      })),
    });

    expect(synthesize).toHaveBeenCalledOnce();
    expect(transcribe).not.toHaveBeenCalled();
    expect(result.libraryItem).toMatchObject({
      hasAlignment: true,
      alignmentUrl: "/alignment/legacy-article.json",
    });
    const written = JSON.parse(await readFile(join(tempDir, "alignment", "legacy-article.json"), "utf8")) as {
      words: Array<{ word: string }>;
    };
    expect(written.words.map((word) => word.word)).toEqual(["Updated", "story"]);
  });

  test("refresh with regenerateAudio falls back to STT when TTS timestamps are absent", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-refresh-align-"));
    const { audioPath } = await seedLegacyArticle(tempDir);
    const transcribe = vi.fn(async () => ({
      words: [{ word: "Fallback", start: 0, end: 0.5 }],
    }));

    const result = await refreshLibraryArticle({
      slug: "legacy-article",
      libraryDir: tempDir,
      regenerateAudio: true,
      transcribe,
      synthesize: vi.fn(async ({ outputPath }) => {
        await writeFile(outputPath, Buffer.from("regenerated mp3"));
        return { provider: "mock", outputPath, estimatedCostUsd: 0.02 };
      }),
      readArticle: vi.fn(async () => ({
        sourceUrl: "https://example.com/legacy",
        title: "Updated story",
        text: "Updated story body.",
        wordCount: 3,
        characterCount: 19,
        extractedAt: "2026-12-19T01:00:00.000Z",
      })),
    });

    expect(transcribe).toHaveBeenCalledWith(audioPath);
    expect(result.libraryItem?.hasAlignment).toBe(true);
    const manifest = await readLibraryManifest(tempDir);
    expect(manifest.items[0]?.alignmentPath).toBe(join(tempDir, "alignment", "legacy-article.json"));
  });
});
