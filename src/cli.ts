#!/usr/bin/env node
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Command } from "commander";
import { openLoginBrowser, extractStoryFromUrl } from "./browser.js";
import { proposeHostAdapter } from "./cloudExtract.js";
import { configFromEnv } from "./config.js";
import { validateIdentityConfig } from "./config.js";
import { PirateRadioDatabase } from "./database.js";
import { writeStoryOutputs } from "./output.js";
import { PirateRadioService } from "./server.js";
import { looksLikeUrl, readStoryJson } from "./storyFile.js";
import { backfillAlignment } from "./backfillAlignment.js";
import { backfillThumbnails } from "./thumbnailBackfill.js";
import { backfillTopics } from "./topicBackfill.js";
import { createTtsProvider, createXaiImageGenerator, DEFAULT_TTS_PROVIDER } from "./tts/index.js";
import type { Story } from "./types.js";

const program = new Command();

program
  .name("pirate-radio")
  .description("Monitor articles, generate TTS audio, and serve the Pirate Radio reader.")
  .version("0.1.0");

program
  .command("login")
  .description("Open a browser with an isolated profile for Pirate Wires login.")
  .action(async () => {
    await openLoginBrowser();
  });

program
  .command("extract")
  .argument("<url>", "Article URL")
  .option("--first-sentence <text>", "Inclusive first sentence for unsupported hosts")
  .option("--last-sentence <text>", "Inclusive last sentence for unsupported hosts")
  .description("Extract story text, reader metadata, and write txt/json outputs.")
  .action(async (url: string, options: { firstSentence?: string; lastSentence?: string }) => {
    const story = await extractStoryFromUrl(url, {
      ...options,
      libraryDir: configFromEnv().libraryDir,
    });
    const written = await writeStoryOutputs(story);
    console.log(`Text: ${written.textPath}`);
    console.log(`JSON: ${written.jsonPath}`);
  });

program
  .command("speak")
  .argument("<json-or-url>", "Story JSON file or supported article URL")
  .option("--provider <provider>", "TTS provider", DEFAULT_TTS_PROVIDER)
  .option("--allow-over-budget", "Allow audio generation over the PIRATE_RADIO_TTS_BUDGET_USD estimate (default $5)", false)
  .description("Generate audio from extracted story JSON or from a story URL.")
  .action(async (input: string, options: { provider: string; allowOverBudget: boolean }) => {
    const story = await loadStory(input);
    const audioPath = await storyAudioPath(story);
    const provider = createTtsProvider(options.provider);
    const result = await provider.synthesize({
      title: story.title,
      text: story.text,
      outputPath: audioPath,
      allowOverBudget: options.allowOverBudget,
    });

    console.log(`Provider: ${result.provider}`);
    console.log(`Estimated cost: $${result.estimatedCostUsd.toFixed(4)}`);
    console.log(`Audio: ${result.outputPath}`);
  });

program
  .command("read")
  .argument("<url>", "Article URL")
  .option("--provider <provider>", "TTS provider", DEFAULT_TTS_PROVIDER)
  .option("--allow-over-budget", "Allow audio generation over the PIRATE_RADIO_TTS_BUDGET_USD estimate (default $5)", false)
  .option("--first-sentence <text>", "Inclusive first sentence for unsupported hosts")
  .option("--last-sentence <text>", "Inclusive last sentence for unsupported hosts")
  .description("Extract a story and generate audio in one command.")
  .action(async (url: string, options: { provider: string; allowOverBudget: boolean; firstSentence?: string; lastSentence?: string }) => {
    const story = await extractStoryFromUrl(url, {
      ...options,
      libraryDir: configFromEnv().libraryDir,
    });
    const written = await writeStoryOutputs(story);
    const audioPath = await storyAudioPath(story);
    const provider = createTtsProvider(options.provider);
    const result = await provider.synthesize({
      title: story.title,
      text: story.text,
      outputPath: audioPath,
      allowOverBudget: options.allowOverBudget,
    });

    console.log(`Text: ${written.textPath}`);
    console.log(`JSON: ${written.jsonPath}`);
    console.log(`Provider: ${result.provider}`);
    console.log(`Estimated cost: $${result.estimatedCostUsd.toFixed(4)}`);
    console.log(`Audio: ${result.outputPath}`);
  });

program
  .command("propose-adapter")
  .argument("<host-or-url>", "Host or article URL to add a first-class extractor for")
  .description("Launch a repo Cloud Agent that opens a host adapter PR. Does not merge.")
  .action(async (hostOrUrl: string) => {
    const config = configFromEnv();
    const result = await proposeHostAdapter({
      hostOrUrl,
      libraryDir: config.libraryDir,
      apiKey: config.cursorApiKey,
    });
    console.log(`Host: ${result.host}`);
    if (result.agentId) {
      console.log(`Agent: ${result.agentId}`);
    }
    if (result.prUrl) {
      console.log(`PR: ${result.prUrl}`);
    } else {
      console.log("Adapter agent finished. Review the opened pull request. Do not merge it from this command.");
    }
  });

program
  .command("serve")
  .description("Run the deployed Pirate Radio service: monitor, approvals, library, and reader.")
  .action(async () => {
    const service = new PirateRadioService({ config: configFromEnv() });
    await service.start();
  });

program
  .command("poll")
  .description("Run one Pirate Radio RSS monitor poll.")
  .action(async () => {
    const service = new PirateRadioService({ config: configFromEnv() });
    await service.pollOnce();
  });

program
  .command("simulate")
  .argument("<decision>", "accept or skip")
  .argument("<slug>", "Article slug from pending state")
  .description("Simulate a Home Assistant mobile action for local validation.")
  .action(async (decision: "accept" | "skip", slug: string) => {
    if (decision !== "accept" && decision !== "skip") {
      throw new Error('Decision must be "accept" or "skip".');
    }
    const service = new PirateRadioService({ config: configFromEnv() });
    await service.decide(slug, decision);
  });

program
  .command("backfill-alignment")
  .description("Write alignment JSON for library articles that have audio and no alignment. Idempotent.")
  .option("--slug <slug>", "Backfill one article")
  .option("--limit <n>", "Maximum articles to align in this run")
  .option("--concurrency <n>", "Parallel STT requests", "1")
  .option("--dry-run", "Print the articles that would be aligned without writing files", false)
  .option("--force", "Re-align even when alignment is already present", false)
  .option("--library-dir <dir>", "Library directory")
  .action(async (options: {
    slug?: string;
    limit?: string;
    concurrency?: string;
    dryRun?: boolean;
    force?: boolean;
    libraryDir?: string;
  }) => {
    const config = configFromEnv();
    const report = await backfillAlignment({
      libraryDir: options.libraryDir ?? config.libraryDir,
      slug: options.slug,
      limit: options.limit != null ? Number(options.limit) : undefined,
      concurrency: options.concurrency != null ? Number(options.concurrency) : 1,
      dryRun: options.dryRun === true,
      force: options.force === true,
    });
    console.log(JSON.stringify(report, null, 2));
    if (report.failed.length > 0) process.exitCode = 1;
  });

program
  .command("backfill-topics")
  .description("Write a Work, Industry, or Other label for library articles that do not have one. Idempotent. Does not delete library files.")
  .option("--slug <slug>", "Backfill one article")
  .option("--limit <n>", "Maximum articles to label in this run")
  .option("--dry-run", "Print counts without writing labels or calling Grok", false)
  .option("--force", "Relabel articles that already have a Grok label. Human labels stay unless --force is set.", false)
  .option("--library-dir <dir>", "Library directory")
  .action(async (options: {
    slug?: string;
    limit?: string;
    dryRun?: boolean;
    force?: boolean;
    libraryDir?: string;
  }) => {
    const config = configFromEnv();
    const report = await backfillTopics({
      libraryDir: options.libraryDir ?? config.libraryDir,
      slug: options.slug,
      limit: options.limit != null ? Number(options.limit) : undefined,
      dryRun: options.dryRun === true,
      force: options.force === true,
    });
    console.log(JSON.stringify(report, null, 2));
    if (report.failed.length > 0) process.exitCode = 1;
  });

program
  .command("backfill-thumbnails")
  .description("Store a local thumbnail for every library article that does not have one. Idempotent. Does not delete library files.")
  .option("--dry-run", "Print counts without writing files or calling image generation", false)
  .option("--library-dir <dir>", "Library directory")
  .action(async (options: { dryRun?: boolean; libraryDir?: string }) => {
    const config = configFromEnv();
    const generate = createXaiImageGenerator();
    const report = await backfillThumbnails({
      libraryDir: options.libraryDir ?? config.libraryDir,
      dryRun: options.dryRun === true,
      canGenerate: Boolean(generate),
      generate,
    });
    console.log(JSON.stringify(report));
  });

program
  .command("migrate-progress")
  .requiredOption("--user-id <id>", "Application user id returned by /auth/me")
  .option("--expect-count <count>", "Required legacy record count", "12")
  .description("Import legacy progress.json users.default rows into an OIDC application user.")
  .action(async (options: { userId: string; expectCount: string }) => {
    const config = configFromEnv();
    validateIdentityConfig(config);
    const database = new PirateRadioDatabase(config.databaseUrl!);
    try {
      await database.migrate();
      if (!(await database.applicationUser(options.userId))) throw new Error(`Application user ${options.userId} does not exist. Log in normally first.`);
      const result = await database.importLegacyProgress(config.libraryDir, options.userId);
      const expected = Number(options.expectCount);
      if (result.sourceCount !== expected || result.destinationCount !== expected) {
        throw new Error(`Expected ${expected} legacy rows, got source=${result.sourceCount}, destination=${result.destinationCount}.`);
      }
      console.log(JSON.stringify(result));
    } finally {
      await database.close();
    }
  });

program
  .command("export-progress")
  .requiredOption("--user-id <id>", "Application user id returned by /auth/me")
  .description("Export one application user's database progress as rollback-compatible legacy JSON.")
  .action(async (options: { userId: string }) => {
    const config = configFromEnv();
    validateIdentityConfig(config);
    const database = new PirateRadioDatabase(config.databaseUrl!);
    try {
      await database.migrate();
      if (!(await database.applicationUser(options.userId))) throw new Error(`Application user ${options.userId} does not exist.`);
      console.log(JSON.stringify(await database.exportLegacyProgress(config.libraryDir, options.userId)));
    } finally {
      await database.close();
    }
  });

await program.parseAsync();

async function loadStory(input: string): Promise<Story> {
  if (looksLikeUrl(input)) {
    const story = await extractStoryFromUrl(input);
    await writeStoryOutputs(story);
    return story;
  }

  return readStoryJson(input);
}

async function storyAudioPath(story: Story): Promise<string> {
  const outputDir = join("output", "audio");
  await mkdir(outputDir, { recursive: true });
  const { storySlug } = await import("./output.js");
  return join(outputDir, `${storySlug(story)}.mp3`);
}
