import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { isCreditExhaustedError } from "./credits.js";
import {
  MIN_SHORT_SIDE,
  mergeThumbnailCandidates,
  selectThumbnailCandidates,
} from "./thumbnailSelect.js";
import type { ThumbnailCandidate, ThumbnailOrigin } from "./types.js";

export { isPageThumbnailOrigin, mergeThumbnailCandidates, selectThumbnailCandidates } from "./thumbnailSelect.js";

export const MAX_EDGE = 1600;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

export interface StoredThumbnail {
  imagePath: string;
  imageUrl: string;
  origin: ThumbnailOrigin;
  generated: boolean;
  width: number;
  height: number;
  originalUrl?: string;
  estimatedCostUsd?: number;
}

export interface GeneratedThumbnail {
  bytes: Buffer;
  estimatedCostUsd: number;
}

export interface ThumbnailOutcome {
  action: "found" | "generated" | "failed";
  thumbnail?: StoredThumbnail;
}

export interface EnsureThumbnailInput {
  pageUrl: string;
  title: string;
  summary?: string;
  libraryDir: string;
  slug: string;
  candidates?: ThumbnailCandidate[];
  html?: string;
  fetchImage?: typeof fetch;
  generate?: (prompt: string) => Promise<GeneratedThumbnail>;
  canGenerate?: boolean;
  dryRun?: boolean;
}

export function thumbnailPrompt(title: string, summary?: string): string {
  const cleanTitle = title.replace(/\s+/g, " ").trim().slice(0, 180);
  const cleanSummary = summary?.replace(/\s+/g, " ").trim().slice(0, 400) ?? "";
  const summarySentence = cleanSummary ? ` Summary: ${cleanSummary}` : "";
  return `Editorial or abstract image illustrating an article. Title: ${cleanTitle}.${summarySentence} No text, letters, logos, or watermarks.`;
}

export async function ensureArticleThumbnail(input: EnsureThumbnailInput): Promise<ThumbnailOutcome> {
  const fetchImage = input.fetchImage ?? fetch;
  const candidates = input.html
    ? mergeThumbnailCandidates(input.pageUrl, [input.candidates, selectThumbnailCandidates(input.html, input.pageUrl)])
    : mergeThumbnailCandidates(input.pageUrl, [input.candidates]);
  const picked = await firstValidImage(candidates, fetchImage);
  if (picked) {
    if (input.dryRun) return { action: "found" };
    const card = await toCardImage(picked.bytes, false);
    const stored = await writeImageFile(input.libraryDir, input.slug, card.bytes);
    return {
      action: "found",
      thumbnail: {
        ...stored,
        origin: picked.candidate.origin,
        generated: false,
        width: card.width,
        height: card.height,
        originalUrl: picked.candidate.url,
      },
    };
  }

  const wantsGenerate = Boolean(input.generate) || input.canGenerate === true;
  if (!wantsGenerate) return { action: "failed" };
  if (input.dryRun || !input.generate) return { action: "generated" };
  try {
    const image = await input.generate(thumbnailPrompt(input.title, input.summary));
    const card = await toCardImage(image.bytes, true);
    const stored = await writeImageFile(input.libraryDir, input.slug, card.bytes);
    return {
      action: "generated",
      thumbnail: {
        ...stored,
        origin: "generated",
        generated: true,
        width: card.width,
        height: card.height,
        estimatedCostUsd: image.estimatedCostUsd,
      },
    };
  } catch (error) {
    if (isCreditExhaustedError(error)) throw error;
    const message = error instanceof Error ? error.message : "image generation failed";
    console.error(`[pirate-radio] thumbnail generation failed for ${input.slug}: ${message}`);
    return { action: "failed" };
  }
}

async function firstValidImage(
  candidates: readonly ThumbnailCandidate[],
  fetchImage: typeof fetch,
): Promise<{ candidate: ThumbnailCandidate; bytes: Buffer } | undefined> {
  for (const candidate of candidates) {
    try {
      const bytes = await downloadImage(candidate.url, fetchImage);
      if (!bytes) continue;
      const info = await inspectImage(bytes);
      if (!info || Math.min(info.width, info.height) < MIN_SHORT_SIDE) continue;
      return { candidate, bytes };
    } catch {
      continue;
    }
  }
  return undefined;
}

async function downloadImage(url: string, fetchImage: typeof fetch): Promise<Buffer | undefined> {
  const response = await fetchImage(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
    headers: {
      accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
      "user-agent": "pirate-radio/0.1",
    },
  });
  if (!response.ok || !allowedContentType(response.headers.get("content-type"))) return undefined;
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) return undefined;
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return undefined;
  return bytes;
}

function allowedContentType(value: string | null): boolean {
  if (!value) return true;
  const type = value.split(";")[0]?.trim().toLowerCase() ?? "";
  return type === "application/octet-stream" || type === "image/jpeg" || type === "image/jpg" || type === "image/png" || type === "image/webp" || type === "image/gif";
}

async function inspectImage(bytes: Buffer): Promise<{ width: number; height: number } | undefined> {
  try {
    const meta = await sharp(bytes, { animated: false, failOn: "none" }).metadata();
    if (!meta.width || !meta.height || !meta.format) return undefined;
    if (!["jpeg", "png", "webp", "gif"].includes(meta.format)) return undefined;
    return { width: meta.width, height: meta.height };
  } catch {
    return undefined;
  }
}

async function toCardImage(bytes: Buffer, watermark: boolean): Promise<{ bytes: Buffer; width: number; height: number }> {
  const source = sharp(bytes, { animated: false, failOn: "none" }).rotate();
  const meta = await source.metadata();
  const sourceWidth = meta.width ?? MAX_EDGE;
  const sourceHeight = meta.height ?? MAX_EDGE;
  const scale = Math.min(1, MAX_EDGE / sourceWidth, MAX_EDGE / sourceHeight);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  let pipeline = sharp(bytes, { animated: false, failOn: "none" })
    .rotate()
    .resize({ width, height, fit: "fill" });
  if (watermark) pipeline = pipeline.composite([{ input: Buffer.from(cornerMark(width, height)) }]);
  const card = await pipeline.webp({ quality: 82 }).toBuffer();
  const sized = await sharp(card).metadata();
  return { bytes: card, width: sized.width ?? width, height: sized.height ?? height };
}

function cornerMark(width: number, height: number): string {
  const mark = Math.max(12, Math.round(width * 0.025));
  const markHeight = Math.round(mark * 0.7);
  const x = width - mark - 4;
  const y = height - markHeight - 4;
  return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><g fill="#ffffff" fill-opacity="0.22" transform="translate(${x} ${y}) scale(${mark / 24})"><path d="M1 16 L8 1 L15 16 H12.2 L10.6 12 H5.4 L3.8 16 Z"/><rect x="18" y="1" width="4" height="15"/></g></svg>`;
}

async function writeImageFile(
  libraryDir: string,
  slug: string,
  bytes: Buffer,
): Promise<{ imagePath: string; imageUrl: string }> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error("Refusing to store a thumbnail for an unsafe slug.");
  }
  const imageDir = join(libraryDir, "images");
  await mkdir(imageDir, { recursive: true });
  const imagePath = join(imageDir, `${slug}.webp`);
  const temporary = `${imagePath}.${process.pid}.tmp`;
  await writeFile(temporary, bytes);
  await rename(temporary, imagePath);
  return { imagePath, imageUrl: `/images/${slug}.webp` };
}

