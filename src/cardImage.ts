export const LIBRARY_CARD_MAX_EDGE = 600;
export const LIBRARY_CARD_WEBP_QUALITY = 75;
export const LIBRARY_CARD_CACHE_CONTROL = "private, max-age=604800";
export const CARD_ENCODE_LIMIT = 2;

export function libraryCardImageUrl(imageUrl: string): string {
  if (!imageUrl.startsWith("/images/")) return "";
  const filename = imageUrl.slice("/images/".length);
  if (!filename || filename.includes("/") || filename.includes("\\") || filename.includes("..")) return "";
  const suffix = ".card.webp";
  const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  if (filename.endsWith(suffix)) {
    return slug.test(filename.slice(0, -suffix.length)) ? imageUrl : "";
  }
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : "";
  if (!slug.test(stem)) return "";
  return `/images/${stem}${suffix}`;
}

export function libraryCardFilename(stem: string): string | undefined {
  const url = libraryCardImageUrl(`/images/${stem}.webp`);
  const prefix = `/images/${stem}.`;
  if (!url.startsWith(prefix)) return undefined;
  return url.slice("/images/".length);
}

export function libraryCardStem(cardFilename: string): string | undefined {
  const cardUrl = `/images/${cardFilename}`;
  if (libraryCardImageUrl(cardUrl) !== cardUrl) return undefined;
  const dot = cardFilename.indexOf(".");
  if (dot <= 0) return undefined;
  const stem = cardFilename.slice(0, dot);
  return libraryCardFilename(stem) === cardFilename ? stem : undefined;
}
