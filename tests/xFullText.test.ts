import { afterEach, describe, expect, test, vi } from "vitest";
import { extractStoryFromUrl } from "../src/browser.js";
import { extractXArticleFromUrl } from "../src/xArticle.js";
import type { CloudAgentFactory } from "../src/cloudExtract.js";

const POST_URL = "https://x.com/ambricken/status/2132880941995413784";
const LINKED_URL = "https://claude.com/resources/articles/dont-let-infrastructure-slow-down-your-agent-build";
const OPENING = "A lot of my efforts last year focused on setting up our FDE org at Anthropic. As we've built out this motion, we've seen that the agent usually isn't what slows a project down \u2013 it's the infra around it.";
const TEASER_NOTE = `${OPENING}\n\nReflecting back to my time on team, I wrote up what to think about early on when building agents at enterprises: \n\nhttps://t.co/858KD4NzNq`;
const SAVED_STUB = `${OPENING}\n\nReflecting back to my time on team, I wrote up what to think about early on when building agents at enterprises:`;

const teaserPayload = {
  data: {
    author_id: "3052925073",
    id: "2132880941995413784",
    text: "A lot of my efforts last year focused on setting up our FDE org at Anthropic. As we've built out this motion, we've seen that the agent usually isn't what slows a project down \u2013 it's the infra around it.\n\nReflecting back to my time on team, I wrote up what to think about early on",
    note_tweet: {
      text: TEASER_NOTE,
      entities: {
        urls: [{
          display_url: "claude.com/resources/arti\u2026",
          expanded_url: LINKED_URL,
          url: "https://t.co/858KD4NzNq",
        }],
      },
    },
  },
  includes: { users: [{ id: "3052925073", name: "Alexander Bricken", username: "ambricken" }] },
};

const LONG_NOTE = Array.from({ length: 40 }, (_, i) => `Sentence ${i + 1} of a long post that keeps going past the preview.`).join(" ");

function longArticleText(): string {
  return Array.from({ length: 120 }, (_, i) => `Article sentence ${i + 1} explains one piece of the deployment.`).join(" ");
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("full-text X imports", () => {
  test("a long post without an Article keeps the full note_tweet text", async () => {
    const story = await extractXArticleFromUrl(POST_URL, {
      bearerToken: "test-bearer-token",
      fetchImpl: async () => new Response(JSON.stringify({
        data: {
          author_id: "3052925073",
          text: `${LONG_NOTE.slice(0, 270)}\u2026`,
          note_tweet: { text: LONG_NOTE },
        },
        includes: { users: [{ id: "3052925073", name: "Alexander Bricken" }] },
      }), { status: 200 }),
    });
    expect(story.text).toBe(LONG_NOTE);
    expect(story.wordCount).toBe(LONG_NOTE.split(/\s+/).length);
    expect(story.author).toBe("Alexander Bricken");
    expect(story.sourceUrl).toBe(POST_URL);
  });

  test("a short post that links an external article imports the linked article under the post URL", async () => {
    vi.stubEnv("X_API_BEARER_TOKEN", "test-token");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(teaserPayload), { status: 200 })));
    const article = cloudAgent("Don't let infrastructure slow down your agent build", longArticleText());
    const story = await extractStoryFromUrl(POST_URL, { apiKey: "crsr_test", createAgent: article.createAgent });
    expect(article.prompts.join("\n")).toContain(`URL: ${LINKED_URL}`);
    expect(story.sourceUrl).toBe(POST_URL);
    expect(story.title).toBe("Don't let infrastructure slow down your agent build");
    expect(story.wordCount).toBeGreaterThan(1000);
  });

  test("a linked article that extracts only a stub fails loudly instead of saving it", async () => {
    vi.stubEnv("X_API_BEARER_TOKEN", "test-token");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(teaserPayload), { status: 200 })));
    const stub = cloudAgent("Stub", SAVED_STUB);
    await expect(
      extractStoryFromUrl(POST_URL, { apiKey: "crsr_test", createAgent: stub.createAgent }),
    ).rejects.toThrow(/X import stopped/);
  });

  test("cloud extract fallback that saves only the X post opening fails loudly", async () => {
    vi.stubEnv("X_API_BEARER_TOKEN", "test-token");
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response("unavailable", { status: 500, statusText: "Error" });
      return new Response(JSON.stringify(teaserPayload), { status: 200 });
    }));
    const stub = cloudAgent(OPENING, SAVED_STUB);
    await expect(
      extractStoryFromUrl(POST_URL, { apiKey: "crsr_test", createAgent: stub.createAgent }),
    ).rejects.toThrow(/short post linking to/);
  });

  test("cloud extract fallback that saves a fraction of an X Article fails loudly", async () => {
    vi.stubEnv("X_API_BEARER_TOKEN", "test-token");
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response("unavailable", { status: 500, statusText: "Error" });
      return new Response(JSON.stringify({
        data: { article: { title: "Long article", plain_text: longArticleText() } },
      }), { status: 200 });
    }));
    const stub = cloudAgent("Long article", "Only the opening paragraph of the article.");
    await expect(
      extractStoryFromUrl(POST_URL, { apiKey: "crsr_test", createAgent: stub.createAgent }),
    ).rejects.toThrow(/X Article has/);
  });
});

function cloudAgent(title: string, text: string): { createAgent: CloudAgentFactory; prompts: string[] } {
  const prompts: string[] = [];
  const createAgent = vi.fn(async () => ({
    send: vi.fn(async (message: string) => {
      prompts.push(message);
      return { wait: async () => ({ status: "finished" as const }) };
    }),
    listArtifacts: async () => [{ path: "artifacts/story.json" }],
    downloadArtifact: async () => new Uint8Array(Buffer.from(JSON.stringify({
      title,
      text,
      extractedAt: "2026-12-26T14:00:00.000Z",
    }))),
    close: vi.fn(),
  }));
  return { createAgent: createAgent as unknown as CloudAgentFactory, prompts };
}
