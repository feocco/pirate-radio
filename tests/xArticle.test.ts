import { describe, expect, test, vi } from "vitest";
import { extractXArticleFromUrl, parseXArticleUrl, parseXPostUrl, X_ARTICLE_LINK_NEEDS_POST } from "../src/xArticle.js";
import { expectTimeoutBudget } from "./support/timeouts.js";

const ARTICLE_URL = "https://x.com/demishassabis/status/2076957440109625718";
const TITLE = "A Framework for Frontier AI and the Dawning of a New Age";
const FIRST_SENTENCE = "This is a pivotal moment in human history.";
const LAST_SENTENCE = "By safely stewarding AGI into the world, we can enter a new golden age of scientific discovery and progress, and usher in a bright future of incredible human flourishing.";

describe("X Article extraction", () => {
  test("normalizes current and legacy X post URLs", () => {
    expect(parseXPostUrl(new URL(`${ARTICLE_URL}?s=20`))).toEqual({
      canonicalUrl: ARTICLE_URL,
      postId: "2076957440109625718",
    });
    expect(
      parseXPostUrl(new URL("https://mobile.twitter.com/demishassabis/status/2076957440109625718/photo/1")),
    ).toEqual({
      canonicalUrl: ARTICLE_URL,
      postId: "2076957440109625718",
    });
  });

  test("accepts /i/article links on X hosts and does not look them up as posts", async () => {
    const articleId = "2076946210397552640";
    const canonical = `https://x.com/i/article/${articleId}`;
    const shapes = [
      `https://x.com/i/article/${articleId}`,
      `https://x.com/i/article/${articleId}?s=19`,
      `https://www.x.com/i/article/${articleId}?a=track`,
      `https://mobile.x.com/i/article/${articleId}?si=abc&s=19`,
      `https://twitter.com/i/article/${articleId}?t=12`,
      `https://www.twitter.com/i/article/${articleId}`,
      `https://mobile.twitter.com/i/article/${articleId}?s=19&t=1&si=abc`,
    ];
    for (const shape of shapes) {
      expect(parseXArticleUrl(new URL(shape))).toEqual({ canonicalUrl: canonical, articleId });
      expect(parseXPostUrl(new URL(shape))).toBeUndefined();
    }
    expect(parseXArticleUrl(new URL("https://x.com/i/article/"))).toBeUndefined();
    expect(parseXArticleUrl(new URL("https://example.com/i/article/2076946210397552640"))).toBeUndefined();

    const fetchImpl = vi.fn<typeof fetch>();
    await expect(extractXArticleFromUrl(`${canonical}?s=19`, {
      bearerToken: "test-bearer-token",
      fetchImpl,
    })).rejects.toThrow(X_ARTICLE_LINK_NEEDS_POST);
    expect(fetchImpl).not.toHaveBeenCalled();

    fetchImpl.mockResolvedValue(new Response(JSON.stringify({
      data: { article: { title: TITLE, plain_text: FIRST_SENTENCE } },
    }), { status: 200 }));
    await extractXArticleFromUrl(`${ARTICLE_URL}?s=20`, {
      bearerToken: "test-bearer-token",
      fetchImpl,
    });
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain("/2/tweets/2076957440109625718");
    expect(String(fetchImpl.mock.calls[0]?.[0])).not.toContain(articleId);
  });

  describe.skipIf(!process.env.X_API_BEARER_TOKEN)("live X API (requires X_API_BEARER_TOKEN)", () => {
    test("reads the article on the status URL the live reader converted", async () => {
      const story = await extractXArticleFromUrl(
        "https://x.com/illscience/status/2129966778709418122?a=mrqMBcI-0D1qHg4J2bQ&s=19",
      );
      expect(story.sourceUrl).toBe("https://x.com/illscience/status/2129966778709418122");
      expect(story.wordCount).toBeGreaterThan(0);
    });
  });

  test("maps the official API article payload into a Story", async () => {
    let requestedUrl = "";
    let requestedInit: RequestInit | undefined;
    const fetchImpl: typeof fetch = vi.fn(async (input, init) => {
      requestedUrl = String(input);
      requestedInit = init;
      return new Response(JSON.stringify({
        data: {
          author_id: "112321452",
          article: {
            cover_media: "3_2076946366647971840",
            plain_text: `${FIRST_SENTENCE}\n\nA middle paragraph.\n\n${LAST_SENTENCE}`,
            preview_text: FIRST_SENTENCE,
            title: TITLE,
          },
        },
        includes: {
          media: [{
            media_key: "3_2076946366647971840",
            type: "photo",
            url: "https://pbs.twimg.com/media/HNLLt2GXMAAAPF0.jpg",
          }],
          users: [{
            id: "112321452",
            name: "Demis Hassabis",
            username: "demishassabis",
          }],
        },
      }), { status: 200 });
    });

    const story = await extractXArticleFromUrl(ARTICLE_URL, {
      bearerToken: "test-bearer-token",
      fetchImpl,
      now: () => new Date("2026-07-14T20:00:00.000Z"),
    });

    expect(story).toMatchObject({
      sourceUrl: ARTICLE_URL,
      title: TITLE,
      author: "Demis Hassabis",
      tagline: FIRST_SENTENCE,
      heroImageOriginalUrl: "https://pbs.twimg.com/media/HNLLt2GXMAAAPF0.jpg",
      contentBlocks: [
        { type: "paragraph", text: FIRST_SENTENCE },
        { type: "paragraph", text: "A middle paragraph." },
        { type: "paragraph", text: LAST_SENTENCE },
      ],
      extractedAt: "2026-07-14T20:00:00.000Z",
    });
    expect(story.text.startsWith(FIRST_SENTENCE)).toBe(true);
    expect(story.text.endsWith(LAST_SENTENCE)).toBe(true);
    expect(story.wordCount).toBe(story.text.split(/\s+/).length);
    expect(story.characterCount).toBe(story.text.length);

    expect(requestedUrl).toContain("/2/tweets/2076957440109625718");
    expect(requestedUrl).toContain("tweet.fields=article");
    expect(requestedUrl).toContain("author_id");
    expect(requestedUrl).toContain("user.fields=name%2Cusername");
    expect(new Headers(requestedInit?.headers).get("authorization")).toBe("Bearer test-bearer-token");
  });

  test("falls back to the X handle when the display name is absent", async () => {
    const story = await extractXArticleFromUrl(ARTICLE_URL, {
      bearerToken: "test-bearer-token",
      fetchImpl: async () => new Response(JSON.stringify({
        data: {
          author_id: "112321452",
          article: { title: TITLE, plain_text: FIRST_SENTENCE },
        },
        includes: {
          users: [{ id: "112321452", username: "demishassabis" }],
        },
      }), { status: 200 }),
    });

    expect(story.author).toBe("@demishassabis");
  });

  test("requires the bearer token", async () => {
    await expect(
      extractXArticleFromUrl(ARTICLE_URL, { bearerToken: "" }),
    ).rejects.toThrow("X_API_BEARER_TOKEN is required");
  });

  test("rejects ordinary X posts without an Article", async () => {
    await expect(
      extractXArticleFromUrl(ARTICLE_URL, {
        bearerToken: "test-bearer-token",
        fetchImpl: async () => new Response(
          JSON.stringify({ data: { id: "2076957440109625718" } }),
          { status: 200 },
        ),
      }),
    ).rejects.toThrow("does not contain an Article");
  });

  test("returns actionable authentication and rate-limit errors", async () => {
    await expect(
      extractXArticleFromUrl(ARTICLE_URL, {
        bearerToken: "bad-token",
        fetchImpl: async () => new Response("", { status: 401 }),
      }),
    ).rejects.toThrow("X API authentication failed");
    await expect(
      extractXArticleFromUrl(ARTICLE_URL, {
        bearerToken: "test-bearer-token",
        fetchImpl: async () => new Response("", { status: 429 }),
      }),
    ).rejects.toThrow("X API rate limit exceeded");
  });

  test("an X API fetch past its 15s budget rejects with the timeout", async () => {
    const timeout = expectTimeoutBudget(15_000);
    await expect(
      extractXArticleFromUrl(ARTICLE_URL, { bearerToken: "test-bearer-token", fetchImpl: timeout.fetch }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
    timeout.verify();
  });
});
