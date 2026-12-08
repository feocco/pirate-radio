import { chromium } from "playwright";
import { isPirateWiresStoryUrl, isPublicSubstackStoryUrl, validateArticleUrl } from "./backlog.js";
import {
  extractStoryViaCloud,
  normalizeExtractAnchors,
  type CloudAgentFactory,
  type CloudExtractAnchors,
} from "./cloudExtract.js";
import { extractStoryFromHtml } from "./extractor.js";
import type { Story } from "./types.js";
import { extractXArticleFromUrl, parseXPostUrl } from "./xArticle.js";

export interface ExtractStoryFromUrlOptions extends CloudExtractAnchors {
  apiKey?: string;
  createAgent?: CloudAgentFactory;
  libraryDir?: string;
  timeoutMs?: number;
}

export const PROFILE_DIR = ".playwright-profile";
const PUBLIC_ARTICLE_HTML_TIMEOUT_MS = 30_000;
const LOGGED_IN_TEXT = "My Account";

export class PirateWiresAuthRequiredError extends Error {
  constructor(profileDir: string) {
    super(`Pirate Wires login required for ${profileDir}`);
    this.name = "PirateWiresAuthRequiredError";
  }
}

export async function openLoginBrowser(): Promise<void> {
  const profileDir = profileDirFromEnv();
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
  });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto("https://www.piratewires.com/", { waitUntil: "domcontentloaded" });
  console.log("Browser opened. Complete Pirate Wires login, then press Enter here.");
  await waitForEnter();
  await context.close();
  console.log(`Login session saved in ${profileDir}.`);
}

type ExtractClaim =
  | { status: "claimed-ok"; story: Story }
  | { status: "claimed-failed" }
  | { status: "not-mine" };

export async function extractStoryFromUrl(
  url: string,
  options: ExtractStoryFromUrlOptions = {},
): Promise<Story> {
  const validation = await validateArticleUrl(url);
  if (!validation.ok) {
    throw new Error(validation.error);
  }
  const articleUrl = validation.url;

  for (const extract of [claimXArticle, claimPublicSubstack, claimPirateWires]) {
    const claim = await extract(articleUrl);
    if (claim.status === "claimed-ok") return claim.story;
  }

  return finishCloudExtract(articleUrl, options);
}

async function claimXArticle(url: string): Promise<ExtractClaim> {
  if (!parseXPostUrl(new URL(url))) return { status: "not-mine" };
  try {
    return { status: "claimed-ok", story: await extractXArticleFromUrl(url) };
  } catch {
    return { status: "claimed-failed" };
  }
}

async function claimPublicSubstack(url: string): Promise<ExtractClaim> {
  if (!isPublicSubstackStoryUrl(new URL(url))) return { status: "not-mine" };
  try {
    return { status: "claimed-ok", story: await extractPublicStoryFromUrl(url) };
  } catch {
    return { status: "claimed-failed" };
  }
}

async function claimPirateWires(url: string): Promise<ExtractClaim> {
  if (!isPirateWiresStoryUrl(new URL(url))) return { status: "not-mine" };
  try {
    return { status: "claimed-ok", story: await extractPirateWiresStory(url) };
  } catch (error) {
    if (error instanceof PirateWiresAuthRequiredError) throw error;
    return { status: "claimed-failed" };
  }
}

async function finishCloudExtract(
  articleUrl: string,
  options: ExtractStoryFromUrlOptions,
): Promise<Story> {
  const anchors = normalizeExtractAnchors(options);
  const parsed = await extractStoryViaCloud(
    {
      url: articleUrl,
      ...(anchors ? { anchors } : {}),
    },
    {
      ...(options.apiKey ? { apiKey: options.apiKey } : {}),
      ...(options.createAgent ? { createAgent: options.createAgent } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    },
  );
  if (options.libraryDir) {
    const { recordCloudHostExtract } = await import("./cloudHosts.js");
    await recordCloudHostExtract({
      libraryDir: options.libraryDir,
      sourceUrl: articleUrl,
      ...(anchors ? { anchors } : {}),
      ...(parsed.selectors ? { selectors: parsed.selectors } : {}),
    });
  }
  return parsed.story;
}

async function extractPirateWiresStory(articleUrl: string): Promise<Story> {
  const context = await chromium.launchPersistentContext(profileDirFromEnv(), {
    headless: process.env.PWR_HEADLESS === "true",
  });
  const page = context.pages()[0] ?? (await context.newPage());

  try {
    await page.goto(articleUrl, { waitUntil: "networkidle", timeout: 60_000 });
    const html = await page.content();
    const story = extractStoryFromHtml(html, articleUrl);
    const pageText = await page.locator("body").textContent();
    validatePirateWiresAccess({
      pageText: pageText ?? "",
      articleWordCount: story.wordCount,
      profileDir: profileDirFromEnv(),
    });
    return story;
  } finally {
    await context.close();
  }
}

async function extractPublicStoryFromUrl(url: string): Promise<Story> {
  const response = await fetch(url, {
    headers: {
      accept: "text/html,application/xhtml+xml",
      "user-agent": "pirate-radio/0.1",
    },
    signal: AbortSignal.timeout(PUBLIC_ARTICLE_HTML_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Could not load article: ${response.status} ${response.statusText}`);
  }
  return extractStoryFromHtml(await response.text(), url);
}

export function canonicalPirateWiresUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.hostname === "piratewires.substack.com") {
    parsed.hostname = "www.piratewires.com";
  }
  return parsed.toString();
}

export function profileDirFromEnv(
  env: Partial<Pick<NodeJS.ProcessEnv, "PWR_PROFILE_DIR">> = process.env,
): string {
  return env.PWR_PROFILE_DIR || PROFILE_DIR;
}

export function validatePirateWiresAccess(input: {
  pageText: string;
  articleWordCount: number;
  profileDir: string;
}): void {
  if (!input.pageText.includes(LOGGED_IN_TEXT)) {
    throw new PirateWiresAuthRequiredError(input.profileDir);
  }
  if (input.articleWordCount === 0) {
    throw new Error("Pirate Wires article loaded without readable story text.");
  }
}

async function waitForEnter(): Promise<void> {
  process.stdin.resume();
  await new Promise<void>((resolve) => {
    process.stdin.once("data", () => resolve());
  });
  process.stdin.pause();
}
