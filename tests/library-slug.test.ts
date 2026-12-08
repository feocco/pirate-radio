import { describe, expect, test, vi } from "vitest";
import { findBacklogArticle, queueBacklogUrlConversion } from "../src/backlog.js";
import { collectLibrarySlugIssues, pathOnlyLibrarySlugIssues } from "../src/checks/librarySlug.js";
import type { PirateArticle } from "../src/feed.js";
import type { LibraryManifest } from "../src/library.js";
import { createInitialState } from "../src/state.js";
import {
  articleIdentitySlug,
  hostScopedSlug,
  librarySlugForStory,
  slugFromUrl,
  storySlug,
} from "../src/slug.js";

const DARIO = "https://darioamodei.com/post/we-must-pace-the-frontier";
const OTHER = "https://example.com/post/we-must-pace-the-frontier";

describe("library slugs", () => {
  test("cloud-extract keeps the host and feed articles keep the path slug", () => {
    expect(hostScopedSlug(DARIO)).toBe("darioamodei-com-we-must-pace-the-frontier");
    expect(storySlug({ sourceUrl: DARIO, title: "Pace" })).toBe(storySlug({ sourceUrl: OTHER, title: "Pace" }));
    expect(librarySlugForStory("cloud-extract", { sourceUrl: DARIO, title: "Pace" })).toBe(
      "darioamodei-com-we-must-pace-the-frontier",
    );
    expect(librarySlugForStory("cloud-extract", { sourceUrl: OTHER, title: "Pace" })).toBe(
      "example-com-we-must-pace-the-frontier",
    );
    expect(librarySlugForStory("substack", {
      sourceUrl: "https://www.hyperdimensional.co/p/test-story",
      title: "Test",
    })).toBe("test-story");
    expect(articleIdentitySlug({ url: DARIO, slug: "already-stored", sourceType: "cloud-extract" })).toBe(
      "already-stored",
    );
  });

  test("a cloud-extract record keeps the slug it was stored with, and a missing slug stays the path key", () => {
    const pathSlug = slugFromUrl(DARIO);
    const hostSlug = hostScopedSlug(DARIO);
    const record = (slug?: string): PirateArticle => ({
      id: DARIO,
      title: "Pace",
      url: DARIO,
      author: "",
      publishedAt: "",
      description: "",
      sourceType: "cloud-extract",
      ...(slug ? { slug } : {}),
    });
    const pathEra = record(pathSlug);
    const hostEra = record(hostSlug);
    const slugless = record();

    expect(articleIdentitySlug(pathEra)).toBe(pathSlug);
    expect(articleIdentitySlug(hostEra)).toBe(hostSlug);
    expect(articleIdentitySlug(slugless)).toBe(pathSlug);
    expect(findBacklogArticle([slugless], pathSlug)).toBe(slugless);
    expect(findBacklogArticle([hostEra], hostSlug)).toBe(hostEra);
    expect(findBacklogArticle([pathEra], pathSlug)).toBe(pathEra);
  });

  test("queueing a cloud-extract URL stores the host slug, so two hosts do not share a pending key", async () => {
    const manifest: LibraryManifest = { version: 1, updatedAt: "2026-12-08T00:00:00.000Z", items: [] };
    const state = createInitialState();
    const queued = await queueBacklogUrlConversion({
      url: DARIO,
      cursorApiKey: "test-key",
      manifest,
      state,
      statePath: "/tmp/pirate-radio-slug-state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion: vi.fn(async () => {}),
    });
    const other = await queueBacklogUrlConversion({
      url: OTHER,
      cursorApiKey: "test-key",
      manifest,
      state,
      statePath: "/tmp/pirate-radio-slug-state.json",
      processingSlugs: new Set(),
      writeState: vi.fn(async () => {}),
      startConversion: vi.fn(async () => {}),
    });

    expect(queued).toMatchObject({ ok: true, status: "queued", slug: hostScopedSlug(DARIO) });
    expect(other).toMatchObject({ ok: true, status: "queued", slug: hostScopedSlug(OTHER) });
    const stored = state.pending[hostScopedSlug(DARIO)];
    expect(stored?.slug).toBe(hostScopedSlug(DARIO));
    expect(stored?.sourceType).toBe("cloud-extract");
    expect(state.seen[DARIO]?.slug).toBe(hostScopedSlug(DARIO));
    expect(articleIdentitySlug(stored!)).toBe(hostScopedSlug(DARIO));
    expect(articleIdentitySlug(state.pending[hostScopedSlug(OTHER)]!)).toBe(hostScopedSlug(OTHER));
    expect(hostScopedSlug(DARIO)).not.toBe(hostScopedSlug(OTHER));
  });

  test("an X article ?a= param shares the bare URL seen key and slug", async () => {
    const bare = "https://x.com/i/article/2076946210397552640";
    const tracked = `${bare}?a=mrqMBcI-0D1qHg4J2bQ&s=19`;
    const manifest: LibraryManifest = { version: 1, updatedAt: "2026-12-08T00:00:00.000Z", items: [] };
    const state = createInitialState();
    const input = {
      cursorApiKey: "test-key",
      manifest,
      state,
      statePath: "/tmp/pirate-radio-slug-state.json",
      processingSlugs: new Set<string>(),
      writeState: vi.fn(async () => {}),
      startConversion: vi.fn(async () => {}),
    };
    const fromTracked = await queueBacklogUrlConversion({ ...input, url: tracked });
    const fromBare = await queueBacklogUrlConversion({ ...input, url: bare });
    expect(fromTracked).toEqual(fromBare);
    expect(fromTracked).toMatchObject({ ok: true, status: "queued", slug: "x-com-2076946210397552640" });
    expect(Object.keys(state.seen)).toEqual([bare]);
    expect(state.seen[bare]?.id).toBe(bare);
    expect(state.seen[bare]?.url).toBe(bare);
    expect(state.seen[bare]?.canonicalUrl).toBe(bare);
    expect(state.pending["x-com-2076946210397552640"]?.id).toBe(bare);
  });

  test("every X host shares one x.com slug, and a slugless record still uses the path key", () => {
    const articleId = "2076946210397552640";
    const hosts = [
      `https://x.com/i/article/${articleId}`,
      `https://www.x.com/i/article/${articleId}?s=19`,
      `https://mobile.x.com/i/article/${articleId}`,
      `https://twitter.com/i/article/${articleId}?t=1`,
      `https://www.twitter.com/i/article/${articleId}`,
      `https://mobile.twitter.com/i/article/${articleId}?si=abc`,
    ];
    const shared = `x-com-${articleId}`;
    for (const url of hosts) {
      expect(hostScopedSlug(url), url).toBe(shared);
      expect(librarySlugForStory("cloud-extract", { sourceUrl: url, title: "Notes" }), url).toBe(shared);
    }
    const stored = articleIdentitySlug({
      url: hosts[3]!,
      slug: shared,
      sourceType: "cloud-extract",
    });
    const slugless = articleIdentitySlug({ url: hosts[3]!, sourceType: "cloud-extract" });
    expect(stored).toBe(shared);
    expect(slugless).toBe(articleId);
    expect(slugless).not.toBe(shared);
  });

  test("src no longer derives a library slug from the path alone", () => {
    expect(collectLibrarySlugIssues()).toEqual([]);
  });

  test("the pre-fix workflow in e17e59c is rejected", () => {
    const historical = [
      "const slug = storySlug(story);",
      "return article.slug ?? basename(new URL(article.url).pathname);",
    ].join("\n");
    const messages = pathOnlyLibrarySlugIssues("src/workflow.ts", historical).map((issue) => issue.message);
    expect(messages.some((message) => message.includes("librarySlugForStory"))).toBe(true);
    expect(messages.some((message) => message.includes("articleIdentitySlug"))).toBe(true);
  });
});
