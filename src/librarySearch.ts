export type LibrarySort = "generated-desc" | "published-desc" | "title-asc";
export type LibraryTopicFilter = "" | "work" | "industry" | "other";

export interface LibrarySearchItem {
  slug: string;
  title: string;
  author?: string;
  sourceName?: string;
  publishedAt?: string;
  generatedAt?: string;
  topic?: string;
  uploadedById?: string;
}

export interface LibraryFilterState {
  q: string;
  source: string;
  unread: boolean;
  sort: LibrarySort;
  topic: LibraryTopicFilter;
  hideWork: boolean;
  uploader: string;
}

export interface LibraryFilterDefault {
  unread: boolean;
  source: string;
  sort: LibrarySort;
  topic: LibraryTopicFilter;
  hideWork: boolean;
  uploader: string;
}

export interface LibrarySearchHit {
  slug: string;
  score: number;
  titleHit: boolean;
  metaHit: boolean;
  bodyMatch: boolean;
  terms: string[];
}

export const DEFAULT_LIBRARY_FILTER: LibraryFilterState = {
  q: "",
  source: "",
  unread: false,
  sort: "generated-desc",
  topic: "",
  hideWork: false,
  uploader: "",
};

export function unsavedLibraryFilterDefault(hideWorkByDefault: boolean): LibraryFilterDefault {
  return {
    unread: false,
    source: "",
    sort: "generated-desc",
    topic: "",
    hideWork: hideWorkByDefault,
    uploader: "",
  };
}

export function libraryItemTopic(item: Pick<LibrarySearchItem, "topic">): LibraryTopicFilter {
  return item.topic === "work" || item.topic === "industry" || item.topic === "other" ? item.topic : "";
}

export function parseLibraryFilterDefault(value: unknown): LibraryFilterDefault | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const sortValue = typeof record.sort === "string" ? record.sort : "";
  const topicValue = typeof record.topic === "string" ? record.topic : "";
  return {
    unread: record.unread === true,
    source: typeof record.source === "string" ? record.source : "",
    sort: sortValue === "published-desc" || sortValue === "title-asc" ? sortValue : "generated-desc",
    topic: topicValue === "work" || topicValue === "industry" || topicValue === "other" ? topicValue : "",
    hideWork: record.hideWork === true,
    uploader: typeof record.uploader === "string" ? record.uploader : "",
  };
}

export function libraryFilterDefaultFromState(state: LibraryFilterState): LibraryFilterDefault {
  return {
    unread: state.unread,
    source: state.source,
    sort: state.sort,
    topic: state.topic,
    hideWork: state.hideWork,
    uploader: state.uploader,
  };
}

export function libraryFilterUrlHasState(search: string): boolean {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return ["q", "unread", "source", "sort", "topic", "hideWork", "uploader"].some((key) => params.has(key));
}

export function librarySourceName(item: Pick<LibrarySearchItem, "sourceName">): string {
  return item.sourceName || "Unknown Source";
}

export function normalizeLibraryText(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘]/g, "'");
}

export function tokenizeLibraryQuery(query: string): string[] {
  return normalizeLibraryText(query).split(/\s+/).filter(Boolean);
}

export function libraryPrefixHit(hay: string, term: string): boolean {
  const normalized = normalizeLibraryText(hay);
  let index = normalized.indexOf(term);
  while (index !== -1) {
    if (index === 0 || !/[a-z0-9]/.test(normalized[index - 1] ?? "")) return true;
    index = normalized.indexOf(term, index + 1);
  }
  return false;
}

export function libraryMatchTerms(hay: string, tokens: string[]): string[] | null {
  const matched: string[] = [];
  for (const token of tokens) {
    if (!libraryPrefixHit(hay, token)) return null;
    matched.push(token);
  }
  return matched;
}

export function escapeLibraryHtml(value: string): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character] ?? character
  ));
}

export function highlightLibraryHtml(text: string, terms: string[]): string {
  const source = String(text ?? "");
  if (!terms.length) return escapeLibraryHtml(source);
  const normalized = normalizeLibraryText(source);
  const ranges: Array<[number, number]> = [];
  for (const term of terms) {
    let from = 0;
    let index = normalized.indexOf(term, from);
    while (term && index !== -1) {
      ranges.push([index, index + term.length]);
      from = index + term.length;
      index = normalized.indexOf(term, from);
    }
  }
  if (!ranges.length) return escapeLibraryHtml(source);
  ranges.sort((left, right) => left[0] - right[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  let html = "";
  let position = 0;
  for (const [start, end] of merged) {
    html += escapeLibraryHtml(source.slice(position, start));
    html += '<mark class="library-mark">' + escapeLibraryHtml(source.slice(start, end)) + "</mark>";
    position = end;
  }
  return html + escapeLibraryHtml(source.slice(position));
}

export function librarySearchSnippet(text: string, terms: string[]): string {
  const flat = String(text ?? "").replace(/\s+/g, " ");
  const normalized = normalizeLibraryText(flat);
  let at = -1;
  for (const term of terms) {
    const index = normalized.indexOf(term);
    if (index !== -1 && (at === -1 || index < at)) at = index;
  }
  if (at === -1) return "";
  let start = Math.max(0, at - 60);
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    if (space !== -1 && space < at) start = space + 1;
  }
  let end = Math.min(flat.length, at + 130);
  if (end < flat.length) {
    const space = flat.lastIndexOf(" ", end);
    if (space > at) end = space;
  }
  return (start > 0 ? "…" : "") + highlightLibraryHtml(flat.slice(start, end), terms) + (end < flat.length ? "…" : "");
}

export function rankLibrarySearch(
  items: LibrarySearchItem[],
  query: string,
  texts: Record<string, string> = {},
): LibrarySearchHit[] {
  const tokens = tokenizeLibraryQuery(query);
  if (!tokens.length) return [];
  const hits: LibrarySearchHit[] = [];
  items.forEach((item, order) => {
    const title = item.title ?? "";
    const meta = (item.author ?? "") + " " + librarySourceName(item);
    const body = texts[item.slug] ?? "";
    const combined = title + " " + meta + " " + body;
    const matched = libraryMatchTerms(combined, tokens);
    if (!matched) return;
    const titleHit = Boolean(libraryMatchTerms(title, tokens));
    const metaHit = Boolean(libraryMatchTerms(meta, tokens));
    const bodyMatch = Boolean(body) && Boolean(libraryMatchTerms(body, tokens));
    hits.push({
      slug: item.slug,
      score: (titleHit ? 100 : 0) + (metaHit ? 30 : 0) + (bodyMatch ? 10 : 0) - order * 0.01,
      titleHit,
      metaHit,
      bodyMatch,
      terms: matched,
    });
  });
  hits.sort((left, right) => right.score - left.score);
  return hits;
}

export function isLibraryUnread(slug: string, progressBySlug: Record<string, unknown>): boolean {
  return !Object.hasOwn(progressBySlug, slug);
}

export function filterLibraryItems<T extends LibrarySearchItem>(
  items: T[],
  state: LibraryFilterState,
  progressBySlug: Record<string, unknown>,
  viewerId = "",
): T[] {
  const sourced = state.source
    ? items.filter((item) => librarySourceName(item) === state.source)
    : items;
  const topical = state.topic
    ? sourced.filter((item) => libraryItemTopic(item) === state.topic)
    : state.hideWork
      ? sourced.filter((item) => libraryItemTopic(item) !== "work")
      : sourced;
  const uploaded = state.uploader
    ? topical.filter((item) => {
      const owner = item.uploadedById || "";
      return state.uploader === "mine" ? Boolean(viewerId) && owner === viewerId : owner === state.uploader;
    })
    : topical;
  return state.unread ? uploaded.filter((item) => isLibraryUnread(item.slug, progressBySlug)) : uploaded;
}

export function sortLibraryItems<T extends LibrarySearchItem>(
  items: T[],
  sort: LibrarySort,
  hits?: LibrarySearchHit[] | null,
): T[] {
  const sorted = [...items];
  if (hits && hits.length > 0 && sort === "generated-desc") {
    const rank = new Map(hits.map((hit, index) => [hit.slug, index]));
    sorted.sort((left, right) => (rank.get(left.slug) ?? 0) - (rank.get(right.slug) ?? 0));
    return sorted;
  }
  if (sort === "published-desc") {
    sorted.sort((left, right) => libraryTimestamp(right.publishedAt) - libraryTimestamp(left.publishedAt));
  } else if (sort === "title-asc") {
    sorted.sort((left, right) => String(left.title ?? "").localeCompare(String(right.title ?? "")));
  } else {
    sorted.sort((left, right) => libraryTimestamp(right.generatedAt) - libraryTimestamp(left.generatedAt));
  }
  return sorted;
}

export function libraryTimestamp(value: string | undefined): number {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseLibraryFilterUrl(search: string): LibraryFilterState {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const sortValue = params.get("sort") ?? "";
  const topicValue = params.get("topic") ?? "";
  return {
    q: params.get("q") ?? "",
    source: params.get("source") ?? "",
    unread: params.get("unread") === "1",
    sort: sortValue === "published-desc" || sortValue === "title-asc" ? sortValue : "generated-desc",
    topic: topicValue === "work" || topicValue === "industry" || topicValue === "other" ? topicValue : "",
    hideWork: params.get("hideWork") === "1",
    uploader: params.get("uploader") ?? "",
  };
}

export function libraryFilterSearchParams(state: LibraryFilterState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set("q", state.q);
  if (state.unread) params.set("unread", "1");
  if (state.source) params.set("source", state.source);
  if (state.sort !== "generated-desc") params.set("sort", state.sort);
  if (state.topic) params.set("topic", state.topic);
  if (state.hideWork) params.set("hideWork", "1");
  if (state.uploader) params.set("uploader", state.uploader);
  return params;
}

export function libraryFilterActiveCount(state: LibraryFilterState): number {
  return (state.source ? 1 : 0)
    + (state.unread ? 1 : 0)
    + (state.sort !== "generated-desc" ? 1 : 0)
    + (state.topic ? 1 : 0)
    + (state.hideWork ? 1 : 0)
    + (state.uploader ? 1 : 0);
}

export function librarySearchClientSource(): string {
  return [
    librarySourceName,
    libraryItemTopic,
    unsavedLibraryFilterDefault,
    parseLibraryFilterDefault,
    libraryFilterDefaultFromState,
    libraryFilterUrlHasState,
    normalizeLibraryText,
    tokenizeLibraryQuery,
    libraryPrefixHit,
    libraryMatchTerms,
    escapeLibraryHtml,
    highlightLibraryHtml,
    librarySearchSnippet,
    rankLibrarySearch,
    isLibraryUnread,
    filterLibraryItems,
    sortLibraryItems,
    libraryTimestamp,
    parseLibraryFilterUrl,
    libraryFilterSearchParams,
    libraryFilterActiveCount,
  ].map((fn) => fn.toString().replaceAll("${", "\\${")).join("\n");
}
