import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface LibrarySlugIssue {
  path: string;
  line: number;
  message: string;
}

const BASENAME = "Library identity used basename(new URL(...).pathname), which drops the host. Use articleIdentitySlug or librarySlugForStory from src/slug.ts.";
const PATH_FALLBACK = "A slugFromUrl fallback drops the host for cloud-extract. Use articleIdentitySlug from src/slug.ts.";
const STORY_SLUG = "This library slug is the path segment only. Use librarySlugForStory from src/slug.ts so cloud-extract keeps the host.";

export function pathOnlyLibrarySlugIssues(path: string, text: string): LibrarySlugIssue[] {
  const issues: LibrarySlugIssue[] = [];
  pushMatches(issues, path, text, /basename\s*\(\s*new URL\s*\(/g, BASENAME);
  pushMatches(issues, path, text, /\?\?\s*slugFromUrl\s*\(/g, PATH_FALLBACK);
  if (path.endsWith("workflow.ts")) {
    pushMatches(issues, path, text, /const slug = storySlug\(story\)/g, STORY_SLUG);
  }
  return issues;
}

export function collectLibrarySlugIssues(root = "src"): LibrarySlugIssue[] {
  return walk(root).flatMap(({ path, text }) => pathOnlyLibrarySlugIssues(path, text));
}

function pushMatches(
  issues: LibrarySlugIssue[],
  path: string,
  text: string,
  pattern: RegExp,
  message: string,
): void {
  for (const match of text.matchAll(pattern)) {
    issues.push({ path, line: lineOf(text, match.index ?? 0), message });
  }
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
