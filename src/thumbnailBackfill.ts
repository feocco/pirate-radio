import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { updateLibraryThumbnail, type LibraryItem } from "./library.js";
import {
  ensureArticleThumbnail,
  isPageThumbnailOrigin,
  mergeThumbnailCandidates,
  selectThumbnailCandidates,
  type GeneratedThumbnail,
} from "./thumbnails.js";
import type { ThumbnailCandidate } from "./types.js";

export interface ThumbnailBackfillReport {
  skipped: number;
  found: number;
  generated: number;
  failed: number;
  deferred: number;
}

export async function backfillThumbnails(input: {
  libraryDir: string;
  dryRun?: boolean;
  canGenerate?: boolean;
  generate?: (prompt: string) => Promise<GeneratedThumbnail>;
  ratePerHour?: number;
  fetchPage?: typeof fetch;
  fetchImage?: typeof fetch;
  now?: () => number;
  readManifest?: (libraryDir: string) => Promise<{ items: LibraryItem[] }>;
}): Promise<ThumbnailBackfillReport> {
  const { readLibraryManifest } = await import("./library.js");
  const manifest = await (input.readManifest ?? readLibraryManifest)(input.libraryDir);
  const report: ThumbnailBackfillReport = { skipped: 0, found: 0, generated: 0, failed: 0, deferred: 0 };
  for (const item of manifest.items) {
    const presence = await thumbnailPresence(item);
    if (presence === "ready" || (presence === "placeholder" && !input.canGenerate)) {
      report.skipped += 1;
      continue;
    }
    const story = await readStory(item.jsonPath);
    const pageUrl = httpUrl(item.sourceUrl) ?? httpUrl(story?.sourceUrl) ?? item.sourceUrl;
    const fetched = await fetchCandidates(item.sourceUrl, input.fetchPage ?? fetch);
    const candidates = mergeThumbnailCandidates(pageUrl, [
      storyCandidates(story, pageUrl),
      fetched,
      typeof story?.heroImageOriginalUrl === "string" ? story.heroImageOriginalUrl : undefined,
    ]);
    const outcome = await ensureArticleThumbnail({
      pageUrl,
      title: story?.title || item.title,
      summary: story?.tagline || item.tagline,
      sourceName: item.sourceName,
      libraryDir: input.libraryDir,
      slug: item.slug,
      candidates,
      fetchImage: input.fetchImage,
      generate: input.dryRun ? undefined : input.generate,
      canGenerate: input.canGenerate,
      ratePerHour: input.ratePerHour,
      dryRun: input.dryRun,
      now: input.now,
    });
    report[outcome.action] += 1;
    if (!input.dryRun && outcome.thumbnail) {
      const thumbnail = outcome.thumbnail;
      await updateLibraryThumbnail(input.libraryDir, item.slug, {
        imagePath: thumbnail.imagePath,
        imageUrl: thumbnail.imageUrl,
        imageOrigin: thumbnail.origin,
        imageGenerated: thumbnail.generated,
      });
      await writeStoryThumbnail(item.jsonPath, thumbnail);
    }
  }
  return report;
}

async function thumbnailPresence(item: LibraryItem): Promise<"ready" | "placeholder" | "missing"> {
  if (!item.imageUrl?.startsWith("/images/") || !item.imagePath) return "missing";
  try {
    const info = await stat(item.imagePath);
    if (info.size <= 0) return "missing";
  } catch {
    return "missing";
  }
  return item.imageOrigin === "placeholder" ? "placeholder" : "ready";
}

async function fetchCandidates(sourceUrl: string, fetchPage: typeof fetch): Promise<ThumbnailCandidate[]> {
  const pageUrl = httpUrl(sourceUrl);
  if (!pageUrl) return [];
  try {
    const response = await fetchPage(pageUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
      headers: { accept: "text/html", "user-agent": "pirate-radio/0.1" },
    });
    if (!response.ok) return [];
    const html = await response.text();
    if (html.length > 2_000_000) return [];
    return selectThumbnailCandidates(html, pageUrl);
  } catch {
    return [];
  }
}

function storyCandidates(
  story: { thumbnailCandidates?: ThumbnailCandidate[]; heroImageOriginalUrl?: string; sourceUrl?: string } | undefined,
  pageUrl: string,
): ThumbnailCandidate[] {
  if (!story) return [];
  const list: ThumbnailCandidate[] = [];
  for (const candidate of story.thumbnailCandidates ?? []) {
    if (!candidate || typeof candidate.url !== "string") continue;
    const normalized = selectThumbnailCandidates("", pageUrl, candidate.url)[0];
    if (!normalized) continue;
    list.push({ url: normalized.url, origin: isPageThumbnailOrigin(candidate.origin) ? candidate.origin : normalized.origin });
  }
  return list;
}

async function readStory(path: string | undefined): Promise<{
  sourceUrl?: string;
  title?: string;
  tagline?: string;
  heroImageOriginalUrl?: string;
  thumbnailCandidates?: ThumbnailCandidate[];
} | undefined> {
  if (!path) return undefined;
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    return parsed as {
      sourceUrl?: string;
      title?: string;
      tagline?: string;
      heroImageOriginalUrl?: string;
      thumbnailCandidates?: ThumbnailCandidate[];
    };
  } catch {
    return undefined;
  }
}

async function writeStoryThumbnail(path: string | undefined, thumbnail: {
  imagePath: string;
  imageUrl: string;
  origin: string;
  generated: boolean;
  originalUrl?: string;
}): Promise<void> {
  if (!path) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const story = parsed as Record<string, unknown>;
  story.heroImagePath = thumbnail.imagePath;
  story.heroImageUrl = thumbnail.imageUrl;
  story.imageOrigin = thumbnail.origin;
  if (thumbnail.originalUrl) story.heroImageOriginalUrl = thumbnail.originalUrl;
  if (thumbnail.generated) story.imageGenerated = true;
  else delete story.imageGenerated;
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(story, null, 2)}\n`);
  await rename(temporary, path);
}

function httpUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}
