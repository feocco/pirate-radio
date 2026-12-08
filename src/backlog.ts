import { filterVoiceExcludedArticles } from "./articleFilters.js";
import {
  classifyUnsupportedHttpsArticleUrl,
  cursorApiKeyFromEnv,
  MISSING_CURSOR_API_KEY_MESSAGE,
  normalizeExtractAnchors,
} from "./cloudExtract.js";
import { slugFromUrl } from "./slug.js";
import type { ArticleSourceType, PirateArticle } from "./feed.js";
import type { LibraryManifest } from "./library.js";
import type { PirateRadioState } from "./state.js";
import { isXHostname, parseXPostUrl } from "./xArticle.js";

export interface BacklogItem {
  slug: string;
  title: string;
  author: string;
  publishedAt: string;
  description: string;
  url: string;
  sourceType?: ArticleSourceType;
  sourceName?: string;
  canonicalUrl?: string;
  converted: boolean;
  processing: boolean;
}

export type ProcessingSlugs = Pick<ReadonlySet<string>, "has">;

export interface BuildBacklogItemsInput {
  articles: PirateArticle[];
  manifest: LibraryManifest;
  processingSlugs: ProcessingSlugs;
}

export interface QueueBacklogConversionInput {
  slug: string;
  articles: PirateArticle[];
  manifest: LibraryManifest;
  state: PirateRadioState;
  statePath: string;
  processingSlugs: ProcessingSlugs;
  writeState: (statePath: string, state: PirateRadioState) => Promise<void>;
  startConversion: (slug: string) => Promise<void>;
}

export type QueueBacklogConversionResult =
  | { ok: true; status: "converted" | "processing" | "queued" }
  | { ok: false; status: "missing" };

export interface QueueBacklogUrlConversionInput {
  url: string;
  firstSentence?: string;
  lastSentence?: string;
  cursorApiKey?: string;
  manifest: LibraryManifest;
  state: PirateRadioState;
  statePath: string;
  processingSlugs: ProcessingSlugs;
  writeState: (statePath: string, state: PirateRadioState) => Promise<void>;
  startConversion: (slug: string) => Promise<void>;
}

export type QueueBacklogUrlConversionResult =
  | { ok: true; status: "converted" | "processing" | "queued"; slug: string }
  | { ok: false; status: "invalid_url"; error: string };

export type ArticleUrlValidation =
  | { ok: true; url: string; slug: string; sourceType: ArticleSourceType; sourceName: string }
  | { ok: false; error: string };

export interface ArticleUrlValidationOptions {
  resolveUrl?: (url: string) => Promise<string>;
}

export function buildBacklogItems(input: BuildBacklogItemsInput): BacklogItem[] {
  return filterVoiceExcludedArticles(input.articles).map((article) => {
    const slug = article.slug ?? slugFromUrl(article.url);
    return {
      slug,
      title: article.title,
      author: article.author,
      publishedAt: article.publishedAt,
      description: article.description,
      url: article.url,
      sourceType: article.sourceType,
      sourceName: article.sourceName,
      canonicalUrl: article.canonicalUrl,
      converted: isConverted(article, input.manifest),
      processing: input.processingSlugs.has(slug),
    };
  });
}

export function findBacklogArticle(
  articles: PirateArticle[],
  slug: string,
): PirateArticle | undefined {
  return filterVoiceExcludedArticles(articles).find(
    (article) => (article.slug ?? slugFromUrl(article.url)) === slug,
  );
}

export async function queueBacklogConversion(
  input: QueueBacklogConversionInput,
): Promise<QueueBacklogConversionResult> {
  const article = findBacklogArticle(input.articles, input.slug);
  if (!article) {
    return { ok: false, status: "missing" };
  }
  if (isConverted(article, input.manifest)) {
    return { ok: true, status: "converted" };
  }
  if (input.processingSlugs.has(input.slug)) {
    void input.startConversion(input.slug);
    return { ok: true, status: "processing" };
  }

  const slug = article.slug ?? slugFromUrl(article.url);
  delete input.state.approved[article.id];
  input.state.pending[slug] = article;
  input.state.seen[article.id] = article;
  await input.writeState(input.statePath, input.state);
  void input.startConversion(slug);
  return { ok: true, status: "queued" };
}

export async function queueBacklogUrlConversion(
  input: QueueBacklogUrlConversionInput,
): Promise<QueueBacklogUrlConversionResult> {
  const validation = await validateArticleUrl(input.url);
  if (!validation.ok) {
    return { ok: false, status: "invalid_url", error: validation.error };
  }
  if (
    validation.sourceType === "cloud-extract" &&
    !(input.cursorApiKey ?? cursorApiKeyFromEnv())
  ) {
    return { ok: false, status: "invalid_url", error: MISSING_CURSOR_API_KEY_MESSAGE };
  }
  const extractAnchors = normalizeExtractAnchors(input);

  const article: PirateArticle = {
    id: validation.url,
    title: validation.sourceType === "x" ? "X Article" : titleFromSlug(validation.slug),
    url: validation.url,
    author: "",
    publishedAt: "",
    description: `Queued from pasted ${validation.sourceName} URL.`,
    slug: validation.slug,
    sourceType: validation.sourceType,
    sourceName: validation.sourceName,
    canonicalUrl: validation.url,
    ...(extractAnchors ? { extractAnchors } : {}),
  };
  if (isConverted(article, input.manifest)) {
    return { ok: true, status: "converted", slug: validation.slug };
  }
  if (input.processingSlugs.has(validation.slug)) {
    void input.startConversion(validation.slug);
    return { ok: true, status: "processing", slug: validation.slug };
  }

  delete input.state.approved[article.id];
  input.state.pending[validation.slug] = article;
  input.state.seen[article.id] = article;
  await input.writeState(input.statePath, input.state);
  void input.startConversion(validation.slug);
  return { ok: true, status: "queued", slug: validation.slug };
}

export async function validateArticleUrl(
  value: string,
  options: ArticleUrlValidationOptions = {},
): Promise<ArticleUrlValidation> {
  const parsed = parseWebUrl(value);
  if (!parsed) return { ok: false, error: "Enter a valid URL." };

  let url = parsed;
  if (url.hostname === "open.substack.com") {
    const resolved = await resolveOpenSubstackUrl(url.toString(), options.resolveUrl);
    if (resolved) url = resolved;
  }

  if (isXHostname(url.hostname)) {
    const xPost = parseXPostUrl(url);
    if (xPost) {
      return {
        ok: true,
        url: xPost.canonicalUrl,
        slug: xPost.postId,
        sourceType: "x",
        sourceName: "X",
      };
    }
  }

  const source = sourceForUrl(url);
  if (source && isStoryPath(url)) {
    const canonicalUrl = canonicalArticleUrl(url, source.sourceType);
    return { ok: true, url: canonicalUrl, slug: slugFromUrl(canonicalUrl), ...source };
  }

  return classifyUnsupportedHttpsArticleUrl(url.toString());
}

export function isPirateWiresStoryUrl(url: URL): boolean {
  return isPirateWiresHostname(url.hostname) && isStoryPath(url);
}

export function isPublicSubstackStoryUrl(url: URL): boolean {
  return isPublicSubstackHostname(url.hostname) && isStoryPath(url);
}

export function validatePirateWiresArticleUrl(value: string): ArticleUrlValidation {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return { ok: false, error: "Enter a valid URL." };
  }
  if (url.hostname !== "piratewires.com" && url.hostname !== "www.piratewires.com") {
    return { ok: false, error: "Enter a Pirate Wires URL from piratewires.com." };
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "p" || !parts[1]) {
    return {
      ok: false,
      error: "Enter an article URL with a /p/story-slug path.",
    };
  }
  url.hash = "";
  url.search = "";
  return {
    ok: true,
    url: url.toString(),
    slug: slugFromUrl(url.toString()),
    sourceType: "pirate-wires",
    sourceName: "Pirate Wires",
  };
}

function isConverted(article: PirateArticle, manifest: LibraryManifest): boolean {
  const slug = article.slug ?? slugFromUrl(article.url);
  return manifest.items.some(
    (item) =>
      item.slug === slug ||
      item.sourceUrl === article.url ||
      Boolean(item.canonicalUrl && article.canonicalUrl && item.canonicalUrl === article.canonicalUrl),
  );
}

function titleFromSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ") || "Article";
}

const SUBSTACK_REDIRECT_TIMEOUT_MS = 10_000;

function parseWebUrl(value: string): URL | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const url = tryUrl(trimmed) ?? tryUrl(`https://${trimmed}`);
  if (!url) return undefined;
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  return url;
}

function tryUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function isStoryPath(url: URL): boolean {
  const parts = url.pathname.split("/").filter(Boolean);
  return parts[0] === "p" && Boolean(parts[1]);
}

async function resolveOpenSubstackUrl(
  url: string,
  resolver?: (url: string) => Promise<string>,
): Promise<URL | undefined> {
  try {
    const resolved = resolver
      ? await resolver(url)
      : (await fetch(url, {
          redirect: "follow",
          signal: AbortSignal.timeout(SUBSTACK_REDIRECT_TIMEOUT_MS),
        })).url;
    const parsed = new URL(resolved);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

const ARTICLE_HOSTNAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function isFirstPartyArticleHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, "");
  const bare = normalized.startsWith("www.") ? normalized.slice(4) : normalized;
  return knownArticleHost(normalized) || knownArticleHost(bare) || knownArticleHost(`www.${bare}`);
}

function knownArticleHost(host: string): boolean {
  if (isXHostname(host)) return true;
  if (!host || !ARTICLE_HOSTNAME.test(host)) return false;
  try {
    return sourceForUrl(new URL(`https://${host}/`)) !== undefined;
  } catch {
    return false;
  }
}

function isPirateWiresHostname(hostname: string): boolean {
  return hostname === "piratewires.com"
    || hostname === "www.piratewires.com"
    || hostname === "piratewires.substack.com";
}

function isPublicSubstackHostname(hostname: string): boolean {
  if (isPirateWiresHostname(hostname)) return false;
  if (hostname === "www.hyperdimensional.co" || hostname === "hyperdimensional.co") return true;
  return hostname.endsWith(".substack.com");
}

function sourceForUrl(
  url: URL,
): { sourceType: ArticleSourceType; sourceName: string } | undefined {
  if (isPirateWiresHostname(url.hostname)) {
    return { sourceType: "pirate-wires", sourceName: "Pirate Wires" };
  }
  if (url.hostname === "www.hyperdimensional.co" || url.hostname === "hyperdimensional.co") {
    return { sourceType: "substack", sourceName: "Hyperdimensional" };
  }
  if (isPublicSubstackHostname(url.hostname)) {
    return { sourceType: "substack", sourceName: titleFromSlug(url.hostname.split(".")[0] ?? "Substack") };
  }
  return undefined;
}

function canonicalArticleUrl(url: URL, sourceType: ArticleSourceType): string {
  const next = new URL(url.toString());
  next.hash = "";
  next.search = "";
  if (sourceType === "pirate-wires" && next.hostname === "piratewires.substack.com") {
    next.hostname = "www.piratewires.com";
  }
  if (next.hostname === "hyperdimensional.co") {
    next.hostname = "www.hyperdimensional.co";
  }
  return next.toString();
}
