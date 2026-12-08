import { describe, expect, test, vi } from "vitest";
import {
  PirateWiresAuthRequiredError,
  canonicalPirateWiresUrl,
  extractStoryFromUrl,
  profileDirFromEnv,
  validatePirateWiresAccess,
} from "../src/browser.js";
import type { CloudAgentFactory } from "../src/cloudExtract.js";
import { expectTimeoutBudget } from "./support/timeouts.js";

describe("browser extraction URLs", () => {
  test("normalizes Substack feed URLs to Pirate Wires article pages", () => {
    expect(
      canonicalPirateWiresUrl("https://piratewires.substack.com/p/inside-microns-attempts-to-reindustrialize"),
    ).toBe("https://www.piratewires.com/p/inside-microns-attempts-to-reindustrialize");
  });

  test("leaves Pirate Wires URLs unchanged", () => {
    expect(canonicalPirateWiresUrl("https://www.piratewires.com/p/what-happened-to-medium")).toBe(
      "https://www.piratewires.com/p/what-happened-to-medium",
    );
  });

  test("allows the Playwright profile path to be configured for Docker", () => {
    expect(profileDirFromEnv({ PWR_PROFILE_DIR: "/data/playwright-profile" })).toBe(
      "/data/playwright-profile",
    );
    expect(profileDirFromEnv({})).toBe(".playwright-profile");
  });

  test("rejects public preview pages before returning truncated article text", () => {
    expect(() =>
      validatePirateWiresAccess({
        pageText: "Pirate Wires Technology Gift a Sub",
        articleWordCount: 362,
        profileDir: "/data/playwright-profile",
      }),
    ).toThrow(PirateWiresAuthRequiredError);
  });

  test("accepts logged-in pages with full article access", () => {
    expect(() =>
      validatePirateWiresAccess({
        pageText: "Pirate Wires Technology My Account",
        articleWordCount: 2017,
        profileDir: "/data/playwright-profile",
      }),
    ).not.toThrow();
  });

  test("a public article fetch past its 30s budget falls through to cloud extract", async () => {
    const timeout = expectTimeoutBudget(30_000, { globalFetch: true });
    const createAgent: CloudAgentFactory = vi.fn(async () => ({
      send: async () => ({ wait: async () => ({ status: "finished" as const }) }),
      listArtifacts: async () => [{ path: "artifacts/story.json" }],
      downloadArtifact: async () => new Uint8Array(Buffer.from(JSON.stringify({
        title: "Cloud Story",
        text: "Extracted after the public fetch timed out.",
        extractedAt: "2026-12-08T00:00:00.000Z",
      }))),
      close: vi.fn(),
    }));
    const story = await extractStoryFromUrl("https://www.hyperdimensional.co/p/public-piece", {
      apiKey: "crsr_test",
      createAgent,
    });
    expect(story.title).toBe("Cloud Story");
    expect(createAgent).toHaveBeenCalledTimes(1);
    timeout.verify();
  });
});
