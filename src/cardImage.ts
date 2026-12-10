export const LIBRARY_CARD_MAX_EDGE = 600;
export const LIBRARY_CARD_WEBP_QUALITY = 75;
export const LIBRARY_CARD_CACHE_CONTROL = "private, max-age=604800";
export const CARD_ENCODE_LIMIT = 2;

export const libraryCardImageUrlScript = `function libraryCardImageUrl(imageUrl) {
  if (!imageUrl.startsWith("/images/")) return "";
  const filename = imageUrl.slice("/images/".length);
  if (!filename || filename.includes("/") || filename.includes("\\\\") || filename.includes("..")) return "";
  const suffix = ".card.webp";
  const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  if (filename.endsWith(suffix)) {
    return slug.test(filename.slice(0, -suffix.length)) ? imageUrl : "";
  }
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : "";
  if (!slug.test(stem)) return "";
  return "/images/" + stem + suffix;
}`;

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const cardSuffix = ".card.webp";

export function libraryCardImageUrl(imageUrl: string): string {
  if (!imageUrl.startsWith("/images/")) return "";
  const filename = imageUrl.slice("/images/".length);
  if (!filename || filename.includes("/") || filename.includes("\\") || filename.includes("..")) return "";
  if (filename.endsWith(cardSuffix)) {
    return slugPattern.test(filename.slice(0, -cardSuffix.length)) ? imageUrl : "";
  }
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : "";
  if (!slugPattern.test(stem)) return "";
  return `/images/${stem}${cardSuffix}`;
}

export function libraryCardStem(cardFilename: string): string | undefined {
  if (libraryCardImageUrl(`/images/${cardFilename}`) !== `/images/${cardFilename}`) return undefined;
  return cardFilename.slice(0, -cardSuffix.length);
}
