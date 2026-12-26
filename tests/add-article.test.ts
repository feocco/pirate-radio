import { describe, expect, test } from "vitest";
import { articlePreviewFromStory, buildArticlePreview } from "../src/addArticle.js";
import { renderReaderHtml } from "../src/reader.js";
import type { Story } from "../src/types.js";

describe("add article preview", () => {
  test("a confirmed preview keeps the title and drops the article body", () => {
    const story = {
      title: "Harbor Lights After Midnight",
      author: "Quinn Fixture",
      tagline: "A fixture story",
      text: "The harbor lights flickered twice before the night shift began its slow walk along the pier.",
    } as Story;
    const preview = articlePreviewFromStory(story, {
      url: "http://pirate-radio-qa.substack.com/p/harbor",
      slug: "harbor",
      sourceName: "Pirate Radio Qa",
    });
    expect(preview).toEqual({
      ok: true,
      title: "Harbor Lights After Midnight",
      author: "Quinn Fixture",
      site: "Pirate Radio Qa",
      tagline: "A fixture story",
      url: "http://pirate-radio-qa.substack.com/p/harbor",
      slug: "harbor",
      confirmed: true,
    });
    expect(Object.keys(preview).sort()).toEqual([
      "author",
      "confirmed",
      "ok",
      "site",
      "slug",
      "tagline",
      "title",
      "url",
    ]);
    expect(JSON.stringify(preview)).not.toContain("flickered");
  });

  test("preview reads a public Substack page and does not fetch other sources", async () => {
    const calls: string[] = [];
    const extract = async (url: string) => {
      calls.push(url);
      return {
        title: "Harbor Lights After Midnight",
        author: "Quinn Fixture",
        tagline: "A fixture story",
      };
    };

    const substack = await buildArticlePreview("http://pirate-radio-qa.substack.com/p/harbor-lights", extract);
    expect(substack.status).toBe(200);
    expect(substack.body).toMatchObject({
      ok: true,
      confirmed: true,
      title: "Harbor Lights After Midnight",
      site: "Pirate Radio Qa",
    });
    expect(JSON.stringify(substack.body)).not.toContain("contentBlocks");
    expect(calls).toEqual(["http://pirate-radio-qa.substack.com/p/harbor-lights"]);

    const wires = await buildArticlePreview("https://www.piratewires.com/p/example-story", extract);
    expect(wires).toEqual({
      status: 200,
      body: {
        ok: true,
        title: "",
        author: "",
        site: "Pirate Wires",
        tagline: "",
        url: "https://www.piratewires.com/p/example-story",
        slug: "example-story",
        confirmed: false,
      },
    });

    const cloud = await buildArticlePreview("https://example.com/news/story", extract);
    expect(cloud.status).toBe(200);
    expect(cloud.body).toMatchObject({ ok: true, confirmed: false, site: "example.com" });
    expect(calls).toEqual(["http://pirate-radio-qa.substack.com/p/harbor-lights"]);

    const invalid = await buildArticlePreview("not a url", extract);
    expect(invalid).toEqual({ status: 400, body: { ok: false, error: "Enter a valid URL." } });
  });
});

describe("library add sheet", () => {
  test("the library opens one bottom sheet and does not link to the queue page", () => {
    const html = renderReaderHtml();
    expect(html).toContain('class="button add-fab"');
    expect(html).toContain("add-sheet");
    expect(html).toContain('id="add-dialog"');
    expect(html).toContain("Paste link from clipboard?");
    expect(html).toContain("/queue/preview");
    expect(html).toContain("/queue/convert-url");
    expect(html).toContain('event.key.toLowerCase() === "k"');
    expect(html).toContain("navigator.clipboard.readText");
    expect(html).toContain("clipboardButton.addEventListener");
    expect(html).toContain('input.addEventListener("paste"');
    expect(html).not.toContain("add-palette");
    expect(html).not.toContain('class="add-bar"');
    expect(html).not.toContain('href="/queue"');
    expect(html).not.toContain("Draft preview");
    expect(html).toContain("library-search");
  });
});
