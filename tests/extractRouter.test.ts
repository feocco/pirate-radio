import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PirateWiresAuthRequiredError, extractStoryFromUrl } from "../src/browser.js";
import { validateArticleUrl } from "../src/backlog.js";
import type { CloudAgentFactory } from "../src/cloudExtract.js";

const browser = vi.hoisted(() => ({
  html: "<html><head><title>Members</title></head><body><article><p>Full member essay.</p></article></body></html>",
  pageText: "My Account",
}));

vi.mock("playwright", () => ({
  chromium: {
    launchPersistentContext: vi.fn(async () => ({
      pages: () => [
        {
          goto: async () => undefined,
          content: async () => browser.html,
          locator: () => ({ textContent: async () => browser.pageText }),
        },
      ],
      close: async () => undefined,
    })),
  },
}));

const CLOUD_TITLE = "Cloud Story";
const CLOUD_TEXT = "Extracted by the cloud agent.";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  browser.html = "<html><head><title>Members</title></head><body><article><p>Full member essay.</p></article></body></html>";
  browser.pageText = "My Account";
});

describe("extractor router", () => {
  test("X non-status links reach cloud extract under one x.com slug", async () => {
    const articleId = "2076946210397552640";
    const fetchImpl = vi.fn(async () => {
      throw new Error("X API should not be called");
    });
    vi.stubGlobal("fetch", fetchImpl);
    vi.stubEnv("X_API_BEARER_TOKEN", "test-token");

    const shapes = [
      `https://x.com/i/article/${articleId}?s=19`,
      `https://www.x.com/i/article/${articleId}?a=track&s=19`,
      `https://mobile.x.com/i/article/${articleId}?si=abc&s=19`,
      `https://twitter.com/i/article/${articleId}?t=12`,
      `https://www.twitter.com/i/article/${articleId}`,
      `https://mobile.twitter.com/i/article/${articleId}?s=19&t=1&si=abc`,
    ];
    const slugs: string[] = [];
    for (const shape of shapes) {
      const validation = await validateArticleUrl(shape);
      expect(validation.ok, shape).toBe(true);
      if (validation.ok) slugs.push(validation.slug);
    }
    expect(new Set(slugs)).toEqual(new Set([`x-com-${articleId}`]));

    await expectCloud(
      `https://www.x.com/i/article/${articleId}?a=track&s=19`,
      `https://www.x.com/i/article/${articleId}`,
    );
    await expectCloud(
      `https://mobile.twitter.com/i/web/status/${articleId}?t=1`,
      `https://mobile.twitter.com/i/web/status/${articleId}`,
    );
    await expectCloud(
      "https://twitter.com/demishassabis/article/frontier-notes?utm_source=share",
      "https://twitter.com/demishassabis/article/frontier-notes",
    );
    const mobileArticle = await validateArticleUrl("https://mobile.x.com/demishassabis/article/frontier-notes");
    const twitterArticle = await validateArticleUrl("https://twitter.com/demishassabis/article/frontier-notes?si=abc");
    expect(mobileArticle.ok && twitterArticle.ok).toBe(true);
    if (mobileArticle.ok && twitterArticle.ok) {
      expect(mobileArticle.slug).toBe("x-com-frontier-notes");
      expect(twitterArticle.slug).toBe(mobileArticle.slug);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("an X API failure or an empty Article reaches cloud extract", async () => {
    const statusUrl = "https://x.com/demishassabis/status/2076957440109625718?s=20";
    const canonical = "https://x.com/demishassabis/status/2076957440109625718";
    vi.stubEnv("X_API_BEARER_TOKEN", "test-token");

    const failure = vi.fn<typeof fetch>(async () => new Response("unavailable", { status: 500, statusText: "Error" }));
    vi.stubGlobal("fetch", failure);
    await expectCloud(statusUrl, canonical);
    expect(String(failure.mock.calls[0]?.[0])).toContain("https://api.x.com/2/tweets/2076957440109625718");

    const empty = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      data: { article: { title: "Untitled", plain_text: "   " } },
    }), { status: 200 }));
    vi.stubGlobal("fetch", empty);
    await expectCloud(statusUrl, canonical);
    expect(String(empty.mock.calls[0]?.[0])).toContain("https://api.x.com/2/tweets/2076957440109625718");

    const filled = vi.fn(async () => new Response(JSON.stringify({
      data: { article: { title: "From the API", plain_text: "The article body." } },
    }), { status: 200 }));
    vi.stubGlobal("fetch", filled);
    const direct = recordingAgent();
    const story = await extractStoryFromUrl(statusUrl, { apiKey: "crsr_test", createAgent: direct.createAgent });
    expect(story.title).toBe("From the API");
    expect(direct.createAgent).not.toHaveBeenCalled();
  });

  test("Substack, Pirate Wires, and Hyperdimensional links without /p/ reach cloud extract", async () => {
    browser.html = articleHtml("Not cloud");
    browser.pageText = "My Account and the full essay";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(articleHtml("Not cloud"), { status: 200 })));
    const links = [
      "https://foo.substack.com/about",
      "https://www.piratewires.com/about",
      "https://www.hyperdimensional.co/archive",
    ];
    for (const link of links) {
      await expectCloud(link, link);
    }
  });

  test("a Substack fetch or parse failure reaches cloud extract", async () => {
    const articleUrl = "https://foo.substack.com/p/harbor";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(articleHtml("Harbor"), { status: 200 })));
    const parsed = recordingAgent();
    const story = await extractStoryFromUrl(articleUrl, { apiKey: "crsr_test", createAgent: parsed.createAgent });
    expect(story.title).toBe("Harbor");
    expect(parsed.createAgent).not.toHaveBeenCalled();

    const failed = vi.fn<typeof fetch>(async () => new Response("nope", { status: 502, statusText: "Bad Gateway" }));
    vi.stubGlobal("fetch", failed);
    await expectCloud(articleUrl, articleUrl);
    expect(String(failed.mock.calls[0]?.[0])).toBe(articleUrl);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html><body>no title</body></html>", { status: 200 })));
    await expectCloud("https://www.hyperdimensional.co/p/missing-title", "https://www.hyperdimensional.co/p/missing-title");
  });

  test("a link without a scheme reaches cloud extract", async () => {
    await expectCloud(
      "notes.example/essay/pacing",
      "https://notes.example/essay/pacing",
    );
    await expect(validateArticleUrl("not a url")).resolves.toEqual({
      ok: false,
      error: "Enter a valid URL.",
    });
  });

  test("an i/article URL with Android tracking extracts and slugs like the bare URL", async () => {
    const bare = "https://x.com/i/article/2076946210397552640";
    const tracked = `${bare}?a=mrqMBcI-0D1qHg4J2bQ&s=19`;
    const bareValidation = await validateArticleUrl(bare);
    const trackedValidation = await validateArticleUrl(tracked);
    expect(trackedValidation).toEqual(bareValidation);
    expect(bareValidation).toMatchObject({
      ok: true,
      url: bare,
      slug: "x-com-2076946210397552640",
    });
    await expectCloud(tracked, bare);
  });

  test("cloud extract keeps the query string and drops tracking params", async () => {
    const source = "https://notes.example/essay/pacing?ref=newsletter&a=track&s=19&t=2&si=abc&utm_source=x&utm_campaign=fall&triedRedirect=true&via=joe";
    const kept = "https://notes.example/essay/pacing?ref=newsletter&via=joe";
    const validation = await validateArticleUrl(source);
    expect(validation).toMatchObject({ ok: true, url: kept, sourceType: "cloud-extract" });
    await expectCloud(source, kept);
  });

  test("an open.substack resolve failure reaches cloud extract", async () => {
    const source = "https://open.substack.com/pub/hyperdimensional/p/story?ref=1&utm_source=share";
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("redirect failed");
    }));
    await expectCloud(source, "https://open.substack.com/pub/hyperdimensional/p/story?ref=1");
  });

  test("an http link on an unknown host reaches cloud extract", async () => {
    const source = "http://notes.example/essay/pacing?ref=1";
    await expectCloud(source, source);
    await expect(validateArticleUrl("https://notes.example")).resolves.toEqual({
      ok: false,
      error: "Enter an article URL with a path.",
    });
    await expect(validateArticleUrl("https://www.piratewires.com/")).resolves.toEqual({
      ok: false,
      error: "Enter an article URL with a path.",
    });
  });

  test("an X post with no Article reaches cloud extract", async () => {
    const statusUrl = "https://mobile.twitter.com/demishassabis/status/2076957440109625718?s=20";
    const canonical = "https://x.com/demishassabis/status/2076957440109625718";
    vi.stubEnv("X_API_BEARER_TOKEN", "test-token");
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      data: { id: "2076957440109625718" },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    await expectCloud(statusUrl, canonical);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain("/2/tweets/2076957440109625718");
  });

  test("a Pirate Wires login failure fails closed", async () => {
    browser.html = articleHtml("Preview");
    browser.pageText = "Gift a subscription";
    const agent = recordingAgent();
    await expect(extractStoryFromUrl("https://www.piratewires.com/p/members", {
      apiKey: "crsr_test",
      createAgent: agent.createAgent,
    })).rejects.toBeInstanceOf(PirateWiresAuthRequiredError);
    expect(agent.createAgent).not.toHaveBeenCalled();

    browser.pageText = "Library My Account";
    const signedIn = recordingAgent();
    const story = await extractStoryFromUrl("https://www.piratewires.com/p/members", {
      apiKey: "crsr_test",
      createAgent: signedIn.createAgent,
    });
    expect(story.title).toBe("Preview");
    expect(signedIn.createAgent).not.toHaveBeenCalled();
  });
});

function articleHtml(title: string): string {
  return `<html><head><title>${title}</title></head><body><article><p>The essay body stays.</p></article></body></html>`;
}

function recordingAgent(): { createAgent: CloudAgentFactory; prompts: string[] } {
  const prompts: string[] = [];
  const createAgent: CloudAgentFactory = vi.fn(async () => ({
    send: vi.fn(async (message: string) => {
      prompts.push(message);
      return { wait: async () => ({ status: "finished" as const }) };
    }),
    listArtifacts: async () => [{ path: "artifacts/story.json" }],
    downloadArtifact: async () => new Uint8Array(Buffer.from(JSON.stringify({
      title: CLOUD_TITLE,
      text: CLOUD_TEXT,
      extractedAt: "2026-12-08T00:00:00.000Z",
    }))),
    close: vi.fn(),
  }));
  return { createAgent, prompts };
}

async function expectCloud(url: string, urlInPrompt: string): Promise<void> {
  const agent = recordingAgent();
  const story = await extractStoryFromUrl(url, { apiKey: "crsr_test", createAgent: agent.createAgent });
  expect(story).toMatchObject({ title: CLOUD_TITLE, text: CLOUD_TEXT });
  expect(agent.prompts.some((prompt) => prompt.includes(`URL: ${urlInPrompt}`))).toBe(true);
  expect(agent.createAgent).toHaveBeenCalledTimes(1);
}
