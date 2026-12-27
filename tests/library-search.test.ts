import { describe, expect, test } from "vitest";
import {
  DEFAULT_LIBRARY_FILTER,
  filterLibraryItems,
  highlightLibraryHtml,
  libraryFilterSearchParams,
  librarySearchSnippet,
  parseLibraryFilterUrl,
  rankLibrarySearch,
  sortLibraryItems,
  tokenizeLibraryQuery,
  type LibrarySearchItem,
} from "../src/librarySearch.js";

const items: LibrarySearchItem[] = [
  {
    slug: "title-hit",
    title: "Regulators Discover the Data Center",
    author: "Ryan Hassan",
    sourceName: "Pirate Wires",
    publishedAt: "2026-10-26T00:00:00.000Z",
    generatedAt: "2026-10-28T00:00:00.000Z",
  },
  {
    slug: "body-hit",
    title: "Quiet Notes",
    author: "Mara Whitfield",
    sourceName: "Hyperdimensional",
    publishedAt: "2026-10-20T00:00:00.000Z",
    generatedAt: "2026-10-27T00:00:00.000Z",
  },
  {
    slug: "author-hit",
    title: "Other Story",
    author: "Data Curator",
    sourceName: "Custom Text",
    publishedAt: "2026-10-18T00:00:00.000Z",
    generatedAt: "2026-10-26T00:00:00.000Z",
  },
  {
    slug: "miss",
    title: "Unrelated",
    author: "Nobody",
    sourceName: "Letters",
    publishedAt: "2026-10-10T00:00:00.000Z",
    generatedAt: "2026-10-25T00:00:00.000Z",
  },
];

const texts = {
  "title-hit": "A senator asked what a gigawatt was. The fight is about substations.",
  "body-hit": "The buildout of compute has outrun the grid around each data center.",
  "author-hit": "A short note with no matching body words.",
  miss: "Nothing here matches the query terms.",
};

describe("library search tokenize", () => {
  test("splits on whitespace, folds case and accents, and drops empty terms", () => {
    expect(tokenizeLibraryQuery("  Data   CENTER ")).toEqual(["data", "center"]);
    expect(tokenizeLibraryQuery("Café")).toEqual(["cafe"]);
    expect(tokenizeLibraryQuery("")).toEqual([]);
    expect(tokenizeLibraryQuery("   ")).toEqual([]);
  });
});

describe("library search ranking", () => {
  test("requires every term and ranks title hits above body hits", () => {
    const hits = rankLibrarySearch(items, "data center", texts);
    expect(hits.map((hit) => hit.slug)).toEqual(["title-hit", "body-hit"]);
    expect(hits[0]?.titleHit).toBe(true);
    expect(hits[1]?.titleHit).toBe(false);
    expect(hits[1]?.bodyMatch).toBe(true);
    expect(hits.find((hit) => hit.slug === "author-hit")).toBeUndefined();
    expect(hits.find((hit) => hit.slug === "miss")).toBeUndefined();
  });

  test("matches author and source before body text arrives", () => {
    const hits = rankLibrarySearch(items, "mara", {});
    expect(hits.map((hit) => hit.slug)).toEqual(["body-hit"]);
    expect(hits[0]?.bodyMatch).toBe(false);
  });

  test("upgrades a body-only article once its text is present", () => {
    expect(rankLibrarySearch(items, "gigawatt", {}).map((hit) => hit.slug)).toEqual([]);
    expect(rankLibrarySearch(items, "gigawatt", texts).map((hit) => hit.slug)).toEqual(["title-hit"]);
  });

  test("highlights matches and writes an In article snippet even when the title also matches", () => {
    const html = highlightLibraryHtml("Regulators Discover the Data Center", ["data", "center"]);
    expect(html).toContain('<mark class="library-mark">Data</mark>');
    expect(html).toContain('<mark class="library-mark">Center</mark>');
    const snippet = librarySearchSnippet(texts["title-hit"] + " The data center vote is next.", ["data"]);
    expect(snippet).toContain("data");
    expect(snippet.toLowerCase()).toContain("data");
  });
});

describe("library filter state", () => {
  const progress = { "title-hit": { positionSeconds: 10 } };

  test("applies source and unread with the existing default sort", () => {
    const unread = filterLibraryItems(items, { ...DEFAULT_LIBRARY_FILTER, unread: true }, progress);
    expect(unread.map((item) => item.slug)).toEqual(["body-hit", "author-hit", "miss"]);
    const sourced = filterLibraryItems(items, { ...DEFAULT_LIBRARY_FILTER, source: "Pirate Wires" }, progress);
    expect(sourced.map((item) => item.slug)).toEqual(["title-hit"]);
    const sorted = sortLibraryItems(items, "generated-desc");
    expect(sorted.map((item) => item.slug)).toEqual(["title-hit", "body-hit", "author-hit", "miss"]);
    expect(sortLibraryItems(items, "title-asc").map((item) => item.slug)).toEqual([
      "author-hit",
      "body-hit",
      "title-hit",
      "miss",
    ]);
  });

  test("uses best-match order only while a query is active", () => {
    const hits = rankLibrarySearch(items, "data", texts);
    const ranked = sortLibraryItems(
      items.filter((item) => hits.some((hit) => hit.slug === item.slug)),
      "generated-desc",
      hits,
    );
    expect(ranked[0]?.slug).toBe("title-hit");
  });
});

describe("library filter URL", () => {
  test("round-trips query, unread, source, and sort, and keeps unread=1", () => {
    const state = parseLibraryFilterUrl("?q=data+center&unread=1&source=Pirate+Wires&sort=title-asc");
    expect(state).toEqual({
      q: "data center",
      unread: true,
      source: "Pirate Wires",
      sort: "title-asc",
      topic: "",
      hideWork: false,
      uploader: "",
    });
    const params = libraryFilterSearchParams(state);
    expect(params.get("unread")).toBe("1");
    expect(params.get("q")).toBe("data center");
    expect(params.get("source")).toBe("Pirate Wires");
    expect(params.get("sort")).toBe("title-asc");
    expect(parseLibraryFilterUrl(`?${params.toString()}`)).toEqual(state);
  });

  test("omits defaults and ignores an unknown sort", () => {
    expect(parseLibraryFilterUrl("")).toEqual(DEFAULT_LIBRARY_FILTER);
    expect(parseLibraryFilterUrl("?unread=1")).toEqual({ ...DEFAULT_LIBRARY_FILTER, unread: true });
    expect(parseLibraryFilterUrl("?sort=relevance")).toEqual(DEFAULT_LIBRARY_FILTER);
    expect(libraryFilterSearchParams(DEFAULT_LIBRARY_FILTER).toString()).toBe("");
  });

  test("round-trips topic, hideWork, and uploader", () => {
    const state = parseLibraryFilterUrl("?topic=industry&hideWork=1&uploader=mine");
    expect(state).toMatchObject({ topic: "industry", hideWork: true, uploader: "mine" });
    const params = libraryFilterSearchParams(state);
    expect(params.get("topic")).toBe("industry");
    expect(params.get("hideWork")).toBe("1");
    expect(params.get("uploader")).toBe("mine");
  });
});

describe("topic and uploader filters", () => {
  const labeled = [
    { ...items[0], topic: "industry", uploadedById: "user-a" },
    { ...items[1], topic: "work", uploadedById: "user-b" },
    { ...items[2], topic: "other", uploadedById: "user-a" },
    { ...items[3], uploadedById: "user-b" },
  ];

  test("hides Work and keeps unlabeled articles", () => {
    const hidden = filterLibraryItems(labeled, { ...DEFAULT_LIBRARY_FILTER, hideWork: true }, {});
    expect(hidden.map((item) => item.slug)).toEqual(["title-hit", "author-hit", "miss"]);
  });

  test("combines a topic pill with an uploader", () => {
    const filtered = filterLibraryItems(
      labeled,
      { ...DEFAULT_LIBRARY_FILTER, topic: "other", uploader: "mine" },
      {},
      "user-a",
    );
    expect(filtered.map((item) => item.slug)).toEqual(["author-hit"]);
  });
});
