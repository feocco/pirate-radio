import { stat } from "node:fs/promises";
import {
  alignmentFilePath,
  readAlignmentWords,
  writeAlignment,
  type AlignmentResult,
} from "./alignment.js";
import {
  readLibraryManifest,
  updateLibraryAlignment,
  type LibraryItem,
} from "./library.js";

export interface AlignmentBackfillFailure {
  slug: string;
  reason: string;
}

export interface AlignmentBackfillReport {
  processed: number;
  skipped: number;
  failed: AlignmentBackfillFailure[];
}

export interface BackfillAlignmentInput {
  libraryDir: string;
  slug?: string;
  limit?: number;
  concurrency?: number;
  dryRun?: boolean;
  force?: boolean;
  transcribe?: (audioPath: string) => Promise<AlignmentResult>;
}

export async function backfillAlignment(input: BackfillAlignmentInput): Promise<AlignmentBackfillReport> {
  const manifest = await readLibraryManifest(input.libraryDir);
  const report: AlignmentBackfillReport = { processed: 0, skipped: 0, failed: [] };
  const selected = input.slug
    ? manifest.items.filter((item) => item.slug === input.slug)
    : manifest.items;

  if (input.slug && selected.length === 0) {
    report.failed.push({ slug: input.slug, reason: "library item not found" });
    return report;
  }

  const pending: LibraryItem[] = [];
  for (const item of selected) {
    if (!item.audioPath) {
      report.failed.push({ slug: item.slug, reason: "missing audioPath" });
      continue;
    }
    try {
      const audio = await stat(item.audioPath);
      if (audio.size <= 0) {
        report.failed.push({ slug: item.slug, reason: "audio file is empty" });
        continue;
      }
    } catch {
      report.failed.push({ slug: item.slug, reason: "audio file is missing" });
      continue;
    }

    const ready = await hasValidAlignment(input.libraryDir, item);
    if (!input.force && ready && item.hasAlignment) {
      report.skipped += 1;
      continue;
    }
    pending.push(item);
  }

  const limit = input.limit != null && Number.isFinite(input.limit) ? Math.max(0, Math.floor(input.limit)) : pending.length;
  const work = pending.slice(0, limit);
  report.skipped += pending.length - work.length;

  if (input.dryRun) {
    report.processed = work.length;
    return report;
  }

  const concurrency = Math.max(1, Math.floor(input.concurrency ?? 1));
  await mapPool(work, concurrency, async (item) => {
    try {
      if (!input.force) {
        const existingPath = item.alignmentPath ?? alignmentFilePath(input.libraryDir, item.slug);
        const existingWords = await readAlignmentWords(existingPath);
        if (existingWords) {
          await updateLibraryAlignment(input.libraryDir, item.slug, {
            alignmentPath: existingPath,
            alignmentUrl: `/alignment/${item.slug}.json`,
          });
          report.processed += 1;
          return;
        }
      }

      const artifact = await writeAlignment({
        libraryDir: input.libraryDir,
        slug: item.slug,
        audioPath: item.audioPath,
        transcribe: input.transcribe,
      });
      await updateLibraryAlignment(input.libraryDir, item.slug, artifact);
      report.processed += 1;
    } catch (error) {
      report.failed.push({
        slug: item.slug,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  });

  return report;
}

async function hasValidAlignment(libraryDir: string, item: LibraryItem): Promise<boolean> {
  const path = item.alignmentPath ?? alignmentFilePath(libraryDir, item.slug);
  return Boolean(await readAlignmentWords(path));
}

async function mapPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item) await worker(item);
    }
  });
  await Promise.all(runners);
}
