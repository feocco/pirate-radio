import { creditExhausted } from "./credits.js";
import { selectThumbnailCandidates } from "./thumbnails.js";
import type { Story, StoryContentBlock } from "./types.js";

const X_API_BASE_URL = "https://api.x.com";
const X_API_FETCH_TIMEOUT_MS = 15_000;
const X_CREDIT_PHRASE = /spend[\s-]?cap|\bcredits?\b/i;
const X_HOSTNAMES = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
]);

interface XUrlEntity {
  url?: string;
  expanded_url?: string;
  unwound_url?: string;
}

interface XArticlePayload {
  data?: {
    author_id?: string;
    text?: string;
    entities?: { urls?: XUrlEntity[] };
    note_tweet?: {
      text?: string;
      entities?: { urls?: XUrlEntity[] };
    };
    article?: {
      cover_media?: string;
      plain_text?: string;
      preview_text?: string;
      title?: string;
    };
  };
  includes?: {
    media?: Array<{
      media_key?: string;
      preview_image_url?: string;
      url?: string;
    }>;
    users?: Array<{
      id?: string;
      name?: string;
      username?: string;
    }>;
  };
}

export interface XPostUrl {
  canonicalUrl: string;
  postId: string;
}

export interface ExtractXArticleOptions {
  bearerToken?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export function isXHostname(hostname: string): boolean {
  return X_HOSTNAMES.has(hostname.toLowerCase());
}

export function parseXPostUrl(url: URL): XPostUrl | undefined {
  if (!isXHostname(url.hostname)) {
    return undefined;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length < 3 || parts[1] !== "status" || !/^\d{1,19}$/.test(parts[2] ?? "")) {
    return undefined;
  }
  const canonical = new URL(`https://x.com/${parts[0]}/status/${parts[2]}`);
  return { canonicalUrl: canonical.toString(), postId: parts[2] };
}

export async function extractXArticleFromUrl(
  sourceUrl: string,
  options: ExtractXArticleOptions = {},
): Promise<Story> {
  const parsedUrl = parseXPostUrl(new URL(sourceUrl));
  if (!parsedUrl) {
    throw new Error("Enter an X post URL with a /username/status/id path.");
  }
  const bearerToken = options.bearerToken ?? process.env.X_API_BEARER_TOKEN;
  if (!bearerToken) {
    throw new Error("X_API_BEARER_TOKEN is required to convert X Articles.");
  }

  const endpoint = new URL(`/2/tweets/${parsedUrl.postId}`, X_API_BASE_URL);
  endpoint.searchParams.set("tweet.fields", "article,author_id,note_tweet,text,entities");
  endpoint.searchParams.set("expansions", "article.cover_media,author_id");
  endpoint.searchParams.set("media.fields", "url,preview_image_url");
  endpoint.searchParams.set("user.fields", "name,username");
  const response = await (options.fetchImpl ?? fetch)(endpoint, {
    headers: {
      accept: "application/json",
      authorization: `Bearer ${bearerToken}`,
      "user-agent": "pirate-radio/0.1",
    },
    signal: AbortSignal.timeout(X_API_FETCH_TIMEOUT_MS),
  });
  if (response.status === 401) {
    throw new Error("X API authentication failed. Check X_API_BEARER_TOKEN.");
  }
  if (response.status === 402 || response.status === 403) {
    const body = await response.text();
    if (response.status === 402 || X_CREDIT_PHRASE.test(body)) {
      throw await creditExhausted({ provider: "x", status: response.status, body });
    }
    throw new Error("X API authentication failed. Check X_API_BEARER_TOKEN.");
  }
  if (response.status === 429) {
    throw new Error("X API rate limit exceeded. Try the conversion again later.");
  }
  if (!response.ok) {
    throw new Error(`Could not load X Article: ${response.status} ${response.statusText}`);
  }

  const payload = await response.json() as XArticlePayload;
  const article = payload.data?.article;
  if (!article) {
    return storyFromXPost(payload, parsedUrl, options);
  }
  const title = article.title?.trim();
  const text = normalizeArticleText(article.plain_text ?? "");
  if (!title) {
    throw new Error("X returned an Article without a title.");
  }
  if (!text) {
    throw new Error("X returned an Article without readable text.");
  }

  const contentBlocks: StoryContentBlock[] = text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => ({ type: "paragraph", text: paragraph }));
  const cover = payload.includes?.media?.find(
    (media) => media.media_key === article.cover_media,
  );
  const thumbnailCandidates = selectThumbnailCandidates(
    "",
    parsedUrl.canonicalUrl,
    cover?.url ?? cover?.preview_image_url,
  );
  const authorAccount = payload.includes?.users?.find(
    (user) => user.id === payload.data?.author_id,
  );
  const author = authorAccount?.name?.trim() || (
    authorAccount?.username?.trim() ? `@${authorAccount.username.trim()}` : undefined
  );

  return {
    sourceUrl: parsedUrl.canonicalUrl,
    title,
    author,
    tagline: article.preview_text?.trim() || undefined,
    heroImageOriginalUrl: thumbnailCandidates[0]?.url,
    thumbnailCandidates: thumbnailCandidates.length > 0 ? thumbnailCandidates : undefined,
    contentBlocks,
    text,
    wordCount: text.split(/\s+/).length,
    characterCount: text.length,
    extractedAt: (options.now?.() ?? new Date()).toISOString(),
  };
}

function normalizeArticleText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export class IncompleteXImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IncompleteXImportError";
  }
}

export interface XLinkedArticle {
  postUrl: string;
  linkedUrl: string;
  postText: string;
  postWordCount: number;
}

const TEASER_MAX_WORDS = 120;
const MIN_LINKED_ARTICLE_WORDS = 150;

function storyFromXPost(
  payload: XArticlePayload,
  parsedUrl: XPostUrl,
  options: ExtractXArticleOptions,
): Story {
  const post = xPostText(payload);
  if (!post.text) {
    throw new Error("The X post does not contain an Article.");
  }
  const linkedUrl = linkedArticleUrl(post);
  if (linkedUrl && isTeaserForLink(post.text)) {
    throw new XPostLinksArticleError({
      postUrl: parsedUrl.canonicalUrl,
      linkedUrl,
      postText: post.text,
      postWordCount: countWords(stripUrls(post.text)),
    });
  }
  const text = normalizeArticleText(expandUrls(post.text, post.urls));
  const authorAccount = payload.includes?.users?.find(
    (user) => user.id === payload.data?.author_id,
  );
  const author = authorAccount?.name?.trim() || (
    authorAccount?.username?.trim() ? `@${authorAccount.username.trim()}` : undefined
  );
  const firstLine = text.split(/\n/).map((line) => line.trim()).find(Boolean) ?? text;
  return {
    sourceUrl: parsedUrl.canonicalUrl,
    title: firstLine.length > 120 ? `${firstLine.slice(0, 117).trimEnd()}...` : firstLine,
    author,
    contentBlocks: text
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean)
      .map((paragraph) => ({ type: "paragraph", text: paragraph })),
    text,
    wordCount: countWords(text),
    characterCount: text.length,
    extractedAt: (options.now?.() ?? new Date()).toISOString(),
  };
}

export class XPostLinksArticleError extends Error {
  readonly link: XLinkedArticle;
  constructor(link: XLinkedArticle) {
    super("The X post is a short teaser for a linked article.");
    this.name = "XPostLinksArticleError";
    this.link = link;
  }
}

function xPostText(payload: XArticlePayload): { text: string; urls: XUrlEntity[] } {
  const note = payload.data?.note_tweet;
  if (note?.text?.trim()) {
    return { text: note.text, urls: note.entities?.urls ?? payload.data?.entities?.urls ?? [] };
  }
  return { text: payload.data?.text ?? "", urls: payload.data?.entities?.urls ?? [] };
}

function linkedArticleUrl(post: { text: string; urls: XUrlEntity[] }): string | undefined {
  const candidates = post.urls
    .map((entity) => entity.unwound_url ?? entity.expanded_url)
    .filter((url): url is string => Boolean(url))
    .filter((url) => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
        const host = parsed.hostname.toLowerCase();
        if (host === "t.co" || host.endsWith(".t.co")) return false;
        if (isXHostname(host) || host === "pic.x.com") {
          return /^\/i\/article\/\d+/.test(parsed.pathname);
        }
        return true;
      } catch {
        return false;
      }
    });
  return candidates.at(-1);
}

function isTeaserForLink(text: string): boolean {
  const stripped = stripUrls(text).trim();
  return countWords(stripped) <= TEASER_MAX_WORDS || /[:…]$|\.\.\.$/.test(stripped);
}

function stripUrls(text: string): string {
  return text.replace(/https?:\/\/\S+/g, " ");
}

function expandUrls(text: string, urls: XUrlEntity[]): string {
  let expanded = text;
  for (const entity of urls) {
    const target = entity.unwound_url ?? entity.expanded_url;
    if (entity.url && target) expanded = expanded.split(entity.url).join(target);
  }
  return expanded;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export function assertLinkedArticleComplete(link: XLinkedArticle, story: Story): void {
  const words = countWords(story.text);
  if (words < MIN_LINKED_ARTICLE_WORDS || words <= link.postWordCount * 2) {
    throw new IncompleteXImportError(
      `X import stopped: ${link.postUrl} links to ${link.linkedUrl}, but the linked article extracted only ${words} words.`,
    );
  }
}

export async function assertXStoryComplete(
  sourceUrl: string,
  story: Story,
  options: ExtractXArticleOptions = {},
): Promise<void> {
  const parsedUrl = parseXPostUrl(new URL(sourceUrl));
  if (!parsedUrl) return;
  const bearerToken = options.bearerToken ?? process.env.X_API_BEARER_TOKEN;
  if (!bearerToken) return;
  const endpoint = new URL(`/2/tweets/${parsedUrl.postId}`, X_API_BASE_URL);
  endpoint.searchParams.set("tweet.fields", "article,note_tweet,text,entities");
  let payload: XArticlePayload;
  try {
    const response = await (options.fetchImpl ?? fetch)(endpoint, {
      headers: { accept: "application/json", authorization: `Bearer ${bearerToken}` },
      signal: AbortSignal.timeout(X_API_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return;
    payload = await response.json() as XArticlePayload;
  } catch {
    return;
  }
  const words = countWords(story.text);
  const articleText = payload.data?.article?.plain_text?.trim();
  if (articleText) {
    const articleWords = countWords(articleText);
    if (words < articleWords * 0.6) {
      throw new IncompleteXImportError(
        `X import stopped: extracted ${words} words, but the X Article has ${articleWords} words.`,
      );
    }
    return;
  }
  const post = xPostText(payload);
  const linkedUrl = linkedArticleUrl(post);
  if (linkedUrl && isTeaserForLink(post.text) && (words < MIN_LINKED_ARTICLE_WORDS || words <= countWords(stripUrls(post.text)) * 2)) {
    throw new IncompleteXImportError(
      `X import stopped: extracted ${words} words from ${parsedUrl.canonicalUrl}, which is a short post linking to ${linkedUrl}.`,
    );
  }
  const noteWords = countWords(stripUrls(post.text));
  if (payload.data?.note_tweet?.text && words < noteWords * 0.8) {
    throw new IncompleteXImportError(
      `X import stopped: extracted ${words} words, but the full X post has ${noteWords} words.`,
    );
  }
}
