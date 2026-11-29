import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";
import { hostAdapterCloudOptions } from "../src/cloudExtract.js";
import {
  ciWorkflowIssues,
  containerWorkflowIssues,
  generatedParserDiffIssues,
  GENERATION_DENIED_ENV,
  generationCloudIssues,
  parserModuleIssues,
  REQUIRED_CI_JOBS,
  runtimeHotLoadIssues,
  unpinnedActionIssues,
  workflowAutoMergeIssues,
} from "../src/parsers/policy.js";
import { parseParserSpec } from "../src/parsers/spec.js";
import { collectPolicyIssues } from "../scripts/parsers/check-policy.js";

const passed = REQUIRED_CI_JOBS.map((name) => ({ name, conclusion: "success" }));

function specWith(cleanupValue: string) {
  return {
    schema: "pirate-radio/parser-spec@1",
    id: "harbor",
    displayName: "Harbor",
    hosts: ["harbor.example"],
    title: { from: [{ select: "h1" }] },
    body: {
      root: "article",
      blocks: [{ select: "p", as: "paragraph" }],
      cleanup: [{ op: "stripPrefix", value: cleanupValue }],
    },
  };
}

function walkTs(dir: string): Array<{ path: string; text: string }> {
  const files: Array<{ path: string; text: string }> = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...walkTs(path));
    else if (path.endsWith(".ts")) files.push({ path, text: readFileSync(path, "utf8") });
  }
  return files;
}

describe("parser policy", () => {
  test("rejects executable text in a parser spec", () => {
    expect(() => parseParserSpec(specWith("eval(steal)"))).toThrow(/executable code \(eval\)/);
    expect(() => parseParserSpec(specWith("new Function('return 1')"))).toThrow(/executable code \(Function\)/);
    expect(() => parseParserSpec(specWith("import('./payload.js')"))).toThrow(/dynamic import/);
    expect(() => parseParserSpec(specWith("require('node:fs')"))).toThrow(/require/);
    expect(() => parseParserSpec(specWith("fetch('https://evil.example')"))).toThrow(/fetch/);
    expect(() => parseParserSpec({ ...specWith("By "), code: "process.env.XAI_API_KEY" })).toThrow(/unknown key "code"/);
    expect(parseParserSpec(specWith("By ")).id).toBe("harbor");
  });

  test("a generated parser diff cannot change any other file", () => {
    const parser = "src/parsers/domains/harbor/parser.json";
    const criteria = "src/parsers/domains/harbor/criteria.json";
    const fixture = `src/parsers/domains/harbor/fixtures/${"ab".repeat(32)}.html`;
    const registry = "src/parsers/generated/registry.ts";
    expect(generatedParserDiffIssues([parser, criteria, fixture, registry])).toEqual([]);
    expect(generatedParserDiffIssues(["src/server.ts", "README.md"])).toEqual([]);
    expect(generatedParserDiffIssues(["src/parsers/domains/first-things/criteria.json", "docs/architecture.md"])).toEqual([]);
    expect(generatedParserDiffIssues([parser, "src/server.ts"])).toEqual([
      {
        path: "src/server.ts",
        message:
          "a generated parser pull request may only change parser.json, criteria.json, fixtures/<sha256>.html, and src/parsers/generated/registry.ts",
      },
    ]);
    expect(generatedParserDiffIssues([parser, "src/parsers/policy.ts"])[0]?.path).toBe("src/parsers/policy.ts");
    expect(generatedParserDiffIssues([parser, "src/parsers/domains/harbor/parser.js"])[0]?.path).toBe(
      "src/parsers/domains/harbor/parser.js",
    );
  });

  test("the service does not load parser files, and parser modules stay declarative", () => {
    const sources = walkTs("src");
    expect(runtimeHotLoadIssues(sources)).toEqual([]);
    expect(parserModuleIssues(sources)).toEqual([]);
    expect(existsSync("src/parsers/domains/first-things/parser.json")).toBe(false);
    expect(readdirSync("src/parsers/domains/first-things").sort()).toEqual(["criteria.json", "fixtures"]);
  });

  test("the generation agent opens a reviewable pull request without runtime secrets", () => {
    const cloud = hostAdapterCloudOptions();
    expect(cloud.autoCreatePR).toBe(true);
    expect(cloud.skipReviewerRequest).toBe(false);
    expect(cloud.envVars).toBeUndefined();
    expect(generationCloudIssues(cloud)).toEqual([]);
    for (const name of GENERATION_DENIED_ENV) {
      expect(generationCloudIssues({ ...cloud, envVars: { [name]: "value" } })[0]?.path).toBe(`cloud.envVars.${name}`);
    }
    expect(generationCloudIssues({ ...cloud, envVars: { CURSOR_API_KEY: "crsr_test" } })[0]?.message).toContain(
      "runtime secrets",
    );
    expect(generationCloudIssues({ ...cloud, skipReviewerRequest: true })[0]?.path).toBe("cloud.skipReviewerRequest");
    const { autoCreatePR, ...withoutPullRequest } = cloud;
    expect(autoCreatePR).toBe(true);
    expect(generationCloudIssues(withoutPullRequest)[0]?.path).toBe("cloud.autoCreatePR");
  });

  test("CI runs the four checks and publish waits for them", () => {
    const workflows = existsSync(".github/workflows/ci.yml") && existsSync(".github/workflows/container.yml");
    if (!workflows) return;

    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const container = readFileSync(".github/workflows/container.yml", "utf8");
    expect(unpinnedActionIssues(ci, ".github/workflows/ci.yml")).toEqual([]);
    expect(unpinnedActionIssues(container, ".github/workflows/container.yml")).toEqual([]);
    expect(unpinnedActionIssues("      - uses: actions/checkout@v5\n", "ci.yml")).toEqual([
      {
        path: "ci.yml:1",
        message: "pin actions/checkout@v5 to a full commit SHA with a version comment",
      },
    ]);
    expect(workflowAutoMergeIssues(ci, ".github/workflows/ci.yml")).toEqual([]);
    expect(workflowAutoMergeIssues(container, ".github/workflows/container.yml")).toEqual([]);
    expect(workflowAutoMergeIssues("run: gh pr merge --auto\n", "container.yml")[0]?.message).toContain("must not merge");
    expect(ciWorkflowIssues(ci)).toEqual([]);
    expect(containerWorkflowIssues(container)).toEqual([]);
    expect(collectPolicyIssues()).toEqual([]);
  });
});

describe("image publish gate", () => {
  test("publishes only when test, qa, and image succeeded", async () => {
    const gate = (await import(pathToFileURL(join(process.cwd(), "scripts/ci/publish-gate.mjs")).href)) as {
      REQUIRED_CI_JOBS: string[];
      decidePublish: (input: {
        eventName: string;
        triggerEvent?: string;
        headBranch?: string;
        conclusion?: string | null;
        jobs: Array<{ name: string; conclusion: string | null }>;
      }) => { ok: true } | { ok: false; reason: string };
    };
    expect(gate.REQUIRED_CI_JOBS).toEqual([...REQUIRED_CI_JOBS]);

    expect(
      gate.decidePublish({
        eventName: "workflow_run",
        triggerEvent: "push",
        headBranch: "main",
        conclusion: "success",
        jobs: passed,
      }),
    ).toEqual({ ok: true });
    expect(
      gate.decidePublish({
        eventName: "workflow_dispatch",
        headBranch: "feature",
        conclusion: "success",
        jobs: passed,
      }).ok,
    ).toBe(true);

    const skippedQa = gate.decidePublish({
      eventName: "workflow_run",
      triggerEvent: "push",
      headBranch: "main",
      conclusion: "success",
      jobs: [
        { name: "test", conclusion: "success" },
        { name: "qa", conclusion: "skipped" },
        { name: "image", conclusion: "success" },
      ],
    });
    expect(skippedQa).toEqual({ ok: false, reason: "CI job qa did not succeed" });

    const missingImage = gate.decidePublish({
      eventName: "workflow_dispatch",
      conclusion: "success",
      jobs: passed.filter((job) => job.name !== "image"),
    });
    expect(missingImage).toEqual({ ok: false, reason: "CI job image did not run" });

    const pullRequest = gate.decidePublish({
      eventName: "workflow_run",
      triggerEvent: "pull_request",
      headBranch: "main",
      conclusion: "success",
      jobs: passed,
    });
    expect(pullRequest).toEqual({ ok: false, reason: "image publish follows a push to main" });

    const failed = gate.decidePublish({
      eventName: "workflow_dispatch",
      conclusion: "failure",
      jobs: passed,
    });
    expect(failed.ok).toBe(false);
  });
});

describe("parser policy command", () => {
  test("the committed tree passes when the workflows are present", () => {
    if (!existsSync(".github/workflows/ci.yml")) return;
    expect(() =>
      execFileSync(join("node_modules", ".bin", "tsx"), ["scripts/parsers/check-policy.ts"], {
        stdio: "pipe",
        env: { ...process.env, PARSER_POLICY_BASE: "" },
      }),
    ).not.toThrow();
  });
});
