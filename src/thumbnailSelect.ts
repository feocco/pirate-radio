import { isTag, type AnyNode, type Document, type Element } from "domhandler";
import { selectAll } from "css-select";
import { parseDocument } from "htmlparser2";
import { pageThumbnailOrigins, type PageThumbnailOrigin, type ThumbnailCandidate } from "./types.js";

export const MIN_SHORT_SIDE = 300;
const MAX_CANDIDATES = 8;
const SKIPPED_CONTEXT = /(?:^|[^a-z])(logo|avatar|icon|sprite|pixel|tracking|badge|favicon|spacer|emoji|postlist|recommend|related|teaser)(?:[^a-z]|$)/i;
const AUDIO_OR_SVG = /\.(?:mp3|m4a|aac|ogg|wav|mp4|svg)(?:$|\?)/i;

export function selectThumbnailCandidates(
  html: string,
  pageUrl: string,
  overrideUrl?: string,
): ThumbnailCandidate[] {
  const found: ThumbnailCandidate[] = [];
  const push = (origin: PageThumbnailOrigin, raw: string | undefined) => {
    const url = normalizeImageUrl(raw, pageUrl);
    if (!url || found.some((item) => item.url === url)) return;
    found.push({ url, origin });
  };

  let document: ReturnType<typeof parseDocument> | undefined;
  try {
    document = parseDocument(html);
  } catch {
    document = undefined;
  }

  if (document) {
    for (const name of ["og:image", "og:image:url", "og:image:secure_url"]) {
      push("og", metaContent(document, "property", name));
    }
    for (const name of ["twitter:image", "twitter:image:src"]) {
      push("twitter", metaContent(document, "name", name) ?? metaContent(document, "property", name));
    }
    for (const script of selectAll<Document | Element, Element>("script", document)) {
      if ((script.attribs.type ?? "").toLowerCase() !== "application/ld+json") continue;
      const text = elementText(script);
      if (!text || text.length > 100_000) continue;
      try {
        for (const raw of jsonLdImages(JSON.parse(text))) push("jsonld", raw);
      } catch {
        continue;
      }
    }
    for (const link of selectAll<Document | Element, Element>("link", document)) {
      const rel = (link.attribs.rel ?? "").toLowerCase().split(/\s+/);
      if (rel.includes("image_src")) push("image_src", link.attribs.href);
    }
    for (const image of selectAll<Document | Element, Element>("img", document)) {
      if (skippedImage(image)) continue;
      push("article", imageUrlFromImg(image));
    }
  }

  const articles = found.filter((item) => item.origin === "article").slice(0, 6);
  const head = found.filter((item) => item.origin !== "article");
  const selected = [...head, ...articles].slice(0, MAX_CANDIDATES - 1);
  const override = normalizeImageUrl(overrideUrl, pageUrl);
  if (override && !selected.some((item) => item.url === override)) {
    selected.push({ url: override, origin: "override" });
  }
  return selected.slice(0, MAX_CANDIDATES);
}

export function mergeThumbnailCandidates(
  pageUrl: string,
  groups: Array<ThumbnailCandidate[] | string | undefined>,
): ThumbnailCandidate[] {
  const merged: ThumbnailCandidate[] = [];
  for (const group of groups) {
    const list = typeof group === "string" ? selectThumbnailCandidates("", pageUrl, group) : group ?? [];
    for (const candidate of list) {
      if (!merged.some((item) => item.url === candidate.url)) merged.push(candidate);
    }
  }
  return merged.slice(0, MAX_CANDIDATES);
}

export function isPageThumbnailOrigin(value: unknown): value is PageThumbnailOrigin {
  return pageThumbnailOrigins.some((origin) => origin === value);
}

function metaContent(document: ReturnType<typeof parseDocument>, attribute: "property" | "name", expected: string): string | undefined {
  for (const element of selectAll<Document | Element, Element>("meta", document)) {
    if (element.attribs[attribute] === expected && element.attribs.content?.trim()) return element.attribs.content;
  }
  return undefined;
}

function jsonLdImages(value: unknown, depth = 0): string[] {
  if (depth > 6 || !value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap((item) => jsonLdImages(item, depth + 1));
  const record = value as Record<string, unknown>;
  const found = [...imageValues(record.thumbnailUrl), ...imageValues(record.image)];
  if (Array.isArray(record["@graph"])) found.push(...jsonLdImages(record["@graph"], depth + 1));
  return found;
}

function imageValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((item) => imageValues(item));
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  if (typeof record.url === "string") return [record.url];
  if (typeof record.contentUrl === "string") return [record.contentUrl];
  return [];
}

function skippedImage(image: Element): boolean {
  let current: Element | null = image;
  while (current) {
    if (current.name === "nav" || current.name === "footer" || current.name === "aside") return true;
    const haystack = `${current.attribs.class ?? ""} ${current.attribs.id ?? ""} ${current.attribs.alt ?? ""} ${current.attribs.src ?? ""}`;
    if (SKIPPED_CONTEXT.test(haystack)) return true;
    const parent: AnyNode | null = current.parent;
    current = parent && isTag(parent) ? parent : null;
  }
  if (tooSmall(image)) return true;
  const src = `${image.attribs.src ?? ""} ${image.attribs.srcset ?? ""}`;
  return AUDIO_OR_SVG.test(src);
}

function tooSmall(image: Element): boolean {
  const width = dimension(image.attribs.width);
  const height = dimension(image.attribs.height);
  if (width !== undefined && height !== undefined) return Math.min(width, height) < MIN_SHORT_SIDE;
  if (width !== undefined && width < MIN_SHORT_SIDE) return true;
  if (height !== undefined && height < MIN_SHORT_SIDE) return true;
  const widths = srcsetWidths(image.attribs.srcset ?? "");
  return widths.length > 0 && Math.max(...widths) < MIN_SHORT_SIDE;
}

function imageUrlFromImg(image: Element): string | undefined {
  return bestSrcset(image.attribs.srcset ?? "") || image.attribs.src || image.attribs["data-src"] || undefined;
}

function bestSrcset(srcset: string): string | undefined {
  let bestUrl = "";
  let bestWidth = -1;
  let first = "";
  for (const part of srcset.split(",")) {
    const bits = part.trim().split(/\s+/);
    const url = bits[0] ?? "";
    if (!url) continue;
    if (!first) first = url;
    const descriptor = bits[1] ?? "";
    const width = descriptor.endsWith("w") ? Number(descriptor.slice(0, -1)) : Number.NaN;
    if (Number.isFinite(width) && width >= MIN_SHORT_SIDE && width > bestWidth) {
      bestWidth = width;
      bestUrl = url;
    }
  }
  return bestUrl || first || undefined;
}

function srcsetWidths(srcset: string): number[] {
  return srcset.split(",").flatMap((part) => {
    const descriptor = part.trim().split(/\s+/)[1] ?? "";
    if (!descriptor.endsWith("w")) return [];
    const width = Number(descriptor.slice(0, -1));
    return Number.isFinite(width) ? [width] : [];
  });
}

function dimension(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value.replace(/px$/i, "").trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeImageUrl(raw: string | undefined, pageUrl: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || /^data:/i.test(trimmed) || /^javascript:/i.test(trimmed)) return undefined;
  let absolute: URL;
  try {
    absolute = new URL(trimmed, pageUrl);
  } catch {
    return undefined;
  }
  const unwrapped = unwrapNextImage(absolute);
  let finalUrl: URL;
  try {
    finalUrl = new URL(unwrapped);
  } catch {
    return undefined;
  }
  if (finalUrl.protocol !== "http:" && finalUrl.protocol !== "https:") return undefined;
  if (finalUrl.username || finalUrl.password) return undefined;
  if (AUDIO_OR_SVG.test(finalUrl.pathname)) return undefined;
  return finalUrl.href;
}

function unwrapNextImage(url: URL): string {
  const nested = url.searchParams.get("url");
  if (!nested || !url.pathname.includes("/image")) return url.href;
  try {
    const inner = new URL(nested);
    if (inner.protocol === "http:" || inner.protocol === "https:") return inner.href;
  } catch {
    return url.href;
  }
  return url.href;
}

function elementText(element: Element): string {
  let text = "";
  for (const child of element.children) {
    if ("data" in child && typeof child.data === "string") text += child.data;
  }
  return text.trim();
}
