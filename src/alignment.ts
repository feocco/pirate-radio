import { openAsBlob } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { writeJsonAtomic } from "./atomicWrite.js";
import { basename, join } from "node:path";
import { parseFile } from "music-metadata";
import { noteXaiSucceeded } from "./credits.js";
import type { TimedWord } from "./tts/types.js";
import {
  mapXaiHttpError,
  sttTimeoutMs,
  XAI_STT_MAX_BYTES,
} from "./tts/xaiHttp.js";

export interface AlignmentResult {
  words: TimedWord[];
}

export interface AlignmentArtifact {
  alignmentPath: string;
  alignmentUrl: string;
}

export interface WriteAlignmentInput {
  libraryDir: string;
  slug: string;
  audioPath: string;
  words?: TimedWord[];
  transcribe?: (audioPath: string) => Promise<AlignmentResult>;
}

export function alignmentFilePath(libraryDir: string, slug: string): string {
  return join(libraryDir, "alignment", `${slug}.json`);
}

export async function readAlignmentWords(path: string): Promise<TimedWord[] | undefined> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as { words?: unknown };
    if (!Array.isArray(parsed.words) || parsed.words.length === 0) return undefined;
    const words = parsed.words
      .map((entry) => {
        if (!entry || typeof entry !== "object") return undefined;
        const word = entry as { word?: unknown; text?: unknown; start?: unknown; end?: unknown };
        const text = String(word.word ?? word.text ?? "");
        const start = Number(word.start);
        const end = Number(word.end);
        if (!text || !Number.isFinite(start) || !Number.isFinite(end)) return undefined;
        return { word: text, start, end };
      })
      .filter((word): word is TimedWord => Boolean(word));
    return words.length > 0 ? words : undefined;
  } catch {
    return undefined;
  }
}

export async function writeAlignment(input: WriteAlignmentInput): Promise<AlignmentArtifact> {
  const result = input.words
    ? { words: input.words }
    : await (input.transcribe ?? transcribeWithXai)(input.audioPath);
  const alignmentPath = alignmentFilePath(input.libraryDir, input.slug);
  await writeJsonAtomic(alignmentPath, result);
  return {
    alignmentPath,
    alignmentUrl: `/alignment/${input.slug}.json`,
  };
}

async function transcribeWithXai(audioPath: string): Promise<AlignmentResult> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) {
    throw new Error("XAI_API_KEY is required for speech-to-text alignment.");
  }

  const info = await stat(audioPath);
  if (info.size > XAI_STT_MAX_BYTES) {
    throw new Error(`xAI stt file exceeds 500 MB (${info.size} bytes).`);
  }

  const timeoutMs = sttTimeoutMs(await audioDurationSeconds(audioPath));
  const formData = new FormData();
  formData.append("file", await openAsBlob(audioPath), basename(audioPath));

  let response: Response;
  try {
    response = await fetch("https://api.x.ai/v1/stt", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: formData,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new Error(`xAI stt timed out after ${timeoutMs}ms`);
    }
    throw error;
  }

  if (!response.ok) {
    throw await mapXaiHttpError("stt", response.status, await response.text());
  }
  noteXaiSucceeded();

  const payload = (await response.json()) as {
    words?: Array<{ text?: string; word?: string; start: number; end: number }>;
  };
  const words = Array.isArray(payload.words) ? payload.words : [];
  return {
    words: words
      .map((entry) => ({
        word: String(entry.text ?? entry.word ?? ""),
        start: Number(entry.start),
        end: Number(entry.end),
      }))
      .filter((word) => word.word && Number.isFinite(word.start) && Number.isFinite(word.end)),
  };
}

async function audioDurationSeconds(audioPath: string): Promise<number | undefined> {
  try {
    const metadata = await parseFile(audioPath, { skipCovers: true });
    const duration = metadata.format.duration;
    return typeof duration === "number" && Number.isFinite(duration) && duration > 0 ? duration : undefined;
  } catch {
    return undefined;
  }
}

function isTimeoutError(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && error.name === "TimeoutError";
}
