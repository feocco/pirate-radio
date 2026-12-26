import { describe, expect, test } from "vitest";
import { renderAdminHtml, renderArticleHtml, renderReaderHtml } from "../src/reader.js";
import type { LibraryItem } from "../src/library.js";
import type { Story } from "../src/types.js";
import { adminUser, memberUser } from "./support/fakes.js";

const story: Story = {
  sourceUrl: "https://example.com/test-story",
  title: "The Test Story",
  text: "First paragraph.",
  wordCount: 2,
  characterCount: 16,
  extractedAt: "2026-06-23T01:00:00.000Z",
};

const item: LibraryItem = {
  slug: "test-story",
  title: story.title,
  sourceUrl: story.sourceUrl,
  publishedAt: "Tue, 23 Jun 2026 12:00:00 GMT",
  generatedAt: "2026-06-23T12:01:00.000Z",
  audioPath: "/data/library/audio/test-story.mp3",
  audioUrl: "/audio/test-story.mp3",
  jsonPath: "/data/library/stories/test-story.json",
  textPath: "/data/library/text/test-story.txt",
  estimatedCostUsd: 0.01,
  wordCount: 2,
  characterCount: 16,
  audioBytes: 100,
};

function pages(user: typeof adminUser | typeof memberUser, isAdmin: boolean) {
  return [
    renderReaderHtml(user, "https://auth.example.com/if/user/#/settings"),
    renderArticleHtml(story, item, { user, isAdmin, identitySettingsUrl: "https://auth.example.com/if/user/#/settings" }),
    renderAdminHtml(user, "https://auth.example.com/if/user/#/settings"),
  ];
}

describe("account menu", () => {
  test("puts Admin in the signed-in account menu for admins and keeps it off the header", () => {
    for (const html of pages(adminUser, true)) {
      expect(html).toContain('id="account-menu"');
      expect(html).toContain('aria-haspopup="menu"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('href="/admin"');
      expect(html).toContain(">Admin</a>");
      expect(html).toContain(">Edit profile</a>");
      expect(html).toContain('id="theme-toggle"');
      expect(html).toContain(">Log out</button>");
      expect(html).not.toContain('class="navlink');
      expect(html).not.toContain('aria-label="Primary"');
      expect(html).toMatch(/id="account-menu"[\s\S]*href="\/admin"/);
    }
  });

  test("hides Admin from authenticated non-admins", () => {
    for (const html of [renderReaderHtml(memberUser), renderArticleHtml(story, item, { user: memberUser, isAdmin: false })]) {
      expect(html).toContain('id="account-menu"');
      expect(html).toContain(">Log out</button>");
      expect(html).not.toContain('href="/admin"');
      expect(html).not.toContain(">Admin</a>");
      expect(html).not.toContain('class="navlink');
    }
  });

  test("closes the account menu with Escape and restores focus to the trigger", () => {
    const html = renderReaderHtml(adminUser);
    expect(html).toContain('event.key === "Escape"');
    expect(html).toContain("accountTrigger.focus()");
  });
});
