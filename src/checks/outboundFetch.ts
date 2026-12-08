import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface OutboundFetchIssue {
  path: string;
  line: number;
  message: string;
}

const PAGE_SCRIPTS = new Set([
  "src/reader.ts",
  "src/addArticle.ts",
  "src/mediaPlayer.ts",
  "src/shareTarget.ts",
]);

const MISSING_TIMEOUT = "This outbound fetch has no AbortSignal.timeout. Add signal: AbortSignal.timeout(ms) on the call.";
const ABSOLUTE_PAGE_FETCH = "This page-script fetch uses an absolute http URL. Keep it on a same-origin path, or add signal: AbortSignal.timeout(ms).";

export function outboundFetchIssues(path: string, text: string): OutboundFetchIssue[] {
  const issues: OutboundFetchIssue[] = [];
  const normalized = path.replaceAll("\\", "/");
  const pattern = /\bfetch\s*\(/g;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    const previous = text[index - 1];
    if (previous === "\"" || previous === "'" || previous === "`") continue;
    const span = callSpan(text, index + match[0].length - 1);
    if (PAGE_SCRIPTS.has(normalized)) {
      if (/https?:\/\//.test(span) && !span.includes("AbortSignal.timeout")) {
        issues.push({ path, line: lineOf(text, index), message: ABSOLUTE_PAGE_FETCH });
      }
      continue;
    }
    if (span.includes("AbortSignal.timeout")) continue;
    issues.push({ path, line: lineOf(text, index), message: MISSING_TIMEOUT });
  }
  return issues;
}

export function collectOutboundFetchIssues(): OutboundFetchIssue[] {
  return [...walk("src"), ...walk("scripts")].flatMap(({ path, text }) => outboundFetchIssues(path, text));
}

function walk(dir: string): Array<{ path: string; text: string }> {
  const files: Array<{ path: string; text: string }> = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "checks" || name === "node_modules") continue;
      files.push(...walk(path));
      continue;
    }
    if (path.endsWith(".ts") || path.endsWith(".mjs")) {
      files.push({ path, text: readFileSync(path, "utf8") });
    }
  }
  return files;
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

function callSpan(text: string, openParen: number): string {
  let depth = 0;
  const frames: Array<{ kind: "code" | "squote" | "dquote" | "template"; braces: number; interpolation: boolean }> = [
    { kind: "code", braces: 0, interpolation: false },
  ];
  for (let i = openParen; i < text.length; i++) {
    const frame = frames[frames.length - 1];
    const char = text[i];
    if (!frame) break;
    if (frame.kind === "squote" || frame.kind === "dquote") {
      if (char === "\\") {
        i += 1;
        continue;
      }
      if ((frame.kind === "squote" && char === "'") || (frame.kind === "dquote" && char === "\"")) frames.pop();
      continue;
    }
    if (frame.kind === "template") {
      if (char === "\\") {
        i += 1;
        continue;
      }
      if (char === "`") {
        frames.pop();
        continue;
      }
      if (char === "$" && text[i + 1] === "{") {
        frames.push({ kind: "code", braces: 1, interpolation: true });
        i += 1;
      }
      continue;
    }
    if (char === "'") {
      frames.push({ kind: "squote", braces: 0, interpolation: false });
      continue;
    }
    if (char === "\"") {
      frames.push({ kind: "dquote", braces: 0, interpolation: false });
      continue;
    }
    if (char === "`") {
      frames.push({ kind: "template", braces: 0, interpolation: false });
      continue;
    }
    if (char === "{") {
      frame.braces += 1;
      continue;
    }
    if (char === "}") {
      frame.braces -= 1;
      if (frame.interpolation && frame.braces === 0) frames.pop();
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
