import { describe, expect, test } from "vitest";
import { collectNodeVersionIssues, nodeVersionIssues } from "../src/checks/nodeVersion.js";

const SECURITY_BUMP_DOCKERFILE = `FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS node

FROM mcr.microsoft.com/playwright:v1.60.0-noble@sha256:9bd26ad900bb5e0f4dee75839e957a89ae89c2b7ab1e76050e559790e946b948 AS build
COPY --from=node /usr/local/bin/node /usr/bin/node
RUN test "$(node -v)" = "v24.24.0"

FROM mcr.microsoft.com/playwright:v1.60.0-noble@sha256:9bd26ad900bb5e0f4dee75839e957a89ae89c2b7ab1e76050e559790e946b948
COPY --from=node /usr/local/bin/node /usr/bin/node
RUN test "$(node -v)" = "v24.24.0"
`;

describe("Node version source", () => {
  test("the repo has one written Node version", () => {
    expect(collectNodeVersionIssues()).toEqual([]);
  });

  test("the three Node 24.24.0 Dockerfile pins disagree with .nvmrc", () => {
    const issues = nodeVersionIssues("Dockerfile", SECURITY_BUMP_DOCKERFILE, "22");
    expect(issues).toHaveLength(3);
    expect(issues.map((issue) => issue.message).join("\n")).toContain(".nvmrc (22)");
    expect(issues.map((issue) => issue.message).join("\n")).toContain("24.24.0");
    expect(issues.map((issue) => issue.message).join("\n")).toContain("disagrees");
  });

  test("a workflow pin is rejected even when the number matches .nvmrc", () => {
    const previous = [
      "      - uses: actions/setup-node@a0853c24544627f65ddf259abe73b1d18a591444 # v5.0.0",
      "        with:",
      "          node-version: 22",
      "          cache: npm",
      "      - run: npm ci",
    ].join("\n");
    const issues = nodeVersionIssues(".github/workflows/ci.yml", previous, "22");
    expect(issues.map((issue) => issue.message).join("\n")).toContain("node-version-file: .nvmrc");
    expect(issues.map((issue) => issue.message).join("\n")).toContain("repeats");
  });

  test("setup-node reading .nvmrc is not a second pin", () => {
    const current = [
      "      - uses: actions/setup-node@a0853c24544627f65ddf259abe73b1d18a591444 # v5.0.0",
      "        with:",
      "          node-version-file: .nvmrc",
      "          cache: npm",
      "      - run: npm ci",
    ].join("\n");
    expect(nodeVersionIssues(".github/workflows/ci.yml", current, "22")).toEqual([]);
  });

  test("package.json engines.node is a second copy", () => {
    const issues = nodeVersionIssues("package.json", '{ "engines": { "node": "22" } }\n', "22");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toContain("repeats");
    expect(nodeVersionIssues("package.json", '{ "engines": { "node": "24.24.0" } }\n', "22")[0]?.message).toContain("disagrees");
  });
});
