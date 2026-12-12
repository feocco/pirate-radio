import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface CardUrlIssue {
  path: string;
  line: number;
  message: string;
}

const ONE_FUNCTION = "The card URL is libraryCardImageUrl in src/cardImage.ts. Delete this copy and call that function. The reader embeds libraryCardImageUrl.toString().";

export function cardUrlCopyIssues(path: string, text: string): CardUrlIssue[] {
  const normalized = path.replaceAll("\\", "/");
  const definitions = [...text.matchAll(/function libraryCardImageUrl\b/g)];
  const issues: CardUrlIssue[] = [];
  if (normalized === "src/cardImage.ts") {
    if (definitions.length !== 1) {
      issues.push({
        path,
        line: lineOf(text, definitions[1]?.index ?? definitions[0]?.index ?? 0),
        message: definitions.length === 0
          ? "src/cardImage.ts must define libraryCardImageUrl once. The reader embeds libraryCardImageUrl.toString()."
          : ONE_FUNCTION,
      });
    }
    return issues;
  }
  for (const match of definitions) {
    issues.push({ path, line: lineOf(text, match.index ?? 0), message: ONE_FUNCTION });
  }
  if (normalized === "src/reader.ts" && !text.includes("libraryCardImageUrl.toString()")) {
    issues.push({
      path,
      line: 1,
      message: "The reader must embed libraryCardImageUrl.toString() so the page runs the same function as the image route.",
    });
  }
  return issues;
}

export function collectCardUrlIssues(root = "src"): CardUrlIssue[] {
  return walk(root).flatMap(({ path, text }) => cardUrlCopyIssues(path, text));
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
