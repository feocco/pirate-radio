import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { backfillAlignment } from "../src/backfillAlignment.js";
import { appendLibraryItem, readLibraryManifest } from "../src/library.js";

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

async function addItem(
  libraryDir: string,
  slug: string,
  options: { aligned?: boolean; missingFile?: boolean } = {},
) {
  await mkdir(join(libraryDir, "audio"), { recursive: true });
  await mkdir(join(libraryDir, "alignment"), { recursive: true });
  const audioPath = join(libraryDir, "audio", `${slug}.mp3`);
  await writeFile(audioPath, Buffer.from(`${slug}-audio`));
  const alignmentPath = join(libraryDir, "alignment", `${slug}.json`);
  if (options.aligned && !options.missingFile) {
    await writeFile(alignmentPath, `${JSON.stringify({ words: [{ word: slug, start: 0, end: 0.2 }] }, null, 2)}\n`);
  }
  await appendLibraryItem(libraryDir, {
    slug,
    title: slug,
    sourceUrl: `https://example.com/${slug}`,
    sourceName: "Example",
    audioPath,
    jsonPath: join(libraryDir, "stories", `${slug}.json`),
    textPath: join(libraryDir, "text", `${slug}.txt`),
    alignmentPath: options.aligned ? alignmentPath : undefined,
    alignmentUrl: options.aligned ? `/alignment/${slug}.json` : undefined,
    hasAlignment: Boolean(options.aligned),
    publishedAt: "",
    generatedAt: "2026-01-01T00:00:00.000Z",
    estimatedCostUsd: 0,
    wordCount: 1,
    characterCount: 4,
  });
  return { audioPath, alignmentPath };
}

describe("backfillAlignment", () => {
  test("skips items that already have a valid alignment file and hasAlignment true", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-backfill-align-"));
    await addItem(tempDir, "ready", { aligned: true });
    const transcribe = vi.fn(async () => ({ words: [{ word: "nope", start: 0, end: 0.1 }] }));

    const report = await backfillAlignment({ libraryDir: tempDir, transcribe });

    expect(report).toMatchObject({ processed: 0, skipped: 1, failed: [] });
    expect(transcribe).not.toHaveBeenCalled();
  });

  test("backfills missing alignment and is idempotent on rerun", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-backfill-align-"));
    await addItem(tempDir, "ready", { aligned: true });
    const missing = await addItem(tempDir, "missing");
    const transcribe = vi.fn(async (audioPath: string) => ({
      words: [{ word: audioPath.includes("missing") ? "Missing" : "Ready", start: 0, end: 0.2 }],
    }));

    const first = await backfillAlignment({ libraryDir: tempDir, transcribe });
    expect(first).toMatchObject({ processed: 1, skipped: 1, failed: [] });
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(transcribe).toHaveBeenCalledWith(missing.audioPath);

    const manifest = await readLibraryManifest(tempDir);
    expect(manifest.items.find((item) => item.slug === "missing")).toMatchObject({
      hasAlignment: true,
      alignmentUrl: "/alignment/missing.json",
    });
    const written = JSON.parse(await readFile(missing.alignmentPath, "utf8")) as { words: Array<{ word: string }> };
    expect(written.words[0]?.word).toBe("Missing");

    const second = await backfillAlignment({ libraryDir: tempDir, transcribe });
    expect(second).toMatchObject({ processed: 0, skipped: 2, failed: [] });
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  test("treats a missing alignment file as needing backfill even when hasAlignment is true", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-backfill-align-"));
    await addItem(tempDir, "stale", { aligned: true, missingFile: true });
    const transcribe = vi.fn(async () => ({ words: [{ word: "Stale", start: 0, end: 0.2 }] }));

    const report = await backfillAlignment({ libraryDir: tempDir, transcribe });
    expect(report.processed).toBe(1);
    expect(transcribe).toHaveBeenCalledOnce();
  });

  test("honors --slug, --limit, and --dry-run", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-backfill-align-"));
    await addItem(tempDir, "one");
    await addItem(tempDir, "two");
    await addItem(tempDir, "three");
    const transcribe = vi.fn(async () => ({ words: [{ word: "Word", start: 0, end: 0.2 }] }));

    const dry = await backfillAlignment({ libraryDir: tempDir, dryRun: true, transcribe });
    expect(dry).toMatchObject({ processed: 3, skipped: 0, failed: [] });
    expect(transcribe).not.toHaveBeenCalled();
    await expect(readFile(join(tempDir, "alignment", "one.json"))).rejects.toThrow();

    const slugOnly = await backfillAlignment({ libraryDir: tempDir, slug: "two", transcribe });
    expect(slugOnly).toMatchObject({ processed: 1, skipped: 0, failed: [] });
    expect((await readLibraryManifest(tempDir)).items.find((item) => item.slug === "two")?.hasAlignment).toBe(true);
    expect((await readLibraryManifest(tempDir)).items.find((item) => item.slug === "one")?.hasAlignment).toBeFalsy();

    const limited = await backfillAlignment({ libraryDir: tempDir, limit: 1, transcribe });
    expect(limited.processed).toBe(1);
    const aligned = (await readLibraryManifest(tempDir)).items.filter((item) => item.hasAlignment);
    expect(aligned).toHaveLength(2);
  });

  test("continues after one item fails and records the reason", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-backfill-align-"));
    await addItem(tempDir, "good");
    await addItem(tempDir, "bad");
    const transcribe = vi.fn(async (audioPath: string) => {
      if (audioPath.includes("bad")) throw new Error("xAI stt failed (503)");
      return { words: [{ word: "Good", start: 0, end: 0.2 }] };
    });

    const report = await backfillAlignment({ libraryDir: tempDir, transcribe, concurrency: 1 });
    expect(report.processed).toBe(1);
    expect(report.failed).toEqual([{ slug: "bad", reason: "xAI stt failed (503)" }]);
    const manifest = await readLibraryManifest(tempDir);
    expect(manifest.items.find((item) => item.slug === "good")?.hasAlignment).toBe(true);
    expect(manifest.items.find((item) => item.slug === "bad")?.hasAlignment).toBeFalsy();
  });
});
