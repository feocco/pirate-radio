import { describe, expect, test, vi } from "vitest";
import {
  buildBacklogItems,
  findBacklogArticle,
  queueBacklogConversion,
  queueBacklogUrlConversion,
  validateArticleUrl,
} from "../src/backlog.js";
import type { PirateArticle } from "../src/feed.js";
import type { LibraryManifest } from "../src/library.js";
import { createInitialState } from "../src/state.js";
import { expectTimeoutBudget } from "./support/timeouts.js";

const articles: PirateArticle[] = [
  {
    id: "https://piratewires.substack.com/p/converted-story",
    title: "Converted Story",
    url: "https://piratewires.substack.com/p/converted-story",
    author: "Pirate Staff",
    publishedAt: "Fri, 26 Jun 2026 13:04:07 GMT",
    description: "Already converted.",
    slug: "converted-story",
    sourceType: "pirate-wires",
    sourceName: "Pirate Wires",
  },
  {
    id: "https://piratewires.substack.com/p/unconverted-story",
    title: "Unconverted Story",
    url: "https://piratewires.substack.com/p/unconverted-story",
    author: "Pirate Staff",
    publishedAt: "Thu, 25 Jun 2026 13:04:07 GMT",
    description: "Needs audio.",
    slug: "unconverted-story",
    sourceType: "pirate-wires",
    sourceName: "Pirate Wires",
  },
  {
    id: "https://piratewires.substack.com/p/friday-three-morning-takes-84a",
    title: "Monday: Three Morning Takes",
    url: "https://piratewires.substack.com/p/friday-three-morning-takes-84a",
    author: "Pirate Staff",
    publishedAt: "Mon, 22 Jun 2026 09:45:52 GMT",
    description: "Short takes.",
    slug: "friday-three-morning-takes-84a",
    sourceType: "pirate-wires",
    sourceName: "Pirate Wires",
  },
];

const manifest: LibraryManifest = {
  version: 1,
  updatedAt: "2026-06-26T13:05:00.000Z",
  items: [
    {
      slug: "converted-story",
      title: "Converted Story",
      sourceUrl: "https://www.piratewires.com/p/converted-story",
      publishedAt: "Fri, 26 Jun 2026 13:04:07 GMT",
      generatedAt: "2026-06-26T13:05:00.000Z",
      audioPath: "/data/library/audio/converted-story.mp3",
      audioUrl: "/audio/converted-story.mp3",
      jsonPath: "/data/library/stories/converted-story.json",
      textPath: "/data/library/text/converted-story.txt",
      estimatedCostUsd: 0.01,
      wordCount: 1000,
      characterCount: 6000,
      audioBytes: 1024,
    },
  ],
};

describe("backlog", () => {
  test("marks feed articles as converted and processing from library and service state", () => {
    const items = buildBacklogItems({
      articles,
      manifest,
      processingSlugs: new Set(["unconverted-story"]),
    });

    expect(items).toEqual([
      expect.objectContaining({
        slug: "converted-story",
        title: "Converted Story",
        converted: true,
        processing: false,
        sourceName: "Pirate Wires",
      }),
      expect.objectContaining({
        slug: "unconverted-story",
        title: "Unconverted Story",
        converted: false,
        processing: true,
      }),
    ]);
    expect(items.map((item) => item.title)).not.toContain("Monday: Three Morning Takes");
  });

  test("finds backlog articles by slug", () => {
    expect(findBacklogArticle(articles, "unconverted-story")?.title).toBe("Unconverted Story");
    expect(findBacklogArticle(articles, "friday-three-morning-takes-84a")).toBeUndefined();
    expect(findBacklogArticle(articles, "missing-story")).toBeUndefined();
  });

  test("queueing a backlog conversion records pending state once and hands every submission to startConversion", async () => {
    const state = createInitialState();
    const registry = new Set<string>();
    const writeState = vi.fn(async () => {});
    const startConversion = vi.fn(async (slug: string) => {
      registry.add(slug);
    });
    const input = {
      slug: "unconverted-story",
      articles,
      manifest,
      state,
      statePath: "/tmp/state.json",
      processingSlugs: { has: (slug: string) => registry.has(slug) },
      writeState,
      startConversion,
    };

    const result = await queueBacklogConversion(input);
    const duplicate = await queueBacklogConversion(input);

    expect(result).toEqual({ ok: true, status: "queued" });
    expect(duplicate).toEqual({ ok: true, status: "processing" });
    expect(state.pending["unconverted-story"]).toEqual(articles[1]);
    expect(state.seen[articles[1].id]).toEqual(articles[1]);
    expect(writeState).toHaveBeenCalledTimes(1);
    expect(startConversion.mock.calls).toEqual([["unconverted-story"], ["unconverted-story"]]);
  });

  test("queueing clears stale approved state when no library item exists", async () => {
    const state = createInitialState();
    state.approved[articles[1].id] = {
      article: articles[1],
      decidedAt: "2026-06-26T13:05:00.000Z",
    };

    await queueBacklogConversion({
      slug: "unconverted-story",
      articles,
      manifest,
      state,
      statePath: "/tmp/state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion: vi.fn(async () => {}),
    });

    expect(state.approved[articles[1].id]).toBeUndefined();
    expect(state.pending["unconverted-story"]).toEqual(articles[1]);
  });

  test("queueing an already converted article does not start work", async () => {
    const startConversion = vi.fn(async () => {});

    const result = await queueBacklogConversion({
      slug: "converted-story",
      articles,
      manifest,
      state: createInitialState(),
      statePath: "/tmp/state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion,
    });

    expect(result).toEqual({ ok: true, status: "converted" });
    expect(startConversion).not.toHaveBeenCalled();
  });

  test("queueing an unknown article returns missing", async () => {
    const startConversion = vi.fn(async () => {});

    const result = await queueBacklogConversion({
      slug: "missing-story",
      articles,
      manifest,
      state: createInitialState(),
      statePath: "/tmp/state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion,
    });

    expect(result).toEqual({ ok: false, status: "missing" });
    expect(startConversion).not.toHaveBeenCalled();
  });

  test("validates known pasted article URLs", async () => {
    await expect(validateArticleUrl("https://www.piratewires.com/p/test-story")).resolves.toEqual({
      ok: true,
      url: "https://www.piratewires.com/p/test-story",
      slug: "test-story",
      sourceType: "pirate-wires",
      sourceName: "Pirate Wires",
    });
    await expect(validateArticleUrl("https://www.hyperdimensional.co/p/what-should-be-done")).resolves.toEqual({
      ok: true,
      url: "https://www.hyperdimensional.co/p/what-should-be-done",
      slug: "what-should-be-done",
      sourceType: "substack",
      sourceName: "Hyperdimensional",
    });
    await expect(
      validateArticleUrl("https://open.substack.com/pub/hyperdimensional/p/what-should-be-done", {
        resolveUrl: async () => "https://www.hyperdimensional.co/p/what-should-be-done?utm_source=share",
      }),
    ).resolves.toEqual({
      ok: true,
      url: "https://www.hyperdimensional.co/p/what-should-be-done",
      slug: "what-should-be-done",
      sourceType: "substack",
      sourceName: "Hyperdimensional",
    });
    await expect(
      validateArticleUrl("https://twitter.com/demishassabis/status/2076957440109625718?s=20"),
    ).resolves.toEqual({
      ok: true,
      url: "https://x.com/demishassabis/status/2076957440109625718",
      slug: "2076957440109625718",
      sourceType: "x",
      sourceName: "X",
    });
    await expect(validateArticleUrl("not a url")).resolves.toEqual({
      ok: false,
      error: "Enter a valid URL.",
    });
    await expect(validateArticleUrl("https://example.com/p/test-story")).resolves.toEqual({
      ok: true,
      url: "https://example.com/p/test-story",
      slug: "example-com-test-story",
      sourceType: "cloud-extract",
      sourceName: "example.com",
    });
    await expect(
      validateArticleUrl("https://darioamodei.com/post/we-must-pace-the-frontier"),
    ).resolves.toEqual({
      ok: true,
      url: "https://darioamodei.com/post/we-must-pace-the-frontier",
      slug: "darioamodei-com-we-must-pace-the-frontier",
      sourceType: "cloud-extract",
      sourceName: "darioamodei.com",
    });
    await expect(validateArticleUrl("https://x.com/demishassabis")).resolves.toEqual({
      ok: true,
      url: "https://x.com/demishassabis",
      slug: "x-com-demishassabis",
      sourceType: "cloud-extract",
      sourceName: "x.com",
    });
    await expect(validateArticleUrl("https://mobile.twitter.com/i/article/2076946210397552640?s=19")).resolves.toEqual({
      ok: true,
      url: "https://mobile.twitter.com/i/article/2076946210397552640",
      slug: "x-com-2076946210397552640",
      sourceType: "cloud-extract",
      sourceName: "mobile.twitter.com",
    });
    await expect(
      validateArticleUrl("https://x.com/illscience/status/2129966778709418122?a=mrqMBcI-0D1qHg4J2bQ&s=19"),
    ).resolves.toMatchObject({
      ok: true,
      url: "https://x.com/illscience/status/2129966778709418122",
      slug: "2129966778709418122",
      sourceType: "x",
    });
    await expect(validateArticleUrl("https://www.piratewires.com/about")).resolves.toEqual({
      ok: true,
      url: "https://www.piratewires.com/about",
      slug: "piratewires-com-about",
      sourceType: "cloud-extract",
      sourceName: "piratewires.com",
    });
  });

  test("queueing a pasted /p/ URL still returns queued", async () => {
    const state = createInitialState();
    const result = await queueBacklogUrlConversion({
      url: "https://www.piratewires.com/p/example-episode",
      manifest,
      state,
      statePath: "/tmp/state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion: vi.fn(async () => {}),
    });

    expect(result).toEqual({ ok: true, status: "queued", slug: "example-episode" });
    expect(state.pending["example-episode"]?.heroImageOriginalUrl).toBeUndefined();
  });

  test("queueing a pasted URL records pending state and starts conversion", async () => {
    const state = createInitialState();
    const processingSlugs = new Set<string>();
    const writeState = vi.fn(async () => {});
    const startConversion = vi.fn(async () => {});

    const result = await queueBacklogUrlConversion({
      url: "https://www.piratewires.com/p/direct-story",
      manifest,
      state,
      statePath: "/tmp/state.json",
      processingSlugs,
      writeState,
      startConversion,
    });

    expect(result).toEqual({ ok: true, status: "queued", slug: "direct-story" });
    expect(state.pending["direct-story"]).toMatchObject({
      id: "https://www.piratewires.com/p/direct-story",
      url: "https://www.piratewires.com/p/direct-story",
      slug: "direct-story",
      sourceType: "pirate-wires",
      sourceName: "Pirate Wires",
    });
    expect(writeState).toHaveBeenCalledTimes(1);
    expect(startConversion).toHaveBeenCalledWith("direct-story");
  });

  test("queueing a pasted URL that is already processing joins without rewriting state", async () => {
    const state = createInitialState();
    const writeState = vi.fn(async () => {});
    const startConversion = vi.fn(async () => {});

    const result = await queueBacklogUrlConversion({
      url: "https://www.piratewires.com/p/direct-story",
      manifest,
      state,
      statePath: "/tmp/state.json",
      processingSlugs: { has: (slug) => slug === "direct-story" },
      writeState,
      startConversion,
    });

    expect(result).toEqual({ ok: true, status: "processing", slug: "direct-story" });
    expect(startConversion).toHaveBeenCalledWith("direct-story");
    expect(writeState).not.toHaveBeenCalled();
    expect(state.pending).toEqual({});
  });

  test("queueing a pasted Substack URL records pending source metadata", async () => {
    const state = createInitialState();
    const processingSlugs = new Set<string>();
    const writeState = vi.fn(async () => {});
    const startConversion = vi.fn(async () => {});

    const result = await queueBacklogUrlConversion({
      url: "https://www.hyperdimensional.co/p/what-should-be-done",
      manifest,
      state,
      statePath: "/tmp/state.json",
      processingSlugs,
      writeState,
      startConversion,
    });

    expect(result).toEqual({ ok: true, status: "queued", slug: "what-should-be-done" });
    expect(state.pending["what-should-be-done"]).toMatchObject({
      id: "https://www.hyperdimensional.co/p/what-should-be-done",
      url: "https://www.hyperdimensional.co/p/what-should-be-done",
      slug: "what-should-be-done",
      sourceType: "substack",
      sourceName: "Hyperdimensional",
      description: "Queued from pasted Hyperdimensional URL.",
    });
  });

  test("queueing a pasted X Article URL records X source metadata", async () => {
    const state = createInitialState();
    const startConversion = vi.fn(async () => {});

    const result = await queueBacklogUrlConversion({
      url: "https://x.com/demishassabis/status/2076957440109625718?ref_src=twsrc",
      manifest,
      state,
      statePath: "/tmp/state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion,
    });

    expect(result).toEqual({ ok: true, status: "queued", slug: "2076957440109625718" });
    expect(state.pending["2076957440109625718"]).toMatchObject({
      id: "https://x.com/demishassabis/status/2076957440109625718",
      url: "https://x.com/demishassabis/status/2076957440109625718",
      slug: "2076957440109625718",
      sourceType: "x",
      sourceName: "X",
      title: "X Article",
      description: "Queued from pasted X URL.",
    });
    expect(startConversion).toHaveBeenCalledWith("2076957440109625718");
  });

  test("queueing an unsupported URL without CURSOR_API_KEY reports a clear error", async () => {
    const result = await queueBacklogUrlConversion({
      url: "https://darioamodei.com/post/we-must-pace-the-frontier",
      manifest,
      state: createInitialState(),
      statePath: "/tmp/state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion: vi.fn(async () => {}),
    });

    expect(result).toEqual({
      ok: false,
      status: "invalid_url",
      error: "CURSOR_API_KEY is required to extract unsupported article URLs.",
    });
  });

  test("queueing an unsupported URL records cloud-extract pending state", async () => {
    const state = createInitialState();
    const startConversion = vi.fn(async () => {});

    const result = await queueBacklogUrlConversion({
      url: "https://darioamodei.com/post/we-must-pace-the-frontier",
      firstSentence: "I think we should pace.",
      lastSentence: "That is the work.",
      cursorApiKey: "crsr_test",
      manifest,
      state,
      statePath: "/tmp/state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion,
    });

    expect(result).toEqual({
      ok: true,
      status: "queued",
      slug: "darioamodei-com-we-must-pace-the-frontier",
    });
    expect(state.pending["darioamodei-com-we-must-pace-the-frontier"]).toMatchObject({
      url: "https://darioamodei.com/post/we-must-pace-the-frontier",
      sourceType: "cloud-extract",
      sourceName: "darioamodei.com",
      canonicalUrl: "https://darioamodei.com/post/we-must-pace-the-frontier",
      extractAnchors: {
        firstSentence: "I think we should pace.",
        lastSentence: "That is the work.",
      },
    });
    expect(startConversion).toHaveBeenCalledWith("darioamodei-com-we-must-pace-the-frontier");
  });

  test("queueing an unsupported URL does not collide with a known-host slug", async () => {
    const result = await queueBacklogUrlConversion({
      url: "https://example.com/p/test-story",
      cursorApiKey: "crsr_test",
      manifest: {
        ...manifest,
        items: [
          {
            ...manifest.items[0],
            slug: "test-story",
            sourceUrl: "https://www.piratewires.com/p/test-story",
            canonicalUrl: "https://www.piratewires.com/p/test-story",
          },
        ],
      },
      state: createInitialState(),
      statePath: "/tmp/state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion: vi.fn(async () => {}),
    });

    expect(result).toEqual({
      ok: true,
      status: "queued",
      slug: "example-com-test-story",
    });
  });

  test("a Substack redirect past its 10s budget stays a cloud-extract URL", async () => {
    const timeout = expectTimeoutBudget(10_000, { globalFetch: true });
    await expect(
      validateArticleUrl("https://open.substack.com/pub/hyperdimensional/p/what-should-be-done"),
    ).resolves.toMatchObject({
      ok: true,
      sourceType: "cloud-extract",
      url: "https://open.substack.com/pub/hyperdimensional/p/what-should-be-done",
    });
    timeout.verify();
  });
});
