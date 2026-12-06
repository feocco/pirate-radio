import { describe, expect, test } from "vitest";
import { collectLibrarySlugIssues, pathOnlyLibrarySlugIssues } from "../src/checks/librarySlug.js";
import {
  articleIdentitySlug,
  hostScopedSlug,
  librarySlugForStory,
  storySlug,
} from "../src/slug.js";

const DARIO = "https://darioamodei.com/post/we-must-pace-the-frontier";
const OTHER = "https://example.com/post/we-must-pace-the-frontier";

describe("library slugs", () => {
  test("cloud-extract keeps the host and feed articles keep the path slug", () => {
    expect(hostScopedSlug(DARIO)).toBe("darioamodei-com-we-must-pace-the-frontier");
    expect(storySlug({ sourceUrl: DARIO, title: "Pace" })).toBe(storySlug({ sourceUrl: OTHER, title: "Pace" }));
    expect(librarySlugForStory("cloud-extract", { sourceUrl: DARIO, title: "Pace" })).toBe(
      "darioamodei-com-we-must-pace-the-frontier",
    );
    expect(librarySlugForStory("cloud-extract", { sourceUrl: OTHER, title: "Pace" })).toBe(
      "example-com-we-must-pace-the-frontier",
    );
    expect(librarySlugForStory("substack", {
      sourceUrl: "https://www.hyperdimensional.co/p/test-story",
      title: "Test",
    })).toBe("test-story");
    expect(articleIdentitySlug({ url: DARIO, sourceType: "cloud-extract" })).toBe(
      "darioamodei-com-we-must-pace-the-frontier",
    );
    expect(articleIdentitySlug({ url: DARIO, slug: "already-stored", sourceType: "cloud-extract" })).toBe(
      "already-stored",
    );
  });

  test("src no longer derives a library slug from the path alone", () => {
    expect(collectLibrarySlugIssues()).toEqual([]);
  });

  test("the pre-fix workflow in e17e59c is rejected", () => {
    const historical = [
      "const slug = storySlug(story);",
      "return article.slug ?? basename(new URL(article.url).pathname);",
    ].join("\n");
    const messages = pathOnlyLibrarySlugIssues("src/workflow.ts", historical).map((issue) => issue.message);
    expect(messages.some((message) => message.includes("librarySlugForStory"))).toBe(true);
    expect(messages.some((message) => message.includes("articleIdentitySlug"))).toBe(true);
  });
});
