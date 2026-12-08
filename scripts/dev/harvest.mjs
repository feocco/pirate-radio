import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = (name) => join(repoRoot, "dist", "src", name);
const assetsDir = process.env.HARVEST_ASSETS_DIR ?? join(repoRoot, "scripts", "dev", "seed-assets");
const PER_FEED = Number(process.env.HARVEST_PER_FEED ?? 1);
const MAX_CHARS = Number(process.env.HARVEST_MAX_CHARS ?? 2600);
const HARVEST_FETCH_TIMEOUT_MS = 30_000;
const KEEP_CUSTOM = process.env.HARVEST_KEEP_CUSTOM_TEXT !== "0";

export function devStackRefusal(env = process.env) {
  if (env.PIRATE_RADIO_DEV_STACK === "1" && env.NODE_ENV !== "production") return undefined;
  return "dev-only tool. Set PIRATE_RADIO_DEV_STACK=1 and ensure NODE_ENV!=production.";
}

export async function appendKeptCustomText(entries, readExisting) {
  try {
    const existing = JSON.parse(await readExisting());
    for (const spec of existing) {
      if (spec.sourceType === "custom-text" && !entries.some((entry) => entry.slug === spec.slug)) {
        entries.push(spec);
      }
    }
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
  }
  return entries;
}

let config;
let provider;
let fetchArticleFeeds;
let extractStoryFromHtml;
let cacheStoryImage;
let storySlug;

function truncate(text) {
  if (text.length <= MAX_CHARS) return text;
  const cut = text.slice(0, MAX_CHARS);
  const at = cut.lastIndexOf("\n\n");
  return (at > 600 ? cut.slice(0, at) : cut).trim();
}

async function fetchHtml(url) {
  const res = await fetch(url, {
    headers: { accept: "text/html,application/xhtml+xml", "user-agent": "pirate-radio/0.1" },
    signal: AbortSignal.timeout(HARVEST_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`fetch ${url} -> ${res.status}`);
  return res.text();
}

async function harvestItem(article, index) {
  let story;
  try {
    story = extractStoryFromHtml(await fetchHtml(article.url), article.url);
  } catch (error) {
    console.warn(`[harvest] page extract failed for ${article.url}: ${error.message}; using RSS summary`);
    const text = (article.description || article.title).trim();
    story = { sourceUrl: article.url, title: article.title, author: article.author, text, contentBlocks: [{ type: "paragraph", text }], wordCount: text.split(/\s+/).filter(Boolean).length, characterCount: text.length };
  }
  const slug = storySlug({ sourceUrl: story.sourceUrl, title: story.title });
  const text = truncate(story.text.trim());

  let imageFile = null;
  const heroUrl = story.heroImageOriginalUrl;
  if (heroUrl) {
    try {
      const cached = await cacheStoryImage({ libraryDir: assetsDir, slug, imageUrl: heroUrl });
      if (cached) imageFile = basename(cached.imagePath);
    } catch (error) {
      console.warn(`[harvest] image download failed for ${slug}: ${error.message}`);
    }
  }

  const audioFile = `${slug}.mp3`;
  await mkdir(join(assetsDir, "audio"), { recursive: true });
  await provider.synthesize({ title: story.title, text, outputPath: join(assetsDir, "audio", audioFile), allowOverBudget: false });

  return {
    slug,
    title: story.title,
    author: (story.author && story.author.trim()) || (article.author && article.author.trim()) || null,
    sourceName: article.sourceName ?? "Feed",
    sourceType: article.sourceType ?? "substack",
    url: story.sourceUrl,
    tagline: (story.tagline && story.tagline.trim()) || (article.description && article.description.trim()) || null,
    publishedOffsetDays: index * 2,
    audio: audioFile,
    image: imageFile,
    progress: index === 0 ? { positionSeconds: 100, durationSeconds: 100, ended: true }
      : index === 1 ? { positionSeconds: 42, durationSeconds: 210, ended: false } : null,
    text,
  };
}

async function main() {
  const configMod = await import(dist("config.js"));
  const feedMod = await import(dist("feed.js"));
  const extractorMod = await import(dist("extractor.js"));
  const assetsMod = await import(dist("assets.js"));
  const ttsMod = await import(dist("tts/index.js"));
  const outputMod = await import(dist("output.js"));
  config = configMod.configFromEnv();
  fetchArticleFeeds = feedMod.fetchArticleFeeds;
  extractStoryFromHtml = extractorMod.extractStoryFromHtml;
  cacheStoryImage = assetsMod.cacheStoryImage;
  storySlug = outputMod.storySlug;
  if (!process.env.XAI_API_KEY) {
    console.error("[harvest] XAI_API_KEY is required to synthesize audio.");
    process.exit(1);
  }
  provider = ttsMod.createTtsProvider();

  await mkdir(join(assetsDir, "audio"), { recursive: true });
  await mkdir(join(assetsDir, "images"), { recursive: true });

  const articles = await fetchArticleFeeds(config.feeds);
  const bySource = new Map();
  for (const article of articles) {
    const key = article.sourceName ?? article.sourceType ?? "feed";
    const list = bySource.get(key) ?? [];
    if (list.length < PER_FEED) {
      list.push(article);
      bySource.set(key, list);
    }
  }
  const chosen = [...bySource.values()].flat();
  console.log(`[harvest] selected ${chosen.length} real article(s) from ${bySource.size} feed source(s)`);

  const entries = [];
  let index = 0;
  for (const article of chosen) {
    try {
      const entry = await harvestItem(article, index);
      entries.push(entry);
      console.log(`[harvest] wrote fixture: ${entry.slug} ("${entry.title}")${entry.image ? " [+image]" : " [no image]"}`);
      index += 1;
    } catch (error) {
      console.error(`[harvest] failed for ${article.url}: ${error.message}`);
    }
  }

  if (KEEP_CUSTOM) {
    await appendKeptCustomText(entries, () => readFile(join(assetsDir, "articles.json"), "utf8"));
  }

  await writeFile(join(assetsDir, "articles.json"), `${JSON.stringify(entries, null, 2)}\n`, "utf8");
  console.log(`[harvest] done. ${entries.length} entries written to ${join(assetsDir, "articles.json")}`);
}

function invokedAsCli() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (invokedAsCli()) {
  const refusal = devStackRefusal();
  if (refusal) {
    console.error(`[harvest] refusing to run: ${refusal}`);
    process.exit(1);
  }
  await main();
}
