import { describe, expect, test } from "vitest";
import {
  addArticlePreviewEnabled,
  addArticleVariantFromQuery,
  articlePreviewFromStory,
  buildArticlePreview,
} from "../src/addArticle.js";
import { renderReaderHtml } from "../src/reader.js";
import type { Story } from "../src/types.js";

const devEnv = { PIRATE_RADIO_DEV_STACK: "1", NODE_ENV: "development" } as NodeJS.ProcessEnv;

describe("add article preview gate", () => {
  test("stays off unless the dev stack is on and this process is not production", () => {
    expect(addArticlePreviewEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(addArticlePreviewEnabled({ PIRATE_RADIO_DEV_STACK: "1", NODE_ENV: "production" })).toBe(false);
    expect(addArticlePreviewEnabled({ NODE_ENV: "development" })).toBe(false);
    expect(addArticlePreviewEnabled(devEnv)).toBe(true);
    expect(addArticleVariantFromQuery("a", {} as NodeJS.ProcessEnv)).toBeUndefined();
    expect(addArticleVariantFromQuery("a", { PIRATE_RADIO_DEV_STACK: "1", NODE_ENV: "production" })).toBeUndefined();
    expect(addArticleVariantFromQuery("nope", devEnv)).toBeUndefined();
    expect(addArticleVariantFromQuery("a", devEnv)).toBe("a");
    expect(addArticleVariantFromQuery("b", devEnv)).toBe("b");
    expect(addArticleVariantFromQuery("c", devEnv)).toBe("c");
  });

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

describe("reader add prototypes", () => {
  test("the default library has no add control and still links to the queue", () => {
    const html = renderReaderHtml();
    expect(html).not.toContain('id="add-form"');
    expect(html).not.toContain('id="add-dialog"');
    expect(html).not.toContain("/queue/preview");
    expect(html).toContain('href="/queue"');
    expect(html).toContain("source-filter");
  });

  test("option A is a command palette that posts to the existing queue", () => {
    const html = renderReaderHtml(undefined, undefined, "a");
    expect(html).toContain('id="add-dialog"');
    expect(html).toContain("add-palette");
    expect(html).toContain('id="add-kbd">Ctrl K</kbd>');
    expect(html).toContain("Paste link from clipboard?");
    expect(html).toContain("/queue/preview");
    expect(html).toContain("/queue/convert-url");
    expect(html).toContain('href="/queue"');
    expect(html).not.toContain('class="button add-fab"');
    expect(html).toContain('event.key.toLowerCase() === "k"');
    expect(html).toContain("navigator.clipboard.readText");
    expect(html).toContain(".add-preview[hidden]");
    expect(html).toContain("flex-direction: column");
  });

  test("option B is an inline bar and option C is a sheet", () => {
    const bar = renderReaderHtml(undefined, undefined, "b");
    expect(bar).toContain('class="add-bar"');
    expect(bar).toContain("Paste link from clipboard?");
    expect(bar).not.toContain('id="add-dialog"');
    expect(bar).not.toContain('class="button add-fab"');
    expect(bar).toContain('href="/queue"');

    const sheet = renderReaderHtml(undefined, undefined, "c");
    expect(sheet).toContain('class="button add-fab"');
    expect(sheet).toContain("add-sheet");
    expect(sheet).toContain('id="add-dialog"');
    expect(sheet).toContain("Paste link from clipboard?");
    expect(sheet).toContain("/queue/convert-url");
    expect(sheet).toContain('href="/queue"');
  });
});
