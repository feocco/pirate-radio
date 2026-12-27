import { readFile } from "node:fs/promises";
import { readLibraryManifest, updateLibraryTopic, type LibraryItem } from "./library.js";
import { classifyArticleTopic, isArticleTopic, type ArticleTopic, type ClassifyTopicInput } from "./topic.js";

export interface TopicBackfillFailure {
  slug: string;
  reason: string;
}

export interface TopicBackfillReport {
  libraryCount: number;
  labeledCount: number;
  processed: number;
  skipped: number;
  failed: TopicBackfillFailure[];
}

export interface BackfillTopicsInput {
  libraryDir: string;
  slug?: string;
  limit?: number;
  dryRun?: boolean;
  force?: boolean;
  classify?: (input: ClassifyTopicInput) => Promise<ArticleTopic>;
}

export async function backfillTopics(input: BackfillTopicsInput): Promise<TopicBackfillReport> {
  const manifest = await readLibraryManifest(input.libraryDir);
  const report: TopicBackfillReport = {
    libraryCount: manifest.items.length,
    labeledCount: manifest.items.filter((item) => isArticleTopic(item.topic)).length,
    processed: 0,
    skipped: 0,
    failed: [],
  };
  const selected = input.slug
    ? manifest.items.filter((item) => item.slug === input.slug)
    : manifest.items;

  if (input.slug && selected.length === 0) {
    report.failed.push({ slug: input.slug, reason: "library item not found" });
    return report;
  }

  const pending: LibraryItem[] = [];
  for (const item of selected) {
    if (!input.force && isArticleTopic(item.topic)) {
      report.skipped += 1;
      continue;
    }
    if (!input.force && item.topicSource === "human") {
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

  const classify = input.classify ?? classifyArticleTopic;
  for (const item of work) {
    try {
      const text = await readStoryText(item);
      const topic = await classify({
        title: item.title,
        tagline: item.tagline,
        sourceName: item.sourceName,
        text,
      });
      const updated = await updateLibraryTopic(input.libraryDir, item.slug, {
        topic,
        topicSource: "grok",
      });
      if (!updated) {
        report.failed.push({ slug: item.slug, reason: "library item disappeared" });
        continue;
      }
      report.processed += 1;
    } catch (error) {
      report.failed.push({
        slug: item.slug,
        reason: error instanceof Error ? error.message : "topic backfill failed",
      });
    }
  }

  const next = await readLibraryManifest(input.libraryDir);
  report.libraryCount = next.items.length;
  report.labeledCount = next.items.filter((item) => isArticleTopic(item.topic)).length;
  return report;
}

async function readStoryText(item: LibraryItem): Promise<string> {
  try {
    return await readFile(item.textPath, "utf8");
  } catch {
    return "";
  }
}
