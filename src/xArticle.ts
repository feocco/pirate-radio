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

interface XArticlePayload {
  data?: {
    author_id?: string;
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

export interface XArticleUrl {
  canonicalUrl: string;
  articleId: string;
}

export const X_ARTICLE_LINK_NEEDS_POST =
  "Paste the post URL (x.com/username/status/id). The X API loads an Article from the post id, not from /i/article/.";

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

export function parseXArticleUrl(url: URL): XArticleUrl | undefined {
  if (!isXHostname(url.hostname)) {
    return undefined;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length < 3 || parts[0] !== "i" || parts[1] !== "article" || !/^\d{1,19}$/.test(parts[2] ?? "")) {
    return undefined;
  }
  return {
    canonicalUrl: `https://x.com/i/article/${parts[2]}`,
    articleId: parts[2],
  };
}

export async function extractXArticleFromUrl(
  sourceUrl: string,
  options: ExtractXArticleOptions = {},
): Promise<Story> {
  const source = new URL(sourceUrl);
  if (parseXArticleUrl(source)) {
    throw new Error(X_ARTICLE_LINK_NEEDS_POST);
  }
  const parsedUrl = parseXPostUrl(source);
  if (!parsedUrl) {
    throw new Error("Enter an X post URL with a /username/status/id path.");
  }
  const bearerToken = options.bearerToken ?? process.env.X_API_BEARER_TOKEN;
  if (!bearerToken) {
    throw new Error("X_API_BEARER_TOKEN is required to convert X Articles.");
  }

  const endpoint = new URL(`/2/tweets/${parsedUrl.postId}`, X_API_BASE_URL);
  endpoint.searchParams.set("tweet.fields", "article,author_id");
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
    throw new Error("The X post does not contain an Article.");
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
