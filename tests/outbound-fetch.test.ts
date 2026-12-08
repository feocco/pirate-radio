import { describe, expect, test } from "vitest";
import { collectOutboundFetchIssues, outboundFetchIssues } from "../src/checks/outboundFetch.js";

describe("outbound fetch timeouts", () => {
  test("src and scripts pass AbortSignal.timeout on outbound fetch", () => {
    expect(collectOutboundFetchIssues()).toEqual([]);
  });

  test("the feed fetch before 5981f42 is rejected", () => {
    const historical = `
      const response = await fetch(feed.url, {
        headers: {
          accept: "application/rss+xml, application/xml, text/xml",
          "user-agent": "pirate-radio/0.1",
        },
      });
    `;
    const issues = outboundFetchIssues("src/feed.ts", historical);
    expect(issues.map((issue) => issue.message).join("\n")).toContain("AbortSignal.timeout");
  });

  test("the GitHub fetch added in 8430f21 is rejected until it has a timeout", () => {
    const historical = `
      const response = await fetch(\`https://api.github.com\${path}\`, {
        headers: { Authorization: "Bearer redacted" },
      });
    `;
    const issues = outboundFetchIssues("scripts/ci/publish-gate.mjs", historical);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toContain("AbortSignal.timeout");
  });
});
