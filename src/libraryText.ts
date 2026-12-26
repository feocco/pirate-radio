import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { filterVoiceExcludedLibraryManifest } from "./articleFilters.js";
import { readLibraryManifest, type LibraryItem } from "./library.js";

export interface LibraryTextDocument {
  updatedAt: string;
  items: Record<string, string>;
}

export async function readLibraryTextDocument(libraryDir: string): Promise<LibraryTextDocument> {
  const manifest = filterVoiceExcludedLibraryManifest(await readLibraryManifest(libraryDir));
  const items: Record<string, string> = {};
  for (const item of manifest.items) {
    items[item.slug] = await readLibraryItemText(libraryDir, item);
  }
  return { updatedAt: manifest.updatedAt, items };
}

export function libraryTextEtag(document: LibraryTextDocument): string {
  return `"${createHash("sha1").update(JSON.stringify(document)).digest("hex")}"`;
}

export function libraryTextEtagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((part) => {
    const candidate = part.trim();
    return candidate === "*" || candidate === etag || candidate === `W/${etag}`;
  });
}

async function readLibraryItemText(libraryDir: string, item: LibraryItem): Promise<string> {
  const jsonPath = libraryOwnedPath(libraryDir, item.jsonPath);
  if (jsonPath) {
    try {
      const story = JSON.parse(await readFile(jsonPath, "utf8")) as { text?: unknown };
      if (typeof story.text === "string") return story.text;
    } catch {
    }
  }
  const textPath = libraryOwnedPath(libraryDir, item.textPath);
  if (!textPath) return "";
  try {
    const raw = await readFile(textPath, "utf8");
    const prefix = `${item.title}\n\n`;
    return raw.startsWith(prefix) ? raw.slice(prefix.length).trimEnd() : raw.trimEnd();
  } catch {
    return "";
  }
}

function libraryOwnedPath(libraryDir: string, path: string | undefined): string | undefined {
  if (!path) return undefined;
  const libraryRoot = resolve(libraryDir);
  const resolved = resolve(path);
  const relativePath = relative(libraryRoot, resolved);
  if (!relativePath || relativePath === ".." || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    return undefined;
  }
  return resolved;
}
