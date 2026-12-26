import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const FONT_FILES = {
  "InterVariable.woff2": "font/woff2",
  "Newsreader.woff2": "font/woff2",
  "Newsreader-Italic.woff2": "font/woff2",
} as const;

export type FontFileName = keyof typeof FONT_FILES;

export function isFontFileName(value: string): value is FontFileName {
  return value in FONT_FILES;
}

export function fontFilePath(fileName: FontFileName): string {
  return fileURLToPath(new URL(`./fonts/${fileName}`, import.meta.url));
}

export async function readFontFile(fileName: FontFileName): Promise<Buffer> {
  return readFile(fontFilePath(fileName));
}
