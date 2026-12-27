import { describe, expect, test, vi } from "vitest";
import { classifyArticleTopic, labelArticleTopic, parseArticleTopic } from "../src/topic.js";

describe("article topics", () => {
  test("parses only the three shared labels", () => {
    expect(parseArticleTopic("Work")).toBe("work");
    expect(parseArticleTopic("industry")).toBe("industry");
    expect(parseArticleTopic("career")).toBeUndefined();
  });

  test("stores Other when the classifier has no key", async () => {
    await expect(classifyArticleTopic({ title: "Among the Agents" }, { apiKey: "" })).resolves.toBe("other");
  });

  test("reads a Grok label from chat completions", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "industry" } }],
    }), { status: 200 }));
    await expect(classifyArticleTopic(
      { title: "Inside Micron", text: "A chip market note." },
      { apiKey: "test-key", fetchImpl: fetchImpl as unknown as typeof fetch },
    )).resolves.toBe("industry");
    expect(fetchImpl).toHaveBeenCalledOnce();
    const init = fetchImpl.mock.calls.at(0)?.at(1) as RequestInit | undefined;
    expect(init?.method).toBe("POST");
    expect(String(init?.body)).toContain("grok-4.3");
  });

  test("falls back to Other when classification throws", async () => {
    await expect(labelArticleTopic({ title: "Notes" }, async () => {
      throw new Error("offline");
    })).resolves.toEqual({ topic: "other", topicSource: "grok" });
  });
});
