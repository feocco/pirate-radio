import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { PirateRadioConfig } from "../src/config.js";
import { appendLibraryItem } from "../src/library.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { contrastRatio } from "../src/theme.js";
import { FakeAuthenticator, MemoryStore, adminUser } from "./support/fakes.js";

const seedDir = join(dirname(fileURLToPath(import.meta.url)), "../scripts/dev/seed-assets");
const REGULATORS = {
  slug: "regulators-discover-the-data-center",
  title: "Regulators Discover the Data Center",
};
const GENERALIST = "return-of-the-generalist-engineer";

interface SeedSpec {
  slug: string;
  title: string;
  author?: string | null;
  sourceName: string;
  url: string;
  tagline?: string;
  audio: string;
  image?: string;
  text: string;
  blocks?: unknown[];
  progress?: { positionSeconds: number; durationSeconds: number; ended?: boolean } | null;
}

async function currentWordBand(page: Page) {
  return page.evaluate(() => {
    const current = document.querySelector(".word.current");
    if (!current) return undefined;
    const box = current.getBoundingClientRect();
    const dock = document.getElementById("listen-dock");
    const dockHeight = dock && !dock.hidden ? dock.getBoundingClientRect().height + 12 : 0;
    const height = (window.visualViewport?.height ?? window.innerHeight) - dockHeight;
    const center = (box.top + box.bottom) / 2;
    return { center, height, inBand: center >= height * 0.3 && center <= height * 0.7 };
  });
}

async function bodyContrast(page: Page) {
  return page.evaluate(() => {
    const parse = (value: string) => {
      const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      return match ? [Number(match[1]), Number(match[2]), Number(match[3])] as const : [0, 0, 0] as const;
    };
    const hex = (rgb: readonly [number, number, number]) =>
      `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    return {
      ink: hex(parse(getComputedStyle(document.body).color)),
      paper: hex(parse(getComputedStyle(document.body).backgroundColor)),
    };
  });
}

describe.skipIf(!existsSync(chromium.executablePath()))("reader look in Chromium", () => {
  const store = new MemoryStore();
  let browser: Browser;
  let baseUrl: string;
  let libraryDir: string | undefined;
  let server: ReturnType<typeof createServer> | undefined;

  beforeAll(async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-look-"));
    for (const dir of ["audio", "stories", "alignment", "text", "images"]) await mkdir(join(libraryDir, dir));
    const specs = JSON.parse(await readFile(join(seedDir, "articles.json"), "utf8")) as SeedSpec[];
    for (const spec of specs) {
      await copyFile(join(seedDir, "audio", spec.audio), join(libraryDir, "audio", `${spec.slug}.mp3`));
      await copyFile(join(seedDir, "alignment", `${spec.slug}.json`), join(libraryDir, "alignment", `${spec.slug}.json`));
      if (spec.image) await copyFile(join(seedDir, "images", spec.image), join(libraryDir, "images", spec.image));
      await writeFile(join(libraryDir, "stories", `${spec.slug}.json`), JSON.stringify({
        sourceUrl: spec.url,
        title: spec.title,
        author: spec.author ?? undefined,
        tagline: spec.tagline,
        text: spec.text,
        contentBlocks: spec.blocks,
        wordCount: spec.text.split(/\s+/).length,
        characterCount: spec.text.length,
        extractedAt: "2026-07-13T00:00:00.000Z",
      }));
      await writeFile(join(libraryDir, "text", `${spec.slug}.txt`), spec.text);
      await appendLibraryItem(libraryDir, {
        slug: spec.slug,
        title: spec.title,
        author: spec.author ?? undefined,
        sourceName: spec.sourceName,
        sourceUrl: spec.url,
        audioPath: join(libraryDir, "audio", `${spec.slug}.mp3`),
        jsonPath: join(libraryDir, "stories", `${spec.slug}.json`),
        textPath: join(libraryDir, "text", `${spec.slug}.txt`),
        alignmentPath: join(libraryDir, "alignment", `${spec.slug}.json`),
        alignmentUrl: `/alignment/${spec.slug}.json`,
        hasAlignment: true,
        imagePath: spec.image ? join(libraryDir, "images", spec.image) : undefined,
        imageUrl: spec.image ? `/images/${spec.image}` : undefined,
        publishedAt: "",
        generatedAt: "2026-07-13T00:00:00.000Z",
        estimatedCostUsd: 0,
        wordCount: spec.text.split(/\s+/).length,
        characterCount: spec.text.length,
      });
      if (spec.progress) {
        await store.saveProgress(
          adminUser.id,
          spec.slug,
          spec.progress.positionSeconds,
          spec.progress.durationSeconds,
          spec.progress.ended ?? false,
        );
      }
    }
    const config = {
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1",
      libraryDir,
      enableAlignment: true,
    } as PirateRadioConfig;
    const handler = createPirateRadioRequestHandler({ config, store, authenticator: new FakeAuthenticator() });
    const listening = createServer((request, response) => void handler(request, response));
    server = listening;
    await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
    baseUrl = config.publicBaseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
    browser = await chromium.launch();
  });

  beforeEach(async () => {
    const specs = JSON.parse(await readFile(join(seedDir, "articles.json"), "utf8")) as SeedSpec[];
    store.progressRows.clear();
    for (const spec of specs) {
      if (!spec.progress) continue;
      await store.saveProgress(
        adminUser.id,
        spec.slug,
        spec.progress.positionSeconds,
        spec.progress.durationSeconds,
        spec.progress.ended ?? false,
      );
    }
  });

  afterAll(async () => {
    await browser?.close();
    const listening = server;
    if (listening) await new Promise((resolve) => listening.close(resolve));
    if (libraryDir) await rm(libraryDir, { recursive: true, force: true });
  });

  test.each([
    { width: 412, height: 800 },
    { width: 1280, height: 900 },
  ])("shows the listen dock resume surface, rounded cards, and a persistent dock at $width px", async (viewport) => {
    const page = await browser.newPage({ viewport, colorScheme: "light" });
    try {
      await page.goto(`${baseUrl}/`);
      await page.locator("#listen-dock").waitFor();
      expect(await page.locator("#continue-listening").count()).toBe(0);
      const beforePlay = await page.evaluate(() => ({
        dock: document.getElementById("listen-dock-status")?.textContent ?? "",
        title: document.getElementById("listen-dock-title")?.textContent ?? "",
        paused: (window as unknown as { __pirateRadioDock?: { audio: HTMLAudioElement } }).__pirateRadioDock?.audio.paused,
      }));
      expect(beforePlay.paused).toBe(true);
      expect(beforePlay.title).toBe(REGULATORS.title);
      expect(beforePlay.dock).toMatch(/^Resume · \d+ min left$/);
      const radius = await page.locator(".item").first().evaluate((node) => Number.parseFloat(getComputedStyle(node).borderRadius));
      expect(radius).toBeGreaterThanOrEqual(16);

      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => {
        const audio = (window as unknown as { __pirateRadioDock?: { audio: HTMLAudioElement } }).__pirateRadioDock?.audio;
        return Boolean(audio && !audio.paused && audio.currentTime >= 40);
      }, null, { timeout: 10000 });
      const resumedAt = await page.evaluate(() => (window as unknown as { __pirateRadioDock: { audio: HTMLAudioElement } }).__pirateRadioDock.audio.currentTime);
      expect(resumedAt).toBeGreaterThanOrEqual(40);
      expect(resumedAt).toBeLessThan(55);

      const beforeNav = await page.evaluate(() => {
        const audio = (window as unknown as { __pirateRadioDock: { audio: HTMLAudioElement } }).__pirateRadioDock.audio;
        return { t: audio.currentTime, paused: audio.paused };
      });
      await page.locator(`.item h2 a[href="/article/${REGULATORS.slug}"]`).click();
      await page.waitForURL(`${baseUrl}/article/${REGULATORS.slug}`);
      await page.locator("#listen-dock").waitFor();
      const afterArticle = await page.evaluate(() => {
        const audio = (window as unknown as { __pirateRadioDock: { audio: HTMLAudioElement } }).__pirateRadioDock.audio;
        return { t: audio.currentTime, paused: audio.paused };
      });
      expect(afterArticle.paused).toBe(false);
      expect(afterArticle.t + 0.4).toBeGreaterThanOrEqual(beforeNav.t);
      expect(await page.locator("#add-open").isHidden()).toBe(true);

      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => (window as unknown as { __pirateRadioDock: { audio: HTMLAudioElement } }).__pirateRadioDock.audio.paused);
      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => !(window as unknown as { __pirateRadioDock: { audio: HTMLAudioElement } }).__pirateRadioDock.audio.paused);

      const bar = page.locator("#article-player .shk-bar");
      const box = await bar.boundingBox();
      expect(box).toBeTruthy();
      await bar.click({ position: { x: Math.max(1, (box?.width ?? 40) * 0.2), y: Math.max(1, (box?.height ?? 8) / 2) } });
      await page.waitForFunction(() => {
        const audio = (window as unknown as { __pirateRadioDock: { audio: HTMLAudioElement } }).__pirateRadioDock.audio;
        return audio.currentTime < 20;
      });

      await page.getByRole("link", { name: "Pirate Radio home" }).click();
      await page.waitForURL(`${baseUrl}/`);
      await page.locator(".item").first().waitFor();
      const afterLibrary = await page.evaluate(() => {
        const audio = (window as unknown as { __pirateRadioDock: { audio: HTMLAudioElement } }).__pirateRadioDock.audio;
        return { t: audio.currentTime, paused: audio.paused };
      });
      expect(afterLibrary.paused).toBe(false);
      expect(await page.locator("#add-open").isVisible()).toBe(true);

      await page.locator("#listen-dock-open").click();
      await page.waitForURL(`${baseUrl}/article/${REGULATORS.slug}`);
      await page.getByRole("link", { name: "Pirate Radio home" }).click();
      await page.waitForURL(`${baseUrl}/`);
      await page.locator(".item").last().waitFor();

      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const clear = await page.evaluate(() => {
        const dock = document.getElementById("listen-dock")!.getBoundingClientRect();
        const items = document.querySelectorAll(".item");
        const last = items[items.length - 1]!.getBoundingClientRect();
        return { dockTop: dock.top, lastBottom: last.bottom };
      });
      expect(clear.lastBottom).toBeLessThanOrEqual(clear.dockTop + 1);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("shows saved progress minutes left on the listen dock before playback", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
    try {
      await page.goto(`${baseUrl}/`);
      await page.locator("#listen-dock").waitFor();
      const times = await page.evaluate(() => ({
        dock: document.getElementById("listen-dock-status")?.textContent ?? "",
        paused: (window as unknown as { __pirateRadioDock?: { audio: HTMLAudioElement } }).__pirateRadioDock?.audio.paused,
        dockTitle: document.getElementById("listen-dock-title")?.textContent ?? "",
        card: Boolean(document.getElementById("continue-listening")),
      }));
      expect(times.paused).toBe(true);
      expect(times.card).toBe(false);
      expect(times.dockTitle).toBe(REGULATORS.title);
      expect(times.dock).toBe("Resume · 3 min left");
    } finally {
      await page.close();
    }
  });

  test.each([
    { width: 412, height: 800 },
    { width: 1280, height: 900 },
  ])("never shows the Continue listening card and the listen dock together at $width px", async (viewport) => {
    const page = await browser.newPage({ viewport, colorScheme: "light" });
    try {
      await page.goto(`${baseUrl}/`);
      await page.locator("#listen-dock").waitFor();
      const surfaces = await page.evaluate(() => ({
        card: Boolean(document.getElementById("continue-listening")),
        dockHidden: document.getElementById("listen-dock")?.hidden ?? true,
        dock: document.getElementById("listen-dock-status")?.textContent ?? "",
      }));
      expect(surfaces.card && !surfaces.dockHidden).toBe(false);
      expect(surfaces.dockHidden).toBe(false);
      expect(surfaces.dock).toMatch(/^Resume · \d+ min left$/);
    } finally {
      await page.close();
    }
  });

  test("keeps dock minutes left after in-app navigation from the library to the article", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
    try {
      await page.goto(`${baseUrl}/`);
      await page.locator("#listen-dock").waitFor();
      const library = await page.evaluate(() => ({
        dock: document.getElementById("listen-dock-status")?.textContent ?? "",
        paused: (window as unknown as { __pirateRadioDock?: { audio: HTMLAudioElement } }).__pirateRadioDock?.audio.paused,
        title: document.getElementById("listen-dock-title")?.textContent ?? "",
      }));
      expect(library.paused).toBe(true);
      expect(library.title).toBe(REGULATORS.title);
      expect(library.dock).toMatch(/^Resume · \d+ min left$/);

      await page.locator(`.item h2 a[href="/article/${REGULATORS.slug}"]`).click();
      await page.waitForURL(`${baseUrl}/article/${REGULATORS.slug}`);
      await page.locator("#listen-dock").waitFor();
      const article = await page.evaluate(() => ({
        dock: document.getElementById("listen-dock-status")?.textContent ?? "",
        paused: (window as unknown as { __pirateRadioDock?: { audio: HTMLAudioElement } }).__pirateRadioDock?.audio.paused,
        currentTime: (window as unknown as { __pirateRadioDock?: { audio: HTMLAudioElement } }).__pirateRadioDock?.audio.currentTime,
        title: document.getElementById("listen-dock-title")?.textContent ?? "",
      }));
      expect(article.paused).toBe(true);
      expect(article.title).toBe(REGULATORS.title);
      expect(article.dock).toBe(library.dock);
    } finally {
      await page.close();
    }
  });

  test("keeps the article end and spoken line clear of the dock, including a safe-area inset", async () => {
    const page = await browser.newPage({ viewport: { width: 412, height: 640 }, colorScheme: "light" });
    try {
      await page.goto(`${baseUrl}/article/${REGULATORS.slug}`);
      await page.locator("#listen-dock").waitFor();
      await page.evaluate(() => {
        const measured = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--dock-measured")) || 0;
        document.documentElement.style.setProperty("--dock-measured", `${measured + 34}px`);
        const dock = document.getElementById("listen-dock");
        if (dock) dock.style.bottom = "34px";
      });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const articleClear = await page.evaluate(() => {
        const dock = document.getElementById("listen-dock")!.getBoundingClientRect();
        const body = document.getElementById("story-body")!.getBoundingClientRect();
        return { dockTop: dock.top, bodyBottom: body.bottom };
      });
      expect(articleClear.bodyBottom).toBeLessThanOrEqual(articleClear.dockTop + 1);

      await page.goto(`${baseUrl}/article/${GENERALIST}`);
      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => document.querySelector(".word.current"), null, { timeout: 10000 });
      await page.waitForTimeout(800);
      const follow = await currentWordBand(page);
      expect(follow?.inBand).toBe(true);
    } finally {
      await page.close();
    }
  }, 20_000);

  test("toggles theme from the account menu, persists it, and meets AA contrast", { timeout: 20_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: "dark" });
    try {
      await page.goto(`${baseUrl}/`);
      await page.evaluate(() => localStorage.removeItem("pirate-radio-theme"));
      await page.reload();
      expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBeNull();
      const systemPaper = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(systemPaper).toBe("rgb(18, 17, 13)");

      await page.locator("#account-trigger").click();
      await page.locator("#theme-toggle").click();
      expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBe("light");
      await page.reload();
      expect(await page.evaluate(() => localStorage.getItem("pirate-radio-theme"))).toBe("light");
      expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBe("light");

      for (const theme of ["light", "dark"] as const) {
        await page.evaluate((next) => {
          localStorage.setItem("pirate-radio-theme", next);
          document.documentElement.setAttribute("data-theme", next);
        }, theme);
        const colors = await bodyContrast(page);
        expect(contrastRatio(colors.ink, colors.paper), `${theme} body contrast`).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      await page.close();
    }
  });

  test("self-hosts Inter and Newsreader with swap and keeps font CLS at or below 0.1", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      await page.goto(`${baseUrl}/article/${GENERALIST}`);
      await page.evaluate(() => document.fonts.ready);
      const fonts = await page.evaluate(() => ({
        body: getComputedStyle(document.body).fontFamily,
        story: getComputedStyle(document.getElementById("story-body")!).fontFamily,
        faces: [...document.fonts].map((face) => `${face.family} ${face.status}`),
      }));
      expect(fonts.body).toMatch(/Inter/i);
      expect(fonts.story).toMatch(/Newsreader/i);
      const html = await page.content();
      expect(html).toContain("font-display: swap");
      expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic|use\.typekit/);
      const fontResponse = await page.request.get(`${baseUrl}/fonts/Newsreader.woff2`);
      expect(fontResponse.status()).toBe(200);

      const cls = await page.evaluate(async () => {
        let value = 0;
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
            if (!shift.hadRecentInput) value += shift.value ?? 0;
          }
        });
        observer.observe({ type: "layout-shift", buffered: true });
        await document.fonts.ready;
        observer.disconnect();
        return value;
      });
      expect(cls).toBeLessThanOrEqual(0.1);
    } finally {
      await page.close();
    }
  });

  test.each([
    { width: 768, height: 900 },
    { width: 900, height: 900 },
    { width: 1024, height: 900 },
    { width: 1280, height: 900 },
    { width: 1440, height: 900 },
    { width: 412, height: 800 },
  ])("keeps the playing article dock time and scrubber readable at $width px", async (viewport) => {
    const page = await browser.newPage({ viewport, colorScheme: "light" });
    try {
      await page.goto(`${baseUrl}/article/${REGULATORS.slug}`);
      await page.locator("#listen-dock").waitFor();
      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => {
        const audio = (window as unknown as { __pirateRadioDock?: { audio: HTMLAudioElement } }).__pirateRadioDock?.audio;
        return Boolean(audio && !audio.paused && audio.currentTime > 0);
      }, null, { timeout: 10000 });
      const layout = await page.evaluate(() => {
        const dock = document.getElementById("listen-dock");
        const time = document.querySelector("#article-player .shk-time");
        const now = document.querySelector("#article-player .shk-time_now");
        const duration = document.querySelector("#article-player .shk-time_duration");
        const bar = document.querySelector("#article-player .shk-bar");
        if (!dock || !time || !now || !duration || !bar) return null;
        const dockBox = dock.getBoundingClientRect();
        const barBox = bar.getBoundingClientRect();
        const readout = [now, duration].map((node) => {
          const box = node.getBoundingClientRect();
          const host = node.clientHeight > 0 ? node : time;
          const hostBox = (box.height > 0 ? node : time).getBoundingClientRect();
          const points = [
            [hostBox.left + 1, hostBox.top + 1],
            [hostBox.right - 1, hostBox.top + 1],
            [hostBox.left + hostBox.width / 2, hostBox.top + hostBox.height / 2],
            [hostBox.left + 1, hostBox.bottom - 1],
            [hostBox.right - 1, hostBox.bottom - 1],
          ];
          const covered = points.some(([x, y]) => {
            const hit = document.elementFromPoint(x, y);
            return !hit || !(host === hit || host.contains(hit) || time.contains(hit));
          });
          return {
            text: node.textContent ?? "",
            inside: hostBox.top >= dockBox.top - 0.5
              && hostBox.bottom <= dockBox.bottom + 0.5
              && hostBox.left >= dockBox.left - 0.5
              && hostBox.right <= dockBox.right + 0.5,
            clipped: host.scrollHeight > host.clientHeight,
            covered,
            scrollHeight: host.scrollHeight,
            clientHeight: host.clientHeight,
          };
        });
        return {
          text: `${now.textContent ?? ""} / ${duration.textContent ?? ""}`,
          inside: readout.every((part) => part.inside),
          clipped: readout.some((part) => part.clipped),
          covered: readout.some((part) => part.covered),
          barShare: barBox.width / dockBox.width,
          readout,
        };
      });
      expect(layout, `${viewport.width}px dock layout`).toBeTruthy();
      expect(layout?.text, `${viewport.width}px time readout`).toMatch(/\d:\d{2}/);
      expect(layout?.inside, `${viewport.width}px time inside dock ${JSON.stringify(layout)}`).toBe(true);
      expect(layout?.clipped, `${viewport.width}px time clipped ${JSON.stringify(layout)}`).toBe(false);
      expect(layout?.covered, `${viewport.width}px time covered ${JSON.stringify(layout)}`).toBe(false);
      if (viewport.width >= 768) {
        expect(layout?.barShare, `${viewport.width}px scrubber share of dock`).toBeGreaterThanOrEqual(0.5);
      }
    } finally {
      await page.close();
    }
  }, 30_000);
});
