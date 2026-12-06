import type { ArticleSourceType } from "./feed.js";
import { isXHostname } from "./xArticle.js";

export function hostDisplayName(hostname: string): string {
  return hostname.replace(/^www\./i, "");
}

export function slugFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const lastPart = pathname.split("/").filter(Boolean).at(-1);
    if (lastPart) {
      return sanitizeSlug(lastPart);
    }
  } catch {
  }
  return sanitizeSlug(url);
}

export function sanitizeSlug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "story"
  );
}

export function hostScopedSlug(url: string): string {
  const parsed = new URL(url);
  const hostName = isXHostname(parsed.hostname) ? "x.com" : hostDisplayName(parsed.hostname);
  return sanitizeSlug(`${sanitizeSlug(hostName)}-${slugFromUrl(url)}`);
}

export function storySlug(story: { sourceUrl: string; title: string }): string {
  try {
    const pathname = new URL(story.sourceUrl).pathname;
    if (pathname.split("/").filter(Boolean).length > 0) return slugFromUrl(story.sourceUrl);
  } catch {
    return sanitizeSlug(story.title);
  }
  return sanitizeSlug(story.title);
}

export function librarySlugForStory(
  sourceType: ArticleSourceType | undefined,
  story: { sourceUrl: string; title: string },
  articleSlug?: string,
): string {
  switch (sourceType) {
    case "cloud-extract":
      return articleSlug ?? hostScopedSlug(story.sourceUrl);
    case "pirate-wires":
    case "substack":
    case "x":
    case undefined:
      return storySlug(story);
    default: {
      const unreachable: never = sourceType;
      return unreachable;
    }
  }
}

export function articleIdentitySlug(article: {
  url: string;
  slug?: string;
  sourceType?: ArticleSourceType;
}): string {
  if (article.slug) return article.slug;
  switch (article.sourceType) {
    case "cloud-extract":
      return hostScopedSlug(article.url);
    case "pirate-wires":
    case "substack":
    case "x":
    case undefined:
      return slugFromUrl(article.url);
    default: {
      const unreachable: never = article.sourceType;
      return unreachable;
    }
  }
}
