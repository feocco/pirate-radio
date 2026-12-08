import { mkdir, writeFile } from "node:fs/promises";
import { writeJsonAtomic } from "./atomicWrite.js";
import { join } from "node:path";
import { storySlug } from "./slug.js";
import type { Story, WrittenStoryOutputs } from "./types.js";

export { storySlug };

export async function writeStoryOutputs(
  story: Story,
  outputRoot = "output",
): Promise<WrittenStoryOutputs> {
  const slug = storySlug(story);
  const textDir = join(outputRoot, "text");
  const jsonDir = join(outputRoot, "json");
  await mkdir(textDir, { recursive: true });
  await mkdir(jsonDir, { recursive: true });

  const textPath = join(textDir, `${slug}.txt`);
  const jsonPath = join(jsonDir, `${slug}.json`);

  await writeFile(textPath, `${story.title}\n\n${story.text}\n`, "utf8");
  await writeJsonAtomic(jsonPath, story);

  return { slug, textPath, jsonPath };
}

