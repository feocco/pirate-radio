import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { appendLibraryItem, readLibraryManifest, updateLibraryTopic } from "../src/library.js";
import { backfillTopics } from "../src/topicBackfill.js";

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = undefined;
});

async function seedItem(libraryDir: string, slug: string, title: string) {
  const audioPath = join(libraryDir, "audio", `${slug}.mp3`);
  const jsonPath = join(libraryDir, "stories", `${slug}.json`);
  const textPath = join(libraryDir, "text", `${slug}.txt`);
  await mkdir(join(libraryDir, "audio"), { recursive: true });
  await mkdir(join(libraryDir, "stories"), { recursive: true });
  await mkdir(join(libraryDir, "text"), { recursive: true });
  await writeFile(audioPath, Buffer.from("mock mp3"));
  await writeFile(jsonPath, JSON.stringify({ title, text: title }));
  await writeFile(textPath, `${title}\n`);
  await appendLibraryItem(libraryDir, {
    slug,
    title,
    sourceUrl: `https://example.com/${slug}`,
    audioPath,
    jsonPath,
    textPath,
    publishedAt: "2026-01-01T00:00:00.000Z",
    generatedAt: "2026-01-01T00:00:00.000Z",
    estimatedCostUsd: 0,
    wordCount: 1,
    characterCount: title.length,
  });
}

describe("topic backfill", () => {
  test("labels unlabeled items and reports matching counts", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-topics-"));
    await seedItem(tempDir, "agents", "Among the Agents");
    await seedItem(tempDir, "micron", "Inside Micron");
    const classify = vi.fn(async (input: { title: string }) => input.title.includes("Agents") ? "work" as const : "industry" as const);

    const dry = await backfillTopics({ libraryDir: tempDir, dryRun: true, classify });
    expect(dry).toMatchObject({ libraryCount: 2, labeledCount: 0, processed: 2, skipped: 0 });
    expect(classify).not.toHaveBeenCalled();

    const report = await backfillTopics({ libraryDir: tempDir, classify });
    expect(report).toMatchObject({ libraryCount: 2, labeledCount: 2, processed: 2, failed: [] });
    const manifest = await readLibraryManifest(tempDir);
    expect(manifest.items.map((item) => item.topic).sort()).toEqual(["industry", "work"]);
  });

  test("skips a human label unless force is set", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-topics-"));
    await seedItem(tempDir, "agents", "Among the Agents");
    await updateLibraryTopic(tempDir, "agents", { topic: "other", topicSource: "human" });
    const classify = vi.fn(async () => "work" as const);

    const skipped = await backfillTopics({ libraryDir: tempDir, classify });
    expect(skipped).toMatchObject({ processed: 0, skipped: 1, labeledCount: 1 });
    expect((await readLibraryManifest(tempDir)).items[0]?.topic).toBe("other");

    const forced = await backfillTopics({ libraryDir: tempDir, classify, force: true });
    expect(forced.processed).toBe(1);
    expect((await readLibraryManifest(tempDir)).items[0]).toMatchObject({ topic: "work", topicSource: "grok" });
  });
});
