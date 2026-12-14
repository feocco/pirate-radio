import { describe, expect, test } from "vitest";
import { cardUrlCopyIssues, collectCardUrlIssues } from "../src/checks/cardUrl.js";

const HAND_COPIED_CARD_URL = `export const libraryCardImageUrlScript = \`function libraryCardImageUrl(imageUrl) {
  const suffix = ".card.webp";
  return "/images/" + stem + suffix;
}\`;

const cardSuffix = ".card.webp";

export function libraryCardImageUrl(imageUrl: string): string {
  return \`/images/\${stem}\${cardSuffix}\`;
}
`;

const PREVIOUS_READER = `import { libraryCardImageUrl, libraryCardImageUrlScript } from "./cardImage.js";
    \${libraryCardImageUrlScript}
    const src = storedSrc ? (libraryCardImageUrl(storedSrc) || storedSrc) : "";
`;

describe("card URL source", () => {
  test("server and reader share libraryCardImageUrl", () => {
    expect(collectCardUrlIssues()).toEqual([]);
  });

  test("the hand-copied card URL script is rejected", () => {
    const issues = cardUrlCopyIssues("src/cardImage.ts", HAND_COPIED_CARD_URL);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toContain("libraryCardImageUrl.toString()");
  });

  test("a reader that inlines a second script is rejected", () => {
    const issues = cardUrlCopyIssues("src/reader.ts", PREVIOUS_READER);
    expect(issues.map((issue) => issue.message).join("\n")).toContain("libraryCardImageUrl.toString()");
  });
});
