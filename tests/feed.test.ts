import { readFile } from "node:fs/promises";
import { describe, expect, test, vi } from "vitest";
import {
  detectNewArticles,
  feedItemHasAudioEnclosure,
  fetchArticleFeed,
  isAudioEnclosureType,
  listFeedEnclosures,
  parseArticleFeed,
  parsePirateFeed,
} from "../src/feed.js";
import { expectTimeoutBudget } from "./support/timeouts.js";

describe("Pirate Wires RSS monitor", () => {
  test("parses title, url, author, publish date, description, and guid", async () => {
    const xml = await readFile("tests/fixtures/pirate-feed.xml", "utf8");

    const articles = parsePirateFeed(xml);

    expect(articles).toHaveLength(1);
    expect(articles[0]).toMatchObject({
      id: "https://piratewires.substack.com/p/inside-microns-attempts",
      title: "Inside Micron's Attempts",
      url: "https://piratewires.substack.com/p/inside-microns-attempts",
      author: "Ryan Hassan",
      publishedAt: "Mon, 22 Jun 2026 17:07:10 GMT",
      description: "following nonsense regulations",
    });
  });

  test("detects unseen articles without re-notifying seen items", async () => {
    const xml = await readFile("tests/fixtures/pirate-feed.xml", "utf8");
    const articles = parsePirateFeed(xml);
    const seen = new Set<string>();

    expect(detectNewArticles(articles, seen)).toEqual([articles[0]]);
  });

  test("excludes Three Morning Takes articles from the voice feed", () => {
    const articles = parsePirateFeed(`
      <rss><channel>
        <item>
          <title>Monday: Three Morning Takes</title>
          <link>https://piratewires.substack.com/p/friday-three-morning-takes-84a</link>
          <guid>https://piratewires.substack.com/p/friday-three-morning-takes-84a</guid>
          <pubDate>Mon, 22 Jun 2026 09:45:52 GMT</pubDate>
          <description>short takes</description>
        </item>
        <item>
          <title>A Regular Article</title>
          <link>https://piratewires.substack.com/p/a-regular-article</link>
          <guid>https://piratewires.substack.com/p/a-regular-article</guid>
          <pubDate>Mon, 22 Jun 2026 10:45:52 GMT</pubDate>
          <description>full story</description>
        </item>
      </channel></rss>
    `);

    expect(articles.map((article) => article.title)).toEqual(["A Regular Article"]);
  });
});

describe("multi-source RSS monitor", () => {
  test("parses Hyperdimensional Substack feed items with source metadata", async () => {
    const xml = await readFile("tests/fixtures/hyperdimensional-feed.xml", "utf8");

    const articles = parseArticleFeed(xml, {
      id: "hyperdimensional",
      name: "Hyperdimensional",
      type: "substack",
      url: "https://www.hyperdimensional.co/feed",
    });

    expect(articles).toHaveLength(1);
    expect(articles[0]).toMatchObject({
      id: "https://www.hyperdimensional.co/p/what-should-be-done",
      title: "What Should Be Done",
      url: "https://www.hyperdimensional.co/p/what-should-be-done",
      author: "Dean W. Ball",
      publishedAt: "Fri, 26 Jun 2026 11:45:17 GMT",
      description: "How to get past improvised model licensing",
      sourceId: "hyperdimensional",
      sourceType: "substack",
      sourceName: "Hyperdimensional",
      slug: "what-should-be-done",
      heroImageOriginalUrl: "https://substackcdn.com/image/fetch/hero.png",
    });
    expect(articles[0].contentHtml).toContain("First real body paragraph");
  });

  test("does not apply Pirate Wires Three Morning Takes exclusion to other sources", () => {
    const articles = parseArticleFeed(
      `<rss><channel><item><title>Three Morning Takes</title><link>https://www.hyperdimensional.co/p/three-morning-takes</link><guid>https://www.hyperdimensional.co/p/three-morning-takes</guid></item></channel></rss>`,
      {
        id: "hyperdimensional",
        name: "Hyperdimensional",
        type: "substack",
        url: "https://www.hyperdimensional.co/feed",
      },
    );

    expect(articles.map((article) => article.title)).toEqual(["Three Morning Takes"]);
  });

  test("drops audio enclosures and keeps written posts", async () => {
    const xml = await readFile("tests/fixtures/pirate-feed-with-podcasts.xml", "utf8");
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((message) => {
      logs.push(String(message));
    });

    try {
      const articles = parsePirateFeed(xml);
      expect(articles.map((article) => article.title)).toEqual([
        "Example Long Dispatch",
        "Example Short Note",
        "Example Harbor Note",
        "Example Plain Post",
      ]);
      expect(articles.map((article) => article.heroImageOriginalUrl)).toEqual([
        "https://substackcdn.com/image/fetch/f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2Fexample-hash-long.jpg",
        "https://substackcdn.com/image/fetch/f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2Fexample-hash-short.jpg",
        "https://substackcdn.com/image/fetch/f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2Fexample-hash-mention.jpg",
        undefined,
      ]);
      expect(logs).toEqual([
        '[pirate-radio] dropped podcast feed item "Example Show Notes" (guid=example-episode-notes, enclosureTypes=audio/mpeg)',
        '[pirate-radio] dropped podcast feed item "Example Quiet Hour" (guid=example-episode, enclosureTypes=audio/mpeg)',
        '[pirate-radio] dropped podcast feed item "Example Illustrated Hour" (guid=example-episode-illustrated, enclosureTypes=image/jpeg,audio/mpeg)',
        '[pirate-radio] dropped podcast feed item "Example Voice File" (guid=example-episode-aac, enclosureTypes=AUDIO/AAC)',
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  test("drops an audio enclosure from a substack feed", () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((message) => {
      logs.push(String(message));
    });
    try {
      const articles = parseArticleFeed(
        `<rss><channel>
        <item>
          <title>Example Hyperdimensional Hour</title>
          <link>https://www.hyperdimensional.co/p/example-episode</link>
          <guid>example-episode</guid>
          <enclosure url="https://api.substack.com/feed/podcast/1001/example-hash.mp3" length="1000" type="audio/mpeg"/>
        </item>
        <item>
          <title>Example Hyperdimensional Note</title>
          <link>https://www.hyperdimensional.co/p/example-note</link>
          <guid>example-note</guid>
          <enclosure url="https://substackcdn.com/image/fetch/example-hash.jpg" length="0" type="image/jpeg"/>
        </item>
      </channel></rss>`,
        {
          id: "hyperdimensional",
          name: "Hyperdimensional",
          type: "substack",
          url: "https://www.hyperdimensional.co/feed",
        },
      );

      expect(articles.map((article) => article.title)).toEqual(["Example Hyperdimensional Note"]);
      expect(articles[0]?.heroImageOriginalUrl).toBe(
        "https://substackcdn.com/image/fetch/example-hash.jpg",
      );
      expect(logs).toEqual([
        '[pirate-radio] dropped podcast feed item "Example Hyperdimensional Hour" (guid=example-episode, enclosureTypes=audio/mpeg)',
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  test("reads every enclosure and keeps an item whose type is missing", () => {
    const item = `<item>
      <title>Example Bare File</title>
      <link>https://piratewires.substack.com/p/example-bare</link>
      <guid>example-bare</guid>
      <enclosure url='https://cdn.example.com/example-hash.bin'/>
      <ENCLOSURE url="https://cdn.example.com/example-hash-2.bin" TYPE="image/jpeg"/>
    </item>`;

    expect(listFeedEnclosures(item)).toEqual([
      { url: "https://cdn.example.com/example-hash.bin", type: "" },
      { url: "https://cdn.example.com/example-hash-2.bin", type: "image/jpeg" },
    ]);
    expect(feedItemHasAudioEnclosure(item)).toBe(false);
    expect(isAudioEnclosureType(" AUDIO/MPEG ")).toBe(true);
    expect(isAudioEnclosureType("image/jpeg")).toBe(false);
    expect(isAudioEnclosureType("")).toBe(false);

    const articles = parseArticleFeed(`<rss><channel>${item}</channel></rss>`, {
      id: "pirate-wires",
      name: "Pirate Wires",
      type: "pirate-wires",
      url: "https://piratewires.substack.com/feed.xml",
    });

    expect(articles.map((article) => article.title)).toEqual(["Example Bare File"]);
    expect(articles[0]?.heroImageOriginalUrl).toBe("https://cdn.example.com/example-hash.bin");
  });

  test("a feed fetch past its 15s budget rejects with the timeout", async () => {
    const timeout = expectTimeoutBudget(15_000, { globalFetch: true });
    await expect(
      fetchArticleFeed({
        id: "hyperdimensional",
        name: "Hyperdimensional",
        type: "substack",
        url: "https://www.hyperdimensional.co/feed",
      }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
    timeout.verify();
  });
});
