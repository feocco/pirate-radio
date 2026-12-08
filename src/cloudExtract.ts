import { cursorCreditExhausted, isCreditExhaustedError } from "./credits.js";
import { sanitizeSlug, slugFromUrl } from "./slug.js";
import type { Story, StoryContentBlock } from "./types.js";
import { isXHostname } from "./xArticle.js";

export type UnsupportedArticleUrlClassification =
  | {
      ok: true;
      url: string;
      slug: string;
      sourceType: typeof CLOUD_EXTRACT_SOURCE_TYPE;
      sourceName: string;
    }
  | { ok: false; error: string };

export const MISSING_CURSOR_API_KEY_MESSAGE =
  "CURSOR_API_KEY is required to extract unsupported article URLs.";

export const CLOUD_EXTRACT_FAILURE_MESSAGE =
  "Cloud extract failed. The article was not added to the library.";

export const CLOUD_EXTRACT_TIMEOUT_MESSAGE =
  "Cloud extract timed out. The article was not added to the library.";

export const HOST_ADAPTER_TIMEOUT_MESSAGE = "Host adapter agent timed out.";

export const CLOUD_AGENT_TIMEOUT_MS = 10 * 60 * 1000;

export const CLOUD_EXTRACT_SOURCE_TYPE = "cloud-extract" as const;

export interface CloudExtractAnchors {
  firstSentence?: string;
  lastSentence?: string;
}

export interface CloudExtractRequest {
  url: string;
  anchors?: CloudExtractAnchors;
}

export interface ParsedCloudExtract {
  story: Story;
  selectors?: string[];
}

export interface CloudAgentRunResult {
  status: "finished" | "error" | "cancelled" | string;
  result?: string;
  error?: { message?: string; code?: string };
  git?: { branches?: Array<{ repoUrl?: string; branch?: string; prUrl?: string }> };
}

export interface CloudAgentHandle {
  agentId?: string;
  send(message: string): Promise<{ wait(): Promise<CloudAgentRunResult> }>;
  listArtifacts(): Promise<Array<{ path: string }>>;
  downloadArtifact(path: string): Promise<Uint8Array>;
  close(): void;
}

export const PIRATE_RADIO_REPO_URL = "https://github.com/feocco/pirate-radio";

export interface CloudAgentRepoRef {
  url: string;
  startingRef?: string;
}

export interface CloudAgentCreateInput {
  apiKey: string;
  cloud: {
    repos: CloudAgentRepoRef[];
    autoCreatePR?: boolean;
    skipReviewerRequest?: boolean;
    envVars?: Record<string, string>;
  };
}

export function pirateRadioCloudCreateOptions(options: {
  repoUrl?: string;
  autoCreatePR?: boolean;
} = {}): CloudAgentCreateInput["cloud"] {
  return {
    repos: [{ url: options.repoUrl ?? PIRATE_RADIO_REPO_URL, startingRef: "main" }],
    ...(options.autoCreatePR ? { autoCreatePR: true } : {}),
  };
}

export function hostAdapterCloudOptions(options: { repoUrl?: string } = {}): CloudAgentCreateInput["cloud"] {
  return {
    repos: [{ url: options.repoUrl ?? PIRATE_RADIO_REPO_URL, startingRef: "main" }],
    autoCreatePR: true,
    skipReviewerRequest: false,
  };
}

export type CloudAgentFactory = (input: CloudAgentCreateInput) => Promise<CloudAgentHandle>;

export const DEFAULT_CLOUD_AGENT_MODEL_ID = "grok-4.7";

export function cursorApiKeyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const key = env.CURSOR_API_KEY?.trim();
  return key || undefined;
}

export function cloudAgentModelSelection(
  env: NodeJS.ProcessEnv = process.env,
): { id: string } {
  const configured = env.PIRATE_RADIO_CLOUD_MODEL?.trim();
  return { id: configured || DEFAULT_CLOUD_AGENT_MODEL_ID };
}

export function normalizeExtractAnchors(input: {
  firstSentence?: unknown;
  lastSentence?: unknown;
}): CloudExtractAnchors | undefined {
  const firstSentence = typeof input.firstSentence === "string" ? input.firstSentence.trim() : "";
  const lastSentence = typeof input.lastSentence === "string" ? input.lastSentence.trim() : "";
  if (!firstSentence && !lastSentence) {
    return undefined;
  }
  return {
    ...(firstSentence ? { firstSentence } : {}),
    ...(lastSentence ? { lastSentence } : {}),
  };
}

export function hostDisplayName(hostname: string): string {
  return hostname.replace(/^www\./i, "");
}

export function cloudExtractSlug(url: string): string {
  const parsed = new URL(url);
  const hostName = isXHostname(parsed.hostname) ? "x.com" : hostDisplayName(parsed.hostname);
  const host = sanitizeSlug(hostName);
  const path = slugFromUrl(url);
  return sanitizeSlug(`${host}-${path}`);
}

function stripTrackingSearch(url: URL): void {
  const drop: string[] = [];
  for (const key of [...url.searchParams.keys()]) {
    const name = key.toLowerCase();
    if (name === "s" || name === "t" || name === "si" || name === "triedredirect" || name.startsWith("utm_")) {
      drop.push(key);
    }
  }
  for (const key of drop) url.searchParams.delete(key);
  url.hash = "";
}

export function decodeArtifactBytes(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("utf8");
}

function ignoreLateRejection(): void {}

export async function withCloudAgentTimeout<T>(
  work: () => Promise<T>,
  options: { timeoutMs?: number; timeoutMessage?: string } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? CLOUD_AGENT_TIMEOUT_MS;
  const timeoutMessage = options.timeoutMessage ?? CLOUD_EXTRACT_TIMEOUT_MESSAGE;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = work();
  pending.catch(ignoreLateRejection);
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function waitForCloudAgent(
  wait: () => Promise<CloudAgentRunResult>,
  options: { timeoutMs?: number; timeoutMessage?: string } = {},
): Promise<CloudAgentRunResult> {
  return withCloudAgentTimeout(wait, options);
}

export function classifyUnsupportedHttpsArticleUrl(value: string): UnsupportedArticleUrlClassification {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return { ok: false, error: "Enter a valid URL." };
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "Enter a valid URL." };
  }

  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length === 0) {
    return { ok: false, error: "Enter an article URL with a path." };
  }

  stripTrackingSearch(url);
  return {
    ok: true,
    url: url.toString(),
    slug: cloudExtractSlug(url.toString()),
    sourceType: CLOUD_EXTRACT_SOURCE_TYPE,
    sourceName: hostDisplayName(url.hostname),
  };
}

export function buildCloudExtractPrompt(request: CloudExtractRequest): string {
  const lines = [
    "Open this URL in the browser and extract the article body only.",
    `URL: ${request.url}`,
    "",
    "Write a Story-shaped JSON file at artifacts/story.json with these fields:",
    "- title (string)",
    "- author (optional string; omit if unknown; do not invent a byline)",
    "- text (string; article body only)",
    "- sourceUrl (exactly the URL above)",
    "- characterCount (number; text character length)",
    "- wordCount (number; whitespace-separated words)",
    "- extractedAt (ISO-8601 timestamp)",
    "- selectors (optional string array of CSS selectors you used)",
    "",
    "Exclude comments, subscribe widgets, related posts, and nav chrome.",
  ];
  if (request.anchors?.firstSentence) {
    lines.push(
      `The extract must begin at this first sentence, inclusive: ${request.anchors.firstSentence}`,
    );
  }
  if (request.anchors?.lastSentence) {
    lines.push(
      `The extract must end at this last sentence, inclusive: ${request.anchors.lastSentence}`,
    );
  }
  return lines.join("\n");
}

export function parseCloudExtractArtifact(
  raw: unknown,
  sourceUrl: string,
  anchors?: CloudExtractAnchors,
  now: () => Date = () => new Date(),
): ParsedCloudExtract {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Cloud extract artifact is not a Story object.");
  }
  const value = raw as Record<string, unknown>;
  const title = asNonEmptyString(value.title);
  const text = asNonEmptyString(value.text);
  if (!title || !text) {
    throw new Error("Cloud extract artifact is missing title or text.");
  }
  assertAnchors(text, anchors);

  const author = asNonEmptyString(value.author);
  const selectors = asStringArray(value.selectors);
  const extractedAt =
    typeof value.extractedAt === "string" && !Number.isNaN(Date.parse(value.extractedAt))
      ? value.extractedAt
      : now().toISOString();
  const paragraphs = text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const contentBlocks: StoryContentBlock[] = paragraphs.map((paragraph) => ({
    type: "paragraph",
    text: paragraph,
  }));

  return {
    story: {
      sourceUrl,
      title,
      ...(author ? { author } : {}),
      text,
      contentBlocks,
      wordCount: countWords(text),
      characterCount: text.length,
      extractedAt,
    },
    ...(selectors ? { selectors } : {}),
  };
}

export async function extractStoryViaCloud(
  request: CloudExtractRequest,
  options: {
    apiKey?: string;
    createAgent?: CloudAgentFactory;
    now?: () => Date;
    timeoutMs?: number;
  } = {},
): Promise<ParsedCloudExtract> {
  const apiKey = options.apiKey ?? cursorApiKeyFromEnv();
  if (!apiKey) {
    throw new Error(MISSING_CURSOR_API_KEY_MESSAGE);
  }

  const createAgent = options.createAgent ?? createCursorSdkAgent;
  let agent: CloudAgentHandle | undefined;
  try {
    return await withCloudAgentTimeout(async () => {
      try {
        agent = await createAgent({
          apiKey,
          cloud: pirateRadioCloudCreateOptions(),
        });
        const run = await agent.send(buildCloudExtractPrompt(request));
        const result = await run.wait();
        if (result.status !== "finished") {
          throw await cloudFailure(result.error ?? CLOUD_EXTRACT_FAILURE_MESSAGE, CLOUD_EXTRACT_FAILURE_MESSAGE);
        }

        const artifactPath = pickStoryArtifactPath(await agent.listArtifacts());
        if (!artifactPath) {
          throw new Error("Cloud extract finished without a Story JSON artifact.");
        }

        const bytes = await agent.downloadArtifact(artifactPath);
        let raw: unknown;
        try {
          raw = JSON.parse(decodeArtifactBytes(bytes));
        } catch (error) {
          throw new Error(
            error instanceof Error && error.message.includes("JSON")
              ? error.message
              : "Cloud extract artifact is not valid JSON.",
          );
        }

        return parseCloudExtractArtifact(raw, request.url, request.anchors, options.now);
      } catch (error) {
        throw await cloudFailure(error, CLOUD_EXTRACT_FAILURE_MESSAGE);
      }
    }, { timeoutMs: options.timeoutMs });
  } finally {
    agent?.close();
  }
}

export function buildHostAdapterPrompt(input: {
  host: string;
  sourceUrl?: string;
  fingerprint?: { anchors?: CloudExtractAnchors; selectors?: string[] };
}): string {
  const lines = [
    `Add a declarative host parser for ${input.host}.`,
    "Open a pull request. Do not merge or enable auto-merge.",
    "Do not hot-load the parser. It reaches the service only after a human merges the pull request.",
    "",
    "Write only src/parsers/domains/<id>/parser.json, criteria.json, fixtures/<sha256>.html, and src/parsers/generated/registry.ts.",
    "parser.json is selectors and cleanup rules. No executable code, network, filesystem, shell, eval, Function, or dynamic import.",
    "The parser engine calls selectThumbnailCandidates in src/thumbnailSelect.ts. Do not scrape images in parser code.",
    "heroImage is an optional override. The resolver uses it only after og:image, twitter:image, JSON-LD image, link rel=image_src, and a large in-article image.",
    "Each criteria example must pass has_thumbnail. Put a thumbnail the resolver can read in the fixture HTML, or set heroImage to a selector that returns one.",
    "Fetch sample pages without runtime secrets.",
    "Do not read or forward XAI_API_KEY, X_API_BEARER_TOKEN, HA_LONG_LIVED_TOKEN, HOMELAB_FUNCTIONS_TOKEN, HA_URL, DATABASE_URL, PIRATE_RADIO_OIDC_CLIENT_SECRET, PWR_PROFILE_DIR, or PIRATE_RADIO_SERVICE_TOKEN.",
    "Do not add an X parser. X Articles use the Post lookup API, then cloud extract.",
    "Do not add Mozilla Readability as a generic product path.",
  ];
  if (input.sourceUrl) {
    lines.push(`Example URL from a successful cloud extract: ${input.sourceUrl}`);
  }
  if (input.fingerprint?.selectors?.length) {
    lines.push(`Selectors observed during cloud extract: ${input.fingerprint.selectors.join(", ")}`);
  }
  if (input.fingerprint?.anchors?.firstSentence) {
    lines.push(`First-sentence anchor that worked: ${input.fingerprint.anchors.firstSentence}`);
  }
  if (input.fingerprint?.anchors?.lastSentence) {
    lines.push(`Last-sentence anchor that worked: ${input.fingerprint.anchors.lastSentence}`);
  }
  return lines.join("\n");
}

const adapterHostsInFlight = new Map<string, Promise<void>>();

export function pendingHostAdapterProposals(): Promise<void> {
  return Promise.all(adapterHostsInFlight.values()).then(() => undefined);
}

export type QueueHostAdapterProposalResult =
  | { ok: true; status: "queued" | "processing" | "opened"; host: string; prUrl?: string }
  | { ok: false; error: string };

export async function queueHostAdapterProposal(input: {
  hostOrUrl: string;
  libraryDir: string;
  apiKey?: string;
  createAgent?: CloudAgentFactory;
  repoUrl?: string;
  timeoutMs?: number;
}): Promise<QueueHostAdapterProposalResult> {
  const { normalizeCloudHost, readCloudHostStore } = await import("./cloudHosts.js");
  let host: string;
  try {
    host = normalizeCloudHost(input.hostOrUrl);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Enter a host or https URL.",
    };
  }

  const apiKey = input.apiKey ?? cursorApiKeyFromEnv();
  if (!apiKey) {
    return { ok: false, error: MISSING_CURSOR_API_KEY_MESSAGE };
  }

  const existing = (await readCloudHostStore(input.libraryDir)).hosts[host];
  if (existing?.adapterPrUrl) {
    return { ok: true, status: "opened", host, prUrl: existing.adapterPrUrl };
  }
  if (adapterHostsInFlight.has(host)) {
    return { ok: true, status: "processing", host };
  }

  const proposal = proposeHostAdapter({
    ...input,
    hostOrUrl: host,
    apiKey,
  }).catch((error: unknown) => {
    console.error(
      `[pirate-radio] adapter agent failed for ${host}:`,
      error instanceof Error ? error.message : error,
    );
  }).finally(() => {
    adapterHostsInFlight.delete(host);
  }).then(() => undefined);
  adapterHostsInFlight.set(host, proposal);

  return { ok: true, status: "queued", host };
}

export async function proposeHostAdapter(input: {
  hostOrUrl: string;
  libraryDir: string;
  apiKey?: string;
  createAgent?: CloudAgentFactory;
  repoUrl?: string;
  timeoutMs?: number;
}): Promise<{ host: string; agentId?: string; prUrl?: string }> {
  const { markCloudHostAdapterRequested, normalizeCloudHost, readCloudHostStore } = await import("./cloudHosts.js");
  const host = normalizeCloudHost(input.hostOrUrl);
  const apiKey = input.apiKey ?? cursorApiKeyFromEnv();
  if (!apiKey) {
    throw new Error(MISSING_CURSOR_API_KEY_MESSAGE);
  }

  const store = await readCloudHostStore(input.libraryDir);
  const existing = store.hosts[host];
  const createAgent = input.createAgent ?? createCursorSdkAgent;
  let agent: CloudAgentHandle | undefined;
  try {
    return await withCloudAgentTimeout(async () => {
      try {
        agent = await createAgent({
          apiKey,
          cloud: hostAdapterCloudOptions({ repoUrl: input.repoUrl }),
        });
        const run = await agent.send(
          buildHostAdapterPrompt({
            host,
            sourceUrl: existing?.lastSourceUrl,
            fingerprint: existing?.fingerprint,
          }),
        );
        const result = await run.wait();
        if (result.status !== "finished") {
          throw await cloudFailure(result.error ?? "Host adapter agent failed.", "Host adapter agent failed.");
        }
        const prUrl = result.git?.branches?.find((branch) => branch.prUrl)?.prUrl;
        const record = await markCloudHostAdapterRequested({
          libraryDir: input.libraryDir,
          host,
          agentId: agent.agentId,
          ...(prUrl ? { prUrl } : {}),
        });
        return {
          host: record.host,
          ...(record.adapterAgentId ? { agentId: record.adapterAgentId } : {}),
          ...(record.adapterPrUrl ? { prUrl: record.adapterPrUrl } : {}),
        };
      } catch (error) {
        throw await cloudFailure(error, "Host adapter agent failed.");
      }
    }, {
      timeoutMs: input.timeoutMs,
      timeoutMessage: HOST_ADAPTER_TIMEOUT_MESSAGE,
    });
  } finally {
    agent?.close();
  }
}

async function cloudFailure(error: unknown, fallback: string): Promise<Error> {
  if (isCreditExhaustedError(error)) return error;
  const credit = await cursorCreditExhausted(error);
  if (credit) return credit;
  if (error instanceof Error) return error;
  const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message.trim()
    : typeof error === "string" ? error.trim() : "";
  return new Error(message || fallback);
}

export async function createCursorSdkAgent(input: CloudAgentCreateInput): Promise<CloudAgentHandle> {
  const { Agent } = await import("@cursor/sdk");
  return Agent.create({
    apiKey: input.apiKey,
    model: cloudAgentModelSelection(),
    cloud: input.cloud,
  });
}

export function pickStoryArtifactPath(artifacts: Array<{ path: string }>): string | undefined {
  const jsonArtifacts = artifacts.filter((artifact) => artifact.path.toLowerCase().endsWith(".json"));
  return (
    jsonArtifacts.find((artifact) => artifact.path.replace(/\\/g, "/").endsWith("artifacts/story.json"))?.path ??
    jsonArtifacts.find((artifact) => /story\.json$/i.test(artifact.path))?.path ??
    jsonArtifacts[0]?.path
  );
}

function assertAnchors(text: string, anchors?: CloudExtractAnchors): void {
  const trimmed = text.trim();
  if (anchors?.firstSentence && !trimmed.startsWith(anchors.firstSentence)) {
    throw new Error("Cloud extract did not begin at the requested first sentence.");
  }
  if (anchors?.lastSentence && !trimmed.endsWith(anchors.lastSentence)) {
    throw new Error("Cloud extract did not end at the requested last sentence.");
  }
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  return items.length > 0 ? items : undefined;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}
