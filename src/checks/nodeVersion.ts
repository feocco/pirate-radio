import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface NodeVersionIssue {
  path: string;
  line: number;
  message: string;
}

const SOURCE = ".nvmrc";

export function readNodeVersion(root = process.cwd()): string {
  const path = join(root, SOURCE);
  if (!existsSync(path)) {
    throw new Error(`Node version is missing. Write it in ${SOURCE}. CI reads it with node-version-file: ${SOURCE}.`);
  }
  const version = readFileSync(path, "utf8").trim();
  if (!/^\d+(?:\.\d+){0,2}$/.test(version)) {
    throw new Error(`${SOURCE} must be one Node version, such as 22 or 22.24.0.`);
  }
  return version;
}

export function nodeVersionIssues(path: string, text: string, version: string): NodeVersionIssue[] {
  const normalized = path.replaceAll("\\", "/");
  if (normalized === SOURCE || normalized.endsWith(`/${SOURCE}`)) return [];
  const issues: NodeVersionIssue[] = [];
  if (normalized.endsWith(".yml") || normalized.endsWith(".yaml")) {
    for (const block of setupNodeBlocks(text)) {
      if (/node-version-file:\s*['"]?(?:\.\/)?\.nvmrc['"]?\s*(?:#.*)?$/m.test(block.block)) continue;
      issues.push({
        path,
        line: block.line,
        message: `This setup-node step does not read ${SOURCE}. Set node-version-file: ${SOURCE}.`,
      });
    }
    for (const match of text.matchAll(/(^|\n)([ \t]*node-version\s*:\s*)([^\n#]+)/g)) {
      const found = (match[3] ?? "").trim();
      const at = (match.index ?? 0) + (match[1]?.length ?? 0);
      issues.push({ path, line: lineOf(text, at), message: copyMessage(version, found) });
    }
  }
  if (normalized === "Dockerfile" || normalized.endsWith("/Dockerfile")) {
    for (const match of text.matchAll(/^FROM\s+node:([^\s@]+)/gm)) {
      issues.push({ path, line: lineOf(text, match.index ?? 0), message: copyMessage(version, match[1] ?? "") });
    }
    for (const match of text.matchAll(/\bnode\s+-v\b[\s\S]{0,80}?["']v?(\d+(?:\.\d+){0,2})["']/g)) {
      issues.push({ path, line: lineOf(text, match.index ?? 0), message: copyMessage(version, match[1] ?? "") });
    }
    for (const match of text.matchAll(/\bNODE_VERSION\s*[:=]\s*["']?v?(\d+(?:\.\d+){0,2})/g)) {
      issues.push({ path, line: lineOf(text, match.index ?? 0), message: copyMessage(version, match[1] ?? "") });
    }
  }
  if (normalized === "package.json") {
    let enginesNode: unknown;
    try {
      enginesNode = (JSON.parse(text) as { engines?: { node?: unknown } }).engines?.node;
    } catch {
      issues.push({ path, line: 1, message: "package.json is not valid JSON, so the Node version check cannot read engines." });
      return issues;
    }
    if (typeof enginesNode === "string" && enginesNode.trim()) {
      const at = text.search(/"engines"\s*:/);
      issues.push({ path, line: lineOf(text, Math.max(at, 0)), message: copyMessage(version, enginesNode.trim()) });
    }
  }
  return issues;
}

export function collectNodeVersionIssues(root = process.cwd()): NodeVersionIssue[] {
  const version = readNodeVersion(root);
  const ciPath = join(root, ".github/workflows/ci.yml");
  if (!existsSync(ciPath)) {
    return [{
      path: ".github/workflows/ci.yml",
      line: 1,
      message: `CI must read ${SOURCE} with node-version-file: ${SOURCE}. The workflow file is not in this tree.`,
    }];
  }
  const workflowDir = join(root, ".github/workflows");
  const files = readdirSync(workflowDir)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .map((name) => join(workflowDir, name));
  for (const name of ["Dockerfile", "package.json"]) {
    const path = join(root, name);
    if (existsSync(path)) files.push(path);
  }
  return files.flatMap((file) => nodeVersionIssues(relative(root, file), readFileSync(file, "utf8"), version));
}

function setupNodeBlocks(text: string): Array<{ line: number; block: string }> {
  const lines = text.split("\n");
  const blocks: Array<{ line: number; block: string }> = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index]?.includes("actions/setup-node")) continue;
    const chunk: string[] = [];
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (/^\s*- \w/.test(lines[cursor] ?? "")) break;
      chunk.push(lines[cursor] ?? "");
    }
    blocks.push({ line: index + 1, block: chunk.join("\n") });
  }
  return blocks;
}

function copyMessage(version: string, found: string): string {
  const token = found.match(/^v?(\d+(?:\.\d+){0,2})/)?.[1] ?? found;
  const relation = token === version ? "repeats" : "disagrees with";
  return `Node version is ${SOURCE} (${version}). This copy ${relation} it (${found}). Delete the copy. CI reads ${SOURCE} with node-version-file: ${SOURCE}.`;
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}
