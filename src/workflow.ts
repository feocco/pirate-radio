import { mkdir, writeFile } from "node:fs/promises";
import { writeJsonAtomic } from "./atomicWrite.js";
import { join } from "node:path";
import {
  alignmentFilePath,
  readAlignmentWords,
  writeAlignment,
  type AlignmentResult,
} from "./alignment.js";
import { cacheStoryImage } from "./assets.js";
import { isStoredPodcastEnclosureUrl, type PirateArticle } from "./feed.js";
import { appendLibraryItem, type LibraryItem } from "./library.js";
import { readLibraryManifest } from "./library.js";
import { isArticleTopic, labelArticleTopic, type ArticleTopic, type ClassifyTopicInput } from "./topic.js";
import { articleIdentitySlug, librarySlugForStory, sanitizeSlug } from "./slug.js";
import { createInitialState, type PirateRadioState } from "./state.js";
import {
  ensureArticleThumbnail,
  mergeThumbnailCandidates,
  type GeneratedThumbnail,
  type StoredThumbnail,
} from "./thumbnails.js";
import type { TtsProvider, TtsRequest, TtsResult } from "./tts/index.js";
import type { Story, StoryContentBlock } from "./types.js";

export { createInitialState };

export interface ArticleDecisionInput {
  decision: "accept" | "skip";
  slug: string;
  state: PirateRadioState;
  libraryDir: string;
  readArticle: (url: string) => Promise<Story>;
  synthesize: (request: TtsRequest) => Promise<TtsResult>;
  enableAlignment?: boolean;
  generateThumbnail?: (prompt: string) => Promise<GeneratedThumbnail>;
  classifyTopic?: (input: ClassifyTopicInput) => Promise<ArticleTopic>;
}

export interface ArticleDecisionResult {
  status: "accepted" | "skipped" | "missing";
  article?: PirateArticle;
  libraryItem?: LibraryItem;
}

export interface RefreshLibraryArticleInput {
  slug: string;
  libraryDir: string;
  readArticle: (url: string) => Promise<Story>;
  cacheImage?: typeof cacheStoryImage;
  regenerateAudio?: boolean;
  synthesize?: (request: TtsRequest) => Promise<TtsResult>;
  generateThumbnail?: (prompt: string) => Promise<GeneratedThumbnail>;
  enableAlignment?: boolean;
  transcribe?: (audioPath: string) => Promise<AlignmentResult>;
  classifyTopic?: (input: ClassifyTopicInput) => Promise<ArticleTopic>;
}

export interface RefreshLibraryArticleResult {
  status: "refreshed" | "missing";
  libraryItem?: LibraryItem;
}

export interface CustomTextInput {
  title: string;
  text: string;
}

export type CustomTextValidation =
  | { ok: true; title: string; text: string }
  | { ok: false; error: string };

export interface CustomTextAudioInput extends CustomTextInput {
  libraryDir: string;
  synthesize: (request: TtsRequest) => Promise<TtsResult>;
  enableAlignment?: boolean;
  now?: () => Date;
  generateThumbnail?: (prompt: string) => Promise<GeneratedThumbnail>;
  classifyTopic?: (input: ClassifyTopicInput) => Promise<ArticleTopic>;
}

export interface CustomTextAudioResult {
  status: "created";
  libraryItem: LibraryItem;
}

export async function handleArticleDecision(
  input: ArticleDecisionInput,
): Promise<ArticleDecisionResult> {
  const existingApproved = findDecisionRecord(input.state.approved, input.slug);
  if (existingApproved && input.decision === "accept") {
    return { status: "accepted", article: existingApproved.article };
  }

  const article =
    input.state.pending[input.slug] ??
    findDecisionRecord(input.state.skipped, input.slug)?.article ??
    findDecisionRecord(input.state.approved, input.slug)?.article ??
    findSeenArticle(input.state, input.slug);
  if (!article) {
    return { status: "missing" };
  }

  const decidedAt = new Date().toISOString();

  if (input.decision === "skip") {
    commitArticleDecision(input.state, article, input.slug, "skip", decidedAt);
    return { status: "skipped", article };
  }

  if (
    input.state.pending[input.slug] &&
    !input.state.approved[article.id] &&
    isStoredPodcastEnclosureUrl(article.heroImageOriginalUrl)
  ) {
    delete input.state.pending[input.slug];
    delete input.state.seen[article.id];
    return { status: "skipped", article };
  }

  const priorSkip = input.state.skipped[article.id];
  const skippedDuringAccept = (): ArticleDecisionResult | undefined =>
    skipArrivedSince(input.state, article.id, priorSkip) ? { status: "skipped", article } : undefined;

  const story = await input.readArticle(article.url);
  const skippedAfterRead = skippedDuringAccept();
  if (skippedAfterRead) return skippedAfterRead;
  story.author = normalizedAuthor(story.author) ?? normalizedAuthor(article.author);
  const slug = librarySlugForArticle(article, story);
  const textDir = join(input.libraryDir, "text");
  const storyDir = join(input.libraryDir, "stories");
  const audioDir = join(input.libraryDir, "audio");
  await mkdir(textDir, { recursive: true });
  await mkdir(storyDir, { recursive: true });
  await mkdir(audioDir, { recursive: true });

  const textPath = join(textDir, `${slug}.txt`);
  const jsonPath = join(storyDir, `${slug}.json`);
  const audioPath = join(audioDir, `${slug}.mp3`);
  const placed = await storeStoryThumbnail(story, {
    libraryDir: input.libraryDir,
    slug,
    summary: story.tagline || article.description,
    extraUrls: [article.heroImageOriginalUrl],
    generate: input.generateThumbnail,
  });
  const imageCostUsd = placed.costUsd;

  await writeFile(textPath, `${story.title}\n\n${story.text}\n`, "utf8");
  await writeJsonAtomic(jsonPath, story);
  const skippedBeforeSpeech = skippedDuringAccept();
  if (skippedBeforeSpeech) return skippedBeforeSpeech;
  const ttsResult = await input.synthesize({
    title: story.title,
    text: story.text,
    outputPath: audioPath,
    allowOverBudget: false,
    ...(input.enableAlignment ? { includeTimestamps: true } : {}),
  });
  const skippedAfterSpeech = skippedDuringAccept();
  if (skippedAfterSpeech) return skippedAfterSpeech;
  const alignment = input.enableAlignment
    ? await tryWriteAlignment(input.libraryDir, slug, ttsResult)
    : undefined;
  const skippedAfterAlignment = skippedDuringAccept();
  if (skippedAfterAlignment) return skippedAfterAlignment;

  const manifest = await appendLibraryItem(input.libraryDir, {
    slug,
    title: story.title,
    author: story.author,
    sourceUrl: story.sourceUrl,
    sourceType: article.sourceType,
    sourceName: article.sourceName,
    canonicalUrl: article.canonicalUrl ?? article.url,
    audioPath: ttsResult.outputPath,
    jsonPath,
    textPath,
    ...libraryImageFields(story, placed),
    alignmentPath: alignment?.alignmentPath,
    alignmentUrl: alignment?.alignmentUrl,
    hasAlignment: Boolean(alignment),
    tagline: story.tagline,
    sectionTitles: story.sectionTitles,
    ...await labelArticleTopic({
      title: story.title,
      tagline: story.tagline,
      sourceName: article.sourceName,
      text: story.text,
    }, input.classifyTopic),
    publishedAt: article.publishedAt,
    generatedAt: new Date().toISOString(),
    estimatedCostUsd: ttsResult.estimatedCostUsd + imageCostUsd,
    wordCount: story.wordCount,
    characterCount: story.characterCount,
  });

  const skippedAfterPublish = skippedDuringAccept();
  if (skippedAfterPublish) return skippedAfterPublish;
  commitArticleDecision(input.state, article, input.slug, "accept", decidedAt);
  return { status: "accepted", article, libraryItem: manifest.items[0] };
}

export function providerSynthesizer(provider: TtsProvider): ArticleDecisionInput["synthesize"] {
  return (request) => provider.synthesize(request);
}

export async function createCustomTextAudio(
  input: CustomTextAudioInput,
): Promise<CustomTextAudioResult> {
  const validation = validateCustomTextInput(input);
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const now = input.now?.() ?? new Date();
  const slug = sanitizeSlug(`${validation.title}-${now.toISOString()}`);
  const story = customTextStory(validation.title, validation.text, slug, now);
  const textDir = join(input.libraryDir, "text");
  const storyDir = join(input.libraryDir, "stories");
  const audioDir = join(input.libraryDir, "audio");
  await mkdir(textDir, { recursive: true });
  await mkdir(storyDir, { recursive: true });
  await mkdir(audioDir, { recursive: true });

  const textPath = join(textDir, `${slug}.txt`);
  const jsonPath = join(storyDir, `${slug}.json`);
  const audioPath = join(audioDir, `${slug}.mp3`);
  const placed = await storeStoryThumbnail(story, {
    libraryDir: input.libraryDir,
    slug,
    generate: input.generateThumbnail,
  });
  const imageCostUsd = placed.costUsd;

  await writeFile(textPath, `${story.title}\n\n${story.text}\n`, "utf8");
  await writeJsonAtomic(jsonPath, story);
  const ttsResult = await input.synthesize({
    title: story.title,
    text: story.text,
    outputPath: audioPath,
    allowOverBudget: false,
    ...(input.enableAlignment ? { includeTimestamps: true } : {}),
  });
  const alignment = input.enableAlignment
    ? await tryWriteAlignment(input.libraryDir, slug, ttsResult)
    : undefined;

  const manifest = await appendLibraryItem(input.libraryDir, {
    slug,
    title: story.title,
    sourceUrl: story.sourceUrl,
    sourceType: "custom-text",
    sourceName: "Custom Text",
    canonicalUrl: story.sourceUrl,
    audioPath: ttsResult.outputPath,
    jsonPath,
    textPath,
    ...libraryImageFields(story, placed),
    alignmentPath: alignment?.alignmentPath,
    alignmentUrl: alignment?.alignmentUrl,
    hasAlignment: Boolean(alignment),
    ...await labelArticleTopic({
      title: story.title,
      sourceName: "Custom Text",
      text: story.text,
    }, input.classifyTopic),
    publishedAt: now.toUTCString(),
    generatedAt: now.toISOString(),
    estimatedCostUsd: ttsResult.estimatedCostUsd + imageCostUsd,
    wordCount: story.wordCount,
    characterCount: story.characterCount,
  });

  return { status: "created", libraryItem: manifest.items[0] };
}

export function validateCustomTextInput(input: CustomTextInput): CustomTextValidation {
  const title = input.title.trim();
  const text = input.text.trim();
  if (!title) {
    return { ok: false, error: "Enter a title." };
  }
  if (title.length > 160) {
    return { ok: false, error: "Title must be 160 characters or less." };
  }
  if (!text) {
    return { ok: false, error: "Enter text to convert." };
  }
  if (text.length > 60000) {
    return { ok: false, error: "Text must be 60,000 characters or less." };
  }
  return { ok: true, title, text };
}

export async function refreshLibraryArticle(
  input: RefreshLibraryArticleInput,
): Promise<RefreshLibraryArticleResult> {
  const manifest = await readLibraryManifest(input.libraryDir);
  const item = manifest.items.find((candidate) => candidate.slug === input.slug);
  if (!item) {
    return { status: "missing" };
  }

  const story = await input.readArticle(item.sourceUrl);
  story.author = normalizedAuthor(story.author) ?? normalizedAuthor(item.author);
  const slug = item.slug;
  let imageCostUsd = 0;
  let imageWidth = item.imageWidth;
  let imageHeight = item.imageHeight;
  if (input.cacheImage) {
    const cachedImage = await input.cacheImage({
      libraryDir: input.libraryDir,
      slug,
      imageUrl: story.heroImageOriginalUrl,
    });
    if (cachedImage) {
      story.heroImagePath = cachedImage.imagePath;
      story.heroImageUrl = cachedImage.imageUrl;
      imageWidth = cachedImage.imageWidth;
      imageHeight = cachedImage.imageHeight;
    } else {
      story.heroImagePath = item.imagePath;
      story.heroImageUrl = item.imageUrl;
      story.imageOrigin = item.imageOrigin;
      if (item.imageGenerated) story.imageGenerated = true;
    }
  } else {
    const placed = await storeStoryThumbnail(story, {
      libraryDir: input.libraryDir,
      slug,
      summary: story.tagline || item.tagline,
      generate: input.generateThumbnail,
    });
    imageCostUsd = placed.costUsd;
    imageWidth = placed.imageWidth;
    imageHeight = placed.imageHeight;
  }

  await mkdir(join(input.libraryDir, "text"), { recursive: true });
  await mkdir(join(input.libraryDir, "stories"), { recursive: true });
  await writeFile(item.textPath, `${story.title}\n\n${story.text}\n`, "utf8");
  await writeJsonAtomic(item.jsonPath, story);

  let audioPath = item.audioPath;
  let estimatedCostUsd = item.estimatedCostUsd;
  let ttsWords: TtsResult["words"];
  const enableAlignment = input.enableAlignment !== false;
  if (input.regenerateAudio) {
    if (!input.synthesize) {
      throw new Error("Cannot regenerate audio without a synthesizer.");
    }
    const ttsResult = await input.synthesize({
      title: story.title,
      text: story.text,
      outputPath: item.audioPath,
      allowOverBudget: false,
      ...(enableAlignment ? { includeTimestamps: true } : {}),
    });
    audioPath = ttsResult.outputPath;
    estimatedCostUsd = ttsResult.estimatedCostUsd;
    ttsWords = ttsResult.words;
  }

  const alignment = await refreshAlignment({
    libraryDir: input.libraryDir,
    item,
    audioPath,
    enableAlignment,
    regenerateAudio: Boolean(input.regenerateAudio),
    words: ttsWords,
    transcribe: input.transcribe,
  });

  const nextManifest = await appendLibraryItem(input.libraryDir, {
    slug: item.slug,
    title: story.title,
    author: story.author,
    sourceUrl: story.sourceUrl,
    sourceType: item.sourceType,
    sourceName: item.sourceName,
    canonicalUrl: item.canonicalUrl,
    audioPath,
    jsonPath: item.jsonPath,
    textPath: item.textPath,
    ...libraryImageFields(story, { imageWidth, imageHeight }),
    alignmentPath: alignment?.alignmentPath,
    alignmentUrl: alignment?.alignmentUrl,
    hasAlignment: Boolean(alignment),
    tagline: story.tagline,
    sectionTitles: story.sectionTitles,
    ...(item.topicSource === "human" && isArticleTopic(item.topic)
      ? { topic: item.topic, topicSource: item.topicSource }
      : isArticleTopic(item.topic)
        ? { topic: item.topic, topicSource: item.topicSource ?? "grok" }
        : await labelArticleTopic({
          title: story.title,
          tagline: story.tagline,
          sourceName: item.sourceName,
          text: story.text,
        }, input.classifyTopic)),
    publishedAt: item.publishedAt,
    generatedAt: item.generatedAt,
    estimatedCostUsd: (estimatedCostUsd ?? 0) + imageCostUsd,
    wordCount: story.wordCount,
    characterCount: story.characterCount,
  });

  return {
    status: "refreshed",
    libraryItem: nextManifest.items.find((candidate) => candidate.slug === item.slug),
  };
}

function commitArticleDecision(
  state: PirateRadioState,
  article: PirateArticle,
  slug: string,
  decision: "accept" | "skip",
  decidedAt: string,
): void {
  delete state.pending[slug];
  delete state.approved[article.id];
  delete state.skipped[article.id];
  const record = { article, decidedAt };
  if (decision === "skip") state.skipped[article.id] = record;
  else state.approved[article.id] = record;
}

function skipArrivedSince(
  state: PirateRadioState,
  articleId: string,
  prior: PirateRadioState["skipped"][string] | undefined,
): boolean {
  const current = state.skipped[articleId];
  return current !== undefined && current !== prior;
}

function normalizedAuthor(author: string | undefined): string | undefined {
  return author?.trim() || undefined;
}

function findDecisionRecord(
  records: PirateRadioState["approved"] | PirateRadioState["skipped"],
  slug: string,
): { article: PirateArticle; decidedAt: string } | undefined {
  return Object.values(records).find((record) => articleIdentitySlug(record.article) === slug);
}

function findSeenArticle(state: PirateRadioState, slug: string): PirateArticle | undefined {
  return Object.values(state.seen).find((article) => articleIdentitySlug(article) === slug);
}

function customTextStory(title: string, text: string, slug: string, now: Date): Story {
  const paragraphs = text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const contentBlocks: StoryContentBlock[] = paragraphs.map((paragraph) => ({
    type: "paragraph",
    text: paragraph,
  }));
  return {
    sourceUrl: `custom-text://local/${slug}`,
    title,
    text,
    contentBlocks,
    wordCount: text.split(/\s+/).filter(Boolean).length,
    characterCount: text.length,
    extractedAt: now.toISOString(),
  };
}

function librarySlugForArticle(article: PirateArticle, story: Story): string {
  return librarySlugForStory(article.sourceType, story, article.slug);
}

function libraryImageFields(
  story: Story,
  size: { imageWidth?: number; imageHeight?: number },
): {
  imagePath?: string;
  imageUrl?: string;
  imageOrigin?: Story["imageOrigin"];
  imageGenerated?: true;
  imageWidth?: number;
  imageHeight?: number;
} {
  return {
    imagePath: story.heroImagePath,
    imageUrl: story.heroImageUrl,
    imageOrigin: story.imageOrigin,
    ...(story.imageGenerated ? { imageGenerated: true } : {}),
    ...(size.imageWidth && size.imageHeight
      ? { imageWidth: size.imageWidth, imageHeight: size.imageHeight }
      : {}),
  };
}

async function storeStoryThumbnail(
  story: Story,
  input: {
    libraryDir: string;
    slug: string;
    summary?: string;
    extraUrls?: Array<string | undefined>;
    generate?: (prompt: string) => Promise<GeneratedThumbnail>;
  },
): Promise<{ costUsd: number; imageWidth?: number; imageHeight?: number }> {
  const stored = await ensureArticleThumbnail({
    pageUrl: story.sourceUrl,
    title: story.title,
    summary: input.summary,
    libraryDir: input.libraryDir,
    slug: input.slug,
    candidates: mergeThumbnailCandidates(story.sourceUrl, [
      story.thumbnailCandidates,
      story.heroImageOriginalUrl,
      ...(input.extraUrls ?? []),
    ]),
    generate: input.generate,
    canGenerate: Boolean(input.generate),
  });
  if (!stored.thumbnail) return { costUsd: 0 };
  applyThumbnail(story, stored.thumbnail);
  return {
    costUsd: stored.thumbnail.generated ? stored.thumbnail.estimatedCostUsd ?? 0 : 0,
    imageWidth: stored.thumbnail.cardWidth,
    imageHeight: stored.thumbnail.cardHeight,
  };
}

function applyThumbnail(story: Story, stored: StoredThumbnail): void {
  story.heroImagePath = stored.imagePath;
  story.heroImageUrl = stored.imageUrl;
  story.imageOrigin = stored.origin;
  if (stored.originalUrl) story.heroImageOriginalUrl = stored.originalUrl;
  if (stored.generated) story.imageGenerated = true;
  else delete story.imageGenerated;
}

async function tryWriteAlignment(
  libraryDir: string,
  slug: string,
  ttsResult: TtsResult,
  transcribe?: (audioPath: string) => Promise<AlignmentResult>,
): Promise<{ alignmentPath: string; alignmentUrl: string } | undefined> {
  try {
    return await writeAlignment({
      libraryDir,
      slug,
      audioPath: ttsResult.outputPath,
      transcribe,
      ...(ttsResult.words ? { words: ttsResult.words } : {}),
    });
  } catch (error) {
    console.warn(`[pirate-radio] alignment failed for ${slug}: ${(error as Error).message}`);
    return undefined;
  }
}

async function refreshAlignment(input: {
  libraryDir: string;
  item: LibraryItem;
  audioPath: string;
  enableAlignment: boolean;
  regenerateAudio: boolean;
  words?: TtsResult["words"];
  transcribe?: (audioPath: string) => Promise<AlignmentResult>;
}): Promise<{ alignmentPath: string; alignmentUrl: string } | undefined> {
  const existingPath = input.item.alignmentPath ?? alignmentFilePath(input.libraryDir, input.item.slug);
  const existingWords = await readAlignmentWords(existingPath);
  const existing = existingWords
    ? {
        alignmentPath: existingPath,
        alignmentUrl: input.item.alignmentUrl ?? `/alignment/${input.item.slug}.json`,
      }
    : undefined;

  if (!input.enableAlignment) {
    return existing ?? (input.item.hasAlignment && input.item.alignmentPath && input.item.alignmentUrl
      ? { alignmentPath: input.item.alignmentPath, alignmentUrl: input.item.alignmentUrl }
      : undefined);
  }

  if (!input.regenerateAudio && existing) {
    return existing;
  }

  try {
    return await writeAlignment({
      libraryDir: input.libraryDir,
      slug: input.item.slug,
      audioPath: input.audioPath,
      transcribe: input.transcribe,
      ...(input.words ? { words: input.words } : {}),
    });
  } catch (error) {
    console.warn(`[pirate-radio] alignment failed for ${input.item.slug}: ${(error as Error).message}`);
    return input.regenerateAudio ? undefined : existing;
  }
}
