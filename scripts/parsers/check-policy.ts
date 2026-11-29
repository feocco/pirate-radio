import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isFirstPartyArticleHost } from "../../src/backlog.js";
import {
  ciWorkflowIssues,
  containerWorkflowIssues,
  generatedParserDiffIssues,
  parserModuleIssues,
  runtimeHotLoadIssues,
  unpinnedActionIssues,
  workflowAutoMergeIssues,
  type PolicyIssue,
} from "../../src/parsers/policy.js";
import { compileDomainFiles, renderCompiledRegistry } from "../../src/parsers/registry.js";
import { readDomainFiles } from "./generate-registry.js";

const domainsDir = join("src", "parsers", "domains");
const registryPath = join("src", "parsers", "generated", "registry.ts");
const ciPath = ".github/workflows/ci.yml";
const containerPath = ".github/workflows/container.yml";

export function collectPolicyIssues(changedPaths?: readonly string[]): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  const compiled = compileDomainFiles(readDomainFiles(domainsDir), isFirstPartyArticleHost);
  issues.push(...compiled.issues);
  if (compiled.issues.length === 0) {
    const actual = readFileSync(registryPath, "utf8");
    const expected = renderCompiledRegistry(compiled.specs);
    if (actual !== expected) {
      issues.push({
        path: registryPath,
        message: "registry must match the generator output for the domain files",
      });
    }
  }

  const sources = walkTs("src");
  issues.push(...runtimeHotLoadIssues(sources));
  issues.push(...parserModuleIssues(sources));

  if (changedPaths) issues.push(...generatedParserDiffIssues(changedPaths));

  for (const file of [ciPath, containerPath]) {
    const text = readFileSync(file, "utf8");
    issues.push(...unpinnedActionIssues(text, file));
    issues.push(...workflowAutoMergeIssues(text, file));
  }
  issues.push(...ciWorkflowIssues(readFileSync(ciPath, "utf8")));
  issues.push(...containerWorkflowIssues(readFileSync(containerPath, "utf8")));
  return issues;
}

function walkTs(dir: string): Array<{ path: string; text: string }> {
  const files: Array<{ path: string; text: string }> = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      files.push(...walkTs(path));
      continue;
    }
    if (path.endsWith(".ts")) files.push({ path, text: readFileSync(path, "utf8") });
  }
  return files;
}

function changedPathsFromEnv(): string[] | undefined {
  const base = process.env.PARSER_POLICY_BASE?.trim();
  if (!base || /^0+$/.test(base)) return undefined;
  try {
    const output = execFileSync("git", ["diff", "--name-only", "--diff-filter=ACDMRTUXB", `${base}...HEAD`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return output.split("\n").map((line) => line.trim()).filter(Boolean);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "git diff failed";
    throw new Error(`parser policy could not read the diff against ${base}: ${detail}`);
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  try {
    const issues = collectPolicyIssues(changedPathsFromEnv());
    if (issues.length > 0) {
      console.error(issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"));
      process.exit(1);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
