export const pageThumbnailOrigins = ["og", "twitter", "jsonld", "image_src", "article", "override"] as const;
export const thumbnailOrigins = [...pageThumbnailOrigins, "generated", "placeholder"] as const;

export type PageThumbnailOrigin = (typeof pageThumbnailOrigins)[number];
export type ThumbnailOrigin = (typeof thumbnailOrigins)[number];

export interface ThumbnailCandidate {
  url: string;
  origin: PageThumbnailOrigin;
}

export interface Story {
  sourceUrl: string;
  title: string;
  author?: string;
  tagline?: string;
  heroImageOriginalUrl?: string;
  heroImagePath?: string;
  heroImageUrl?: string;
  thumbnailCandidates?: ThumbnailCandidate[];
  imageOrigin?: ThumbnailOrigin;
  imageGenerated?: boolean;
  sectionTitles?: string[];
  contentBlocks?: StoryContentBlock[];
  text: string;
  wordCount: number;
  characterCount: number;
  extractedAt: string;
}

export type StoryContentBlockType = "paragraph" | "heading" | "list" | "quote";

export interface StoryContentBlock {
  type: StoryContentBlockType;
  text: string;
}

export interface WrittenStoryOutputs {
  slug: string;
  textPath: string;
  jsonPath: string;
}
