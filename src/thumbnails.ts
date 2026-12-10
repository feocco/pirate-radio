import { stat } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { writeBytesAtomic } from "./atomicWrite.js";
import sharp from "sharp";
import { CARD_ENCODE_LIMIT, LIBRARY_CARD_MAX_EDGE, LIBRARY_CARD_WEBP_QUALITY, libraryCardStem } from "./cardImage.js";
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
  cardWidth: number;
  cardHeight: number;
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
    const card = await toStoredImage(picked.bytes, false);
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
    const card = await toStoredImage(image.bytes, true);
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

async function toStoredImage(bytes: Buffer, watermark: boolean): Promise<{ bytes: Buffer; width: number; height: number }> {
  return transcodeWebp(bytes, { maxEdge: MAX_EDGE, quality: 82, watermark });
}

async function transcodeWebp(
  source: Buffer | string,
  options: { maxEdge: number; quality: number; watermark: boolean },
): Promise<{ bytes: Buffer; width: number; height: number }> {
  const meta = await sharp(source, { animated: false, failOn: "none" }).rotate().metadata();
  const sourceWidth = meta.width ?? options.maxEdge;
  const sourceHeight = meta.height ?? options.maxEdge;
  const scale = Math.min(1, options.maxEdge / sourceWidth, options.maxEdge / sourceHeight);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  let pipeline = sharp(source, { animated: false, failOn: "none" })
    .rotate()
    .resize({ width, height, fit: "fill" });
  if (options.watermark) pipeline = pipeline.composite([{ input: Buffer.from(cornerMark(width, height)) }]);
  const card = await pipeline.webp({ quality: options.quality }).toBuffer();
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
): Promise<{ imagePath: string; imageUrl: string; cardWidth: number; cardHeight: number }> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error("Refusing to store a thumbnail for an unsafe slug.");
  }
  const imagePath = join(libraryDir, "images", `${slug}.webp`);
  await writeBytesAtomic(imagePath, bytes);
  const card = await writeEncodedCard(join(libraryDir, "images", `${slug}.card.webp`), bytes);
  return { imagePath, imageUrl: `/images/${slug}.webp`, cardWidth: card.width, cardHeight: card.height };
}

export interface LibraryCardFile {
  filePath: string;
  width: number;
  height: number;
}

const SOURCE_EXTENSIONS = [".webp", ".jpg", ".jpeg", ".png", ".gif"] as const;
const cardWrites = new Map<string, Promise<LibraryCardFile | undefined>>();
let cardSlots = 0;
const cardWaiters: Array<() => void> = [];

export async function ensureLibraryCard(libraryDir: string, cardFilename: string): Promise<LibraryCardFile | undefined> {
  const stem = libraryCardStem(cardFilename);
  if (!stem) return undefined;
  const imagesDir = resolve(join(libraryDir, "images"));
  const cardPath = join(imagesDir, `${stem}.card.webp`);
  const current = cardWrites.get(cardPath);
  if (current) return current;
  const pending = writeCardOnce(imagesDir, cardPath, stem);
  cardWrites.set(cardPath, pending);
  try {
    return await pending;
  } finally {
    if (cardWrites.get(cardPath) === pending) cardWrites.delete(cardPath);
  }
}

async function writeCardOnce(imagesDir: string, cardPath: string, stem: string): Promise<LibraryCardFile | undefined> {
  await takeCardSlot();
  try {
    const source = await findCardSource(imagesDir, stem);
    if (!source) return undefined;
    const fresh = await existingCard(cardPath, source.mtimeMs);
    if (fresh) return fresh;
    try {
      const encoded = await writeEncodedCard(cardPath, source.path);
      return { filePath: cardPath, width: encoded.width, height: encoded.height };
    } catch {
      return undefined;
    }
  } finally {
    releaseCardSlot();
  }
}

async function findCardSource(
  imagesDir: string,
  stem: string,
): Promise<{ path: string; mtimeMs: number } | undefined> {
  for (const extension of SOURCE_EXTENSIONS) {
    const candidate = join(imagesDir, `${stem}${extension}`);
    try {
      const info = await stat(candidate);
      if (info.isFile() && info.size > 0) return { path: candidate, mtimeMs: info.mtimeMs };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return undefined;
}

async function writeEncodedCard(
  cardPath: string,
  source: Buffer | string,
): Promise<{ width: number; height: number }> {
  const encoded = await transcodeWebp(source, {
    maxEdge: LIBRARY_CARD_MAX_EDGE,
    quality: LIBRARY_CARD_WEBP_QUALITY,
    watermark: false,
  });
  await writeBytesAtomic(cardPath, encoded.bytes);
  return { width: encoded.width, height: encoded.height };
}

async function existingCard(cardPath: string, sourceMtimeMs: number): Promise<LibraryCardFile | undefined> {
  let info;
  try {
    info = await stat(cardPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  if (!info.isFile() || info.size <= 0 || info.mtimeMs < sourceMtimeMs) return undefined;
  try {
    const meta = await sharp(cardPath, { animated: false, failOn: "none" }).metadata();
    if (!meta.width || !meta.height) return undefined;
    return { filePath: cardPath, width: meta.width, height: meta.height };
  } catch {
    return undefined;
  }
}

function takeCardSlot(): Promise<void> {
  if (cardSlots < CARD_ENCODE_LIMIT) {
    cardSlots += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    cardWaiters.push(() => {
      cardSlots += 1;
      resolve();
    });
  });
}

function releaseCardSlot(): void {
  cardSlots -= 1;
  cardWaiters.shift()?.();
}

export async function writeLibraryCardBeside(sourcePath: string): Promise<{ width: number; height: number } | undefined> {
  const stem = libraryCardStem(`${basename(sourcePath, extname(sourcePath))}.card.webp`);
  if (!stem || basename(sourcePath).endsWith(".card.webp")) return undefined;
  try {
    return await writeEncodedCard(join(dirname(sourcePath), `${stem}.card.webp`), sourcePath);
  } catch {
    return undefined;
  }
}

