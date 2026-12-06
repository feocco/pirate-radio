import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface DirectJsonWriteIssue {
  path: string;
  line: number;
  message: string;
}

const JSON_WRITE = "Replace this JSON writeFile with writeJsonAtomic from src/atomicWrite.ts so a reader never observes a partial file.";
const TEMP_COPY = "Replace this hand-rolled temporary file with writeJsonAtomic or writeBytesAtomic from src/atomicWrite.ts. Copies drifted, and a pid-only temporary path is shared by two writers in one process.";

export function directJsonWriteIssues(path: string, text: string): DirectJsonWriteIssue[] {
  const issues: DirectJsonWriteIssue[] = [];
  if (!path.endsWith("src/atomicWrite.ts") && text.includes(tempSuffix())) {
    issues.push({ path, line: lineOf(text, text.indexOf(tempSuffix())), message: TEMP_COPY });
  }
  const call = /\bwriteFile(?:Sync)?\s*\(/g;
  for (const match of text.matchAll(call)) {
    const index = match.index ?? 0;
    const span = callSpan(text, index + match[0].length - 1);
    if (!span.includes("JSON.stringify") && !/\.json["'`]/.test(span)) continue;
    issues.push({ path, line: lineOf(text, index), message: JSON_WRITE });
  }
  return issues;
}

export function collectDirectJsonWriteIssues(root = "src"): DirectJsonWriteIssue[] {
  return walk(root).flatMap(({ path, text }) => directJsonWriteIssues(path, text));
}

function tempSuffix(): string {
  return [".", "tmp"].join("");
}

function walk(dir: string): Array<{ path: string; text: string }> {
  const files: Array<{ path: string; text: string }> = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "checks") continue;
      files.push(...walk(path));
      continue;
    }
    if (path.endsWith(".ts")) files.push({ path, text: readFileSync(path, "utf8") });
  }
  return files;
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

function callSpan(text: string, openParen: number): string {
  let depth = 0;
  let quote: "'" | "\"" | "`" | null = null;
  for (let i = openParen; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === "\\") {
        i += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === "\"" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(openParen, i + 1);
    }
  }
  return text.slice(openParen);
}
