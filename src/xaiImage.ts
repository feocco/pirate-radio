import { redactCreditBody } from "./credits.js";
import type { GeneratedThumbnail } from "./thumbnails.js";
import type { PirateRadioConfig } from "./config.js";

const IMAGE_URL = "https://api.x.ai/v1/images/generations";
const LIST_PRICE_USD: Record<string, number> = {
  "grok-imagine-image": 0.02,
  "grok-imagine-image-2.0": 0.04,
};

export function imageListPriceUsd(model: string, override?: number): number {
  if (override !== undefined && Number.isFinite(override) && override >= 0) return override;
  return LIST_PRICE_USD[model] ?? LIST_PRICE_USD["grok-imagine-image"] ?? 0.02;
}

export function imageGeneratorForConfig(
  config: Partial<Pick<PirateRadioConfig, "imageProvider" | "imageModel" | "imageUsd" | "xaiApiKey">>,
  fetchImage: typeof fetch = fetch,
): ((prompt: string) => Promise<GeneratedThumbnail>) | undefined {
  if (config.imageProvider === "off" || !config.xaiApiKey) return undefined;
  const model = config.imageModel?.trim() || "grok-imagine-image";
  const apiKey = config.xaiApiKey;
  const estimatedCostUsd = imageListPriceUsd(model, config.imageUsd);
  return (prompt) => generateXaiImage({ apiKey, model, prompt, estimatedCostUsd, fetchImage });
}

export async function generateXaiImage(input: {
  apiKey: string;
  model: string;
  prompt: string;
  estimatedCostUsd: number;
  fetchImage?: typeof fetch;
}): Promise<GeneratedThumbnail> {
  const fetchImage = input.fetchImage ?? fetch;
  const response = await fetchImage(IMAGE_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${input.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: input.model,
      prompt: input.prompt,
      n: 1,
      response_format: "b64_json",
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const body = await response.text();
  if (!response.ok) {
    const snippet = redactCreditBody(body, 120);
    if (snippet) console.error(`xAI image ${response.status}: ${snippet}`);
    throw new Error(`xAI image failed (${response.status})`);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error("xAI image response was not JSON");
  }
  return {
    bytes: await imageBytes(payload, fetchImage),
    model: input.model,
    estimatedCostUsd: input.estimatedCostUsd,
  };
}

async function imageBytes(payload: unknown, fetchImage: typeof fetch): Promise<Buffer> {
  if (!isRecord(payload) || !Array.isArray(payload.data) || !isRecord(payload.data[0])) {
    throw new Error("xAI image response did not include an image");
  }
  const first = payload.data[0];
  if (typeof first.b64_json === "string" && first.b64_json.length > 0) {
    return Buffer.from(first.b64_json, "base64");
  }
  if (typeof first.url === "string" && (first.url.startsWith("https://") || first.url.startsWith("http://"))) {
    const response = await fetchImage(first.url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`xAI image download failed (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  }
  throw new Error("xAI image response did not include an image");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
