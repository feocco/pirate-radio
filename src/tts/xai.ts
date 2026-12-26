import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { splitSpeechInput } from "./chunk.js";
import { assertWithinBudget, estimateImageCost } from "./cost.js";
import { configFromEnv, DEFAULT_TTS_BUDGET_USD } from "../config.js";
import { wordsFromGraphTimestamps } from "./timestamps.js";
import type { TimedWord, TtsProvider, TtsRequest, TtsResult } from "./types.js";
import { noteXaiSucceeded } from "../credits.js";
import {
  isXaiCreditExhausted,
  mapXaiHttpError,
  nextChunkTimeOffset,
  XAI_TTS_RETRY_DELAYS_MS,
  XAI_TTS_TIMEOUT_MS,
} from "./xaiHttp.js";

const XAI_TTS_URL = "https://api.x.ai/v1/tts";
const XAI_IMAGE_URL = "https://api.x.ai/v1/images/generations";
const XAI_IMAGE_MODEL = "grok-imagine-image";
const TTS_LANGUAGE = "en";

interface XaiTimestampResponse {
  audio: string;
  audio_timestamps: {
    graph_chars: string[];
    graph_times: [number, number][];
  };
  duration?: number;
}

export interface XaiTtsProviderOptions {
  apiKey?: string;
  voiceId?: string;
  fetchImpl?: typeof fetch;
  endpoint?: string;
  imageEndpoint?: string;
  language?: string;
  timeoutMs?: number;
  retryDelaysMs?: readonly number[];
  budgetUsd?: number;
}

export class XaiTtsProvider implements TtsProvider {
  name = "xai";

  private readonly apiKey: string | undefined;
  private readonly voiceId: string;
  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: string;
  private readonly imageEndpoint: string;
  private readonly language: string;
  private readonly timeoutMs: number;
  private readonly retryDelaysMs: readonly number[];
  private readonly budgetUsd: number | undefined;

  constructor(options: XaiTtsProviderOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.XAI_API_KEY;
    this.voiceId = options.voiceId ?? "eve";
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.endpoint = options.endpoint ?? XAI_TTS_URL;
    this.imageEndpoint = options.imageEndpoint ?? XAI_IMAGE_URL;
    this.language = options.language ?? TTS_LANGUAGE;
    this.timeoutMs = options.timeoutMs ?? XAI_TTS_TIMEOUT_MS;
    this.retryDelaysMs = options.retryDelaysMs ?? XAI_TTS_RETRY_DELAYS_MS;
    this.budgetUsd = options.budgetUsd;
  }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    const apiKey = this.apiKey;
    if (!apiKey) {
      throw new Error("XAI_API_KEY is required for text-to-speech synthesis.");
    }

    const input = `${request.title}\n\n${request.text}`;
    const estimatedCostUsd = assertWithinBudget(
      input.length,
      request.allowOverBudget,
      this.budgetUsd ?? configFromEnv().ttsBudgetUsd ?? DEFAULT_TTS_BUDGET_USD,
    );
    const chunks = splitSpeechInput(request.title, request.text);
    const wantTimestamps = Boolean(request.includeTimestamps);

    await mkdir(dirname(request.outputPath), { recursive: true });
    const buffers: Buffer[] = [];
    const allWords: TimedWord[] = [];
    let timeOffset = 0;

    for (const chunk of chunks) {
      const parsed = await this.renderChunk(apiKey, chunk, wantTimestamps, timeOffset);
      buffers.push(parsed.audio);
      allWords.push(...parsed.words);
      timeOffset = nextChunkTimeOffset(timeOffset, parsed);
    }

    await writeFile(request.outputPath, Buffer.concat(buffers));

    return {
      provider: this.name,
      outputPath: request.outputPath,
      estimatedCostUsd,
      ...(wantTimestamps && allWords.length > 0 ? { words: allWords } : {}),
    };
  }

  async generateImage(prompt: string): Promise<{ bytes: Buffer; estimatedCostUsd: number }> {
    const apiKey = this.apiKey;
    if (!apiKey) {
      throw new Error("XAI_API_KEY is required for xAI image generation.");
    }
    const estimatedCostUsd = estimateImageCost();
    const delays = this.retryDelaysMs;
    let attempt = 0;

    for (;;) {
      let response: Response;
      try {
        response = await this.fetchImpl(this.imageEndpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: XAI_IMAGE_MODEL,
            prompt,
            n: 1,
            response_format: "b64_json",
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        if (!isTimeoutError(error) || attempt >= delays.length) throw error;
        await wait(delays[attempt] ?? 0);
        attempt += 1;
        continue;
      }

      if (response.ok) {
        noteXaiSucceeded();
        return { bytes: await readImageBody(response, this.fetchImpl), estimatedCostUsd };
      }

      const body = await response.text();
      if (
        isXaiCreditExhausted(response.status, body) ||
        !isRetryableStatus(response.status) ||
        attempt >= delays.length
      ) {
        throw await mapXaiHttpError("image", response.status, body);
      }
      await wait(delays[attempt] ?? 0);
      attempt += 1;
    }
  }

  private async renderChunk(
    apiKey: string,
    chunk: string,
    wantTimestamps: boolean,
    timeOffset: number,
  ): Promise<ParsedChunk> {
    const delays = this.retryDelaysMs;
    let attempt = 0;

    for (;;) {
      let result: ChunkAttempt;
      try {
        result = await this.attemptChunk(apiKey, chunk, wantTimestamps, timeOffset);
      } catch (error) {
        if (!isTimeoutError(error) || attempt >= delays.length) {
          throw error;
        }
        await wait(delays[attempt] ?? 0);
        attempt += 1;
        continue;
      }

      if (result.kind === "audio") {
        noteXaiSucceeded();
        return result.parsed;
      }
      if (
        isXaiCreditExhausted(result.status, result.body) ||
        !isRetryableStatus(result.status) ||
        attempt >= delays.length
      ) {
        throw await mapXaiHttpError("tts", result.status, result.body);
      }
      await wait(delays[attempt] ?? 0);
      attempt += 1;
    }
  }

  private async attemptChunk(
    apiKey: string,
    chunk: string,
    wantTimestamps: boolean,
    timeOffset: number,
  ): Promise<ChunkAttempt> {
    const body: Record<string, unknown> = {
      text: chunk,
      voice_id: this.voiceId,
      language: this.language,
    };
    if (wantTimestamps) {
      body.with_timestamps = true;
    }

    const response = await this.fetchImpl(this.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      return { kind: "status", status: response.status, body: await response.text() };
    }

    return {
      kind: "audio",
      parsed: await parseTtsResponse(response, wantTimestamps, timeOffset),
    };
  }
}

type ParsedChunk = { audio: Buffer; words: TimedWord[]; duration?: number };

type ChunkAttempt =
  | { kind: "audio"; parsed: ParsedChunk }
  | { kind: "status"; status: number; body: string };

export function createXaiImageGenerator(
  options: XaiTtsProviderOptions = {},
): ((prompt: string) => Promise<{ bytes: Buffer; estimatedCostUsd: number }>) | undefined {
  const apiKey = options.apiKey ?? process.env.XAI_API_KEY;
  if (!apiKey?.trim()) return undefined;
  const provider = new XaiTtsProvider(options);
  return (prompt) => provider.generateImage(prompt);
}

async function readImageBody(response: Response, fetchImpl: typeof fetch): Promise<Buffer> {
  const payload = (await response.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
  const first = payload.data?.[0];
  if (typeof first?.b64_json === "string" && first.b64_json.length > 0) {
    return Buffer.from(first.b64_json, "base64");
  }
  if (typeof first?.url === "string" && /^https?:\/\//.test(first.url)) {
    const fetched = await fetchImpl(first.url, { signal: AbortSignal.timeout(XAI_TTS_TIMEOUT_MS) });
    if (!fetched.ok) throw new Error(`xAI image failed (${fetched.status})`);
    return Buffer.from(await fetched.arrayBuffer());
  }
  throw new Error("xAI image response did not include an image.");
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function isTimeoutError(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && error.name === "TimeoutError";
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function parseTtsResponse(
  response: Response,
  wantTimestamps: boolean,
  timeOffset: number,
): Promise<ParsedChunk> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!wantTimestamps || !contentType.includes("json")) {
    return { audio: Buffer.from(await response.arrayBuffer()), words: [] };
  }

  const payload = (await response.json()) as Partial<XaiTimestampResponse>;
  if (typeof payload.audio !== "string") {
    throw new Error("xAI TTS timestamp response did not include audio.");
  }

  const stamps = payload.audio_timestamps;
  const words =
    stamps?.graph_chars && stamps.graph_times
      ? wordsFromGraphTimestamps(stamps.graph_chars, stamps.graph_times, timeOffset)
      : [];

  return {
    audio: Buffer.from(payload.audio, "base64"),
    words,
    duration: payload.duration,
  };
}
