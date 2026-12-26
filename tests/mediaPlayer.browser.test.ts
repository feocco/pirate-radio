import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PirateRadioConfig } from "../src/config.js";
import { appendLibraryItem } from "../src/library.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { readPlayerRows } from "./playerLayout.js";
import { FakeAuthenticator, MemoryStore, adminUser } from "./support/fakes.js";

const QUIET_MS = 3_000;
const seedAudioDir = join(dirname(fileURLToPath(import.meta.url)), "../scripts/dev/seed-assets/audio");

// Shikwasa rounds with Math.round, so 58.320, 47.448, and 44.568 seconds display as 00:58, 00:47, and 00:45.
const knownClips = [
  ["Alpha", "notes-on-shipping-audio.mp3"],
  ["Bravo", "regulators-discover-the-data-center.mp3"],
  ["Charlie", "return-of-the-generalist-engineer.mp3"],
] as const;

const idleDurations = {
  Charlie: "00:00 / 00:58",
  Bravo: "00:42 / 00:47",
  Alpha: "00:20 / 00:45",
  Gap: "00:00 / --:--",
};

// Alpha is 20s into a 44.568s file. Bravo is 42s into a 47.448s file.
const savedProgress = {
  Charlie: { now: "00:00", played: 0, seekDisabled: true },
  Bravo: { now: "00:42", played: 42 / 47.448 * 100, seekDisabled: false },
  Alpha: { now: "00:20", played: 20 / 44.568 * 100, seekDisabled: false },
  Gap: { now: "00:00", played: 0, seekDisabled: true },
};

async function shownSeconds(time: Locator): Promise<number> {
  const [minutes, seconds] = (await time.textContent())!.split(":").map(Number);
  return minutes * 60 + seconds;
}

async function cardClock(card: Locator): Promise<string> {
  return card.locator(".shk-time").evaluate((node) => {
    const now = node.querySelector(".shk-time_now")?.textContent ?? "";
    const durationEl = node.querySelector(".shk-time_duration");
    const duration = durationEl?.textContent ?? "";
    const mark = durationEl
      ? getComputedStyle(durationEl, "::before").content.replace(/^["']|["']$/g, "")
      : "none";
    return mark && mark !== "none" ? `${now} ${mark} ${duration}` : `${now}${duration}`;
  });
}

async function forwardSeekDisabled(page: Page): Promise<boolean[]> {
  return page.locator(".item .shk-btn_forward").evaluateAll((buttons) => buttons.map((button) => button.hasAttribute("disabled")));
}

async function cardPlayback(card: Locator) {
  return card.evaluate((section) => {
    const played = section.querySelector(".shk-bar_played") as HTMLElement | null;
    const handle = section.querySelector(".shk-bar-handle");
    const width = played?.style.width ?? "";
    return {
      now: section.querySelector(".shk-time_now")?.textContent ?? "",
      duration: section.querySelector(".shk-time_duration")?.textContent ?? "",
      played: width.endsWith("%") ? Number(width.slice(0, -1)) : 0,
      forwardDisabled: section.querySelector(".shk-btn_forward")?.hasAttribute("disabled") ?? true,
      backwardDisabled: section.querySelector(".shk-btn_backward")?.hasAttribute("disabled") ?? true,
      handleDisabled: handle?.hasAttribute("disabled") ?? true,
      barColor: played ? getComputedStyle(played).backgroundColor : "",
      handleColor: handle ? getComputedStyle(handle).backgroundColor : "",
    };
  });
}

async function libraryPlayback(page: Page) {
  const playback: Record<string, Awaited<ReturnType<typeof cardPlayback>>> = {};
  for (const title of Object.keys(savedProgress)) {
    const card = page.locator(".item", { has: page.locator("h2", { hasText: title }) });
    await card.scrollIntoViewIfNeeded();
    playback[title] = await cardPlayback(card);
  }
  return playback;
}

async function idleClocks(page: Page): Promise<Record<string, string>> {
  const clocks: Record<string, string> = {};
  for (const title of Object.keys(idleDurations)) {
    clocks[title] = await cardClock(page.locator(".item", { has: page.locator("h2", { hasText: title }) }));
  }
  return clocks;
}

describe.skipIf(!existsSync(chromium.executablePath()))("shared media player in Chromium", () => {
  const store = new MemoryStore();
  let browser: Browser;
  let baseUrl: string;
  let libraryDir: string;
  let server: ReturnType<typeof createServer>;

  beforeAll(async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-player-"));
    for (const dir of ["audio", "stories", "alignment"]) await mkdir(join(libraryDir, dir));
    for (const [index, [title, audioFile]] of knownClips.entries()) {
      const slug = title.toLowerCase();
      const path = (dir: string, extension: string) => join(libraryDir, dir, `${slug}.${extension}`);
      await copyFile(join(seedAudioDir, audioFile), path("audio", "mp3"));
      await writeFile(path("stories", "json"), JSON.stringify({ title, text: "Body." }));
      await writeFile(path("alignment", "json"), JSON.stringify({ words: [] }));
      await appendLibraryItem(libraryDir, {
        slug, title, sourceName: "Fixture", sourceUrl: `https://example.com/${slug}`,
        audioPath: path("audio", "mp3"), jsonPath: path("stories", "json"), textPath: path("text", "txt"),
        alignmentPath: path("alignment", "json"), alignmentUrl: `/alignment/${slug}.json`, hasAlignment: true,
        publishedAt: "", generatedAt: `2026-01-0${index + 1}T00:00:00.000Z`,
        estimatedCostUsd: 0, wordCount: 1, characterCount: 5,
      });
    }
    const gapAudioPath = join(libraryDir, "audio", "gap.mp3");
    await writeFile(gapAudioPath, "not an mp3");
    await appendLibraryItem(libraryDir, {
      slug: "gap", title: "Gap", sourceName: "Fixture", sourceUrl: "https://example.com/gap",
      audioPath: gapAudioPath, jsonPath: join(libraryDir, "stories", "gap.json"),
      textPath: join(libraryDir, "text", "gap.txt"),
      publishedAt: "", generatedAt: "2025-12-31T00:00:00.000Z",
      estimatedCostUsd: 0, wordCount: 1, characterCount: 5,
    });
    store.progressRows.set(`${adminUser.id}:alpha`, { positionSeconds: 20, durationSeconds: 60, updatedAt: "2026-01-04T00:00:00.000Z" });
    store.progressRows.set(`${adminUser.id}:bravo`, { positionSeconds: 42, durationSeconds: 60, updatedAt: "2026-01-04T00:00:00.000Z" });
    const config = {
      host: "127.0.0.1", publicBaseUrl: "http://127.0.0.1", libraryDir, enableAlignment: false,
    } as PirateRadioConfig;
    const handler = createPirateRadioRequestHandler({ config, store, authenticator: new FakeAuthenticator() });
    server = createServer((request, response) => void handler(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = config.publicBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise((resolve) => server?.close(resolve));
    await rm(libraryDir, { recursive: true, force: true });
  });

  async function open(
    path: string,
    viewport: { width: number; height: number } = { width: 1280, height: 720 },
    options: { reducedMotion?: boolean } = {},
  ) {
    const page = await browser.newPage({
      viewport,
      colorScheme: "light",
      reducedMotion: options.reducedMotion ? "reduce" : undefined,
    });
    const requests: Array<{ method: string; path: string; body: string | null }> = [];
    const errors: Error[] = [];
    page.on("request", (request) => {
      requests.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postData() });
    });
    page.on("pageerror", (error) => errors.push(error));
    await page.goto(baseUrl + path);
    const hits = (method: string, prefix: string) =>
      requests.filter((request) => request.method === method && request.path.startsWith(prefix)).length;
    const written = () =>
      requests.filter((request) => request.method === "PUT").map((request) => [request.path, JSON.parse(request.body!).positionSeconds]);
    return { page, requests, errors, hits, written };
  }

  function seedPlayback() {
    store.progressRows.set(`${adminUser.id}:alpha`, { positionSeconds: 20, durationSeconds: 60, updatedAt: "2026-01-04T00:00:00.000Z" });
    store.progressRows.set(`${adminUser.id}:bravo`, { positionSeconds: 42, durationSeconds: 60, updatedAt: "2026-01-04T00:00:00.000Z" });
  }

  test("untouched cards show their durations without audio requests, and one played card resumes, then saves", { timeout: 40_000 }, async () => {
    seedPlayback();
    const { page, requests, errors, hits, written } = await open("/");
    const toggles = page.locator(".item .shk-btn_toggle");
    const titles = page.locator(".item h2");
    const visibleToggles = () => toggles.evaluateAll((buttons) => buttons.filter((button) => button.checkVisibility()).length);
    const progressMaps = () => requests.filter((request) => request.method === "GET" && request.path === "/progress").length;
    const traffic = () => ({
      manifest: hits("GET", "/library.json"),
      audio: hits("GET", "/audio/"),
      maps: progressMaps(),
      reads: hits("GET", "/progress/"),
      writes: hits("PUT", "/progress/"),
    });
    const untouched = { manifest: 1, audio: 0, maps: 1, reads: 0, writes: 0 };
    const seededRows = structuredClone([...store.progressRows]);

    await toggles.nth(3).waitFor();
    await page.waitForTimeout(QUIET_MS);
    expect(await titles.allTextContents()).toEqual(["Charlie", "Bravo", "Alpha", "Gap"]);
    expect(await page.locator("img.thumb").count()).toBe(0);
    expect(await page.locator(".thumb.placeholder").count()).toBe(0);
    expect(await visibleToggles()).toBe(4);
    expect(await idleClocks(page), "idle durations").toEqual(idleDurations);
    expect(await forwardSeekDisabled(page), "saved cards can seek before play").toEqual([true, false, false, true]);
    expect(traffic(), "untouched load").toEqual(untouched);

    await page.locator("#library-filter-open").click();
    await page.locator('#library-filter-panel [data-sort="title-asc"]').click();
    await page.locator("#library-filter-panel [data-close].primary").click();
    await page.waitForTimeout(QUIET_MS);
    expect(await titles.allTextContents()).toEqual(["Alpha", "Bravo", "Charlie", "Gap"]);
    expect(await visibleToggles()).toBe(4);
    expect(await idleClocks(page), "durations survive sort").toEqual(idleDurations);
    expect(await forwardSeekDisabled(page), "saved seek survives sort").toEqual([false, false, true, true]);
    expect(traffic(), "untouched sort").toEqual(untouched);
    expect([...store.progressRows]).toEqual(seededRows);

    const charlie = page.locator(".item", { hasText: "Charlie" });
    await charlie.locator(".shk-bar_wrap").click();
    expect(traffic(), "unstarted seek fetches nothing").toEqual(untouched);
    expect(await cardClock(charlie)).toBe(idleDurations.Charlie);
    const bravo = page.locator(".item", { hasText: "Bravo" });
    await bravo.locator(".shk-btn_toggle").click();
    await expect.poll(() => shownSeconds(bravo.locator(".shk-time_now")), { timeout: 10_000 }).toBeGreaterThan(42);
    await bravo.locator(".shk-btn_toggle").click();
    await expect.poll(() => written().length).toBeGreaterThan(0);
    const audioPaths = requests.filter((request) => request.method === "GET" && request.path.startsWith("/audio/")).map((request) => request.path);
    expect(new Set(audioPaths), "only the played card loads audio").toEqual(new Set(["/audio/bravo.mp3"]));
    expect(hits("GET", "/progress/"), "library reads the progress map, not each card").toBe(0);
    expect(progressMaps(), "one progress map for the library").toBe(1);
    expect(Math.min(...written().map(([, seconds]) => seconds)), "no pre-restore zero write").toBeGreaterThanOrEqual(42);

    // Pause can still queue the 2.5s progress write. Let it land before counting teardown.
    await page.waitForTimeout(QUIET_MS);
    const pausedWrites = written().length;
    await page.locator("#library-filter-open").click();
    await page.locator('#library-filter-panel [data-sort="generated-desc"]').click();
    await page.locator("#library-filter-panel [data-close].primary").click();
    await expect.poll(() => written().length, { timeout: 5_000 }).toBe(pausedWrites + 1);
    expect(written().every(([path, seconds]) => path === "/progress/bravo" && seconds >= 42), "no teardown zero write").toBe(true);
    expect(store.progressRows.get(`${adminUser.id}:bravo`)!.positionSeconds).toBeGreaterThan(42);
    expect(store.progressRows.get(`${adminUser.id}:alpha`)!.positionSeconds).toBe(20);
    expect(errors).toEqual([]);
  });

  test("reload shows each saved position and its progress before play", { timeout: 40_000 }, async () => {
    const accent = "rgb(193, 68, 14)";
    const idleHandle = "rgb(185, 185, 185)";
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 720 },
    ]) {
      seedPlayback();
      const { page, requests, errors, hits } = await open("/", viewport);
      await page.locator(".item h2").nth(3).waitFor();
      await expect.poll(() => libraryPlayback(page), { timeout: 5_000 }).toMatchObject({
        Charlie: { now: "00:00", duration: "00:58", played: 0, forwardDisabled: true, backwardDisabled: true, handleDisabled: true, handleColor: idleHandle },
        Bravo: { now: "00:42", duration: "00:47", forwardDisabled: false, backwardDisabled: false, handleDisabled: false, barColor: accent, handleColor: accent },
        Alpha: { now: "00:20", duration: "00:45", forwardDisabled: false, backwardDisabled: false, handleDisabled: false, barColor: accent, handleColor: accent },
        Gap: { now: "00:00", duration: "--:--", played: 0, forwardDisabled: true, backwardDisabled: true, handleDisabled: true, handleColor: idleHandle },
      });
      const beforeReload = await libraryPlayback(page);
      expect(beforeReload.Bravo.played, "bravo fill").toBeGreaterThan(80);
      expect(beforeReload.Alpha.played, "alpha fill").toBeGreaterThan(40);
      expect(beforeReload.Alpha.played, "alpha fill").toBeLessThan(50);
      expect(hits("GET", "/audio/"), "no audio before play").toBe(0);

      const reads = hits("GET", "/progress/");
      const maps = requests.filter((request) => request.method === "GET" && request.path === "/progress").length;
      await page.reload();
      await page.locator(".item h2").nth(3).waitFor();
      await expect.poll(() => libraryPlayback(page), { timeout: 5_000 }).toMatchObject({
        Charlie: { now: "00:00", played: 0, handleDisabled: true },
        Bravo: { now: "00:42", duration: "00:47", handleDisabled: false, barColor: accent, handleColor: accent },
        Alpha: { now: "00:20", duration: "00:45", handleDisabled: false, barColor: accent },
        Gap: { now: "00:00", duration: "--:--", played: 0, handleDisabled: true },
      });
      expect(hits("GET", "/audio/"), "reload fetches no audio").toBe(0);
      expect(hits("GET", "/progress/"), "reload does not read each card").toBe(reads);
      expect(requests.filter((request) => request.method === "GET" && request.path === "/progress").length, "reload reads the progress map again").toBe(maps + 1);

      const bravo = page.locator(".item", { hasText: "Bravo" });
      await bravo.locator(".shk-btn_toggle").click();
      await expect.poll(() => shownSeconds(bravo.locator(".shk-time_now")), { timeout: 10_000 }).toBeGreaterThan(42);
      await bravo.locator(".shk-btn_toggle").click();
      await expect.poll(() => hits("PUT", "/progress/"), { timeout: 5_000 }).toBeGreaterThan(0);
      const audioPaths = requests.filter((request) => request.method === "GET" && request.path.startsWith("/audio/")).map((request) => request.path);
      expect(new Set(audioPaths), "play loads only bravo").toEqual(new Set(["/audio/bravo.mp3"]));
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  test("pause while the file is still loading saves once the saved position is applied", async () => {
    seedPlayback();
    const { page, hits, written, errors } = await open("/");
    await page.locator(".item h2").nth(3).waitFor();
    let releaseAudio: (() => void) | undefined;
    const audioHeld = new Promise<void>((resolve) => {
      releaseAudio = resolve;
    });
    await page.route("**/audio/bravo.mp3", async (route) => {
      await audioHeld;
      await route.continue();
    });
    const bravo = page.locator(".item", { hasText: "Bravo" });
    await bravo.locator(".shk-btn_toggle").click();
    await page.waitForTimeout(100);
    await bravo.locator(".shk-btn_toggle").click();
    releaseAudio!();
    await expect.poll(() => hits("PUT", "/progress/bravo"), { timeout: 5_000 }).toBeGreaterThan(0);
    expect(Math.min(...written().map(([, seconds]) => seconds)), "held load does not save zero").toBeGreaterThan(0);
    expect(errors.filter((error) => error.name !== "AbortError")).toEqual([]);
    await page.close();
  });

  test("play is centered on every card's seek bar, with the skips and edges balanced", async () => {
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 720 },
    ]) {
      const { page, errors } = await open("/", viewport);
      await page.locator(".item h2").nth(3).waitFor();
      const alignment = await page.locator(".item").evaluateAll((sections) => sections.map((section) => {
        const box = (selector: string) => section.querySelector(selector)!.getBoundingClientRect();
        const mid = (selector: string) => {
          const rect = box(selector);
          return rect.left + rect.width / 2;
        };
        const play = mid(".shk-btn_toggle");
        const bar = box(".shk-bar");
        const now = box(".shk-time_now");
        const duration = box(".shk-time_duration");
        const durationMark = getComputedStyle(section.querySelector(".shk-time_duration")!, "::before").content;
        const flanking = durationMark === "none" || durationMark === "normal";
        const speed = box(".shk-btn_speed");
        const more = box(".shk-btn_more");
        return {
          playOffset: Math.abs(play - (bar.left + bar.width / 2)),
          skipSkew: Math.abs((play - mid(".shk-btn_backward")) - (mid(".shk-btn_forward") - play)),
          edgeSkew: Math.abs((speed.left - bar.left) - (bar.right - more.right)),
          timeSkew: flanking
            ? Math.abs((bar.left - now.right) - (duration.left - bar.right))
            : Math.abs(duration.right - bar.right),
        };
      }));
      expect(alignment, `${viewport.width}px`).toHaveLength(4);
      for (const card of alignment) {
        expect(card.playOffset, "play on the bar center").toBeLessThanOrEqual(1);
        expect(card.skipSkew, "back and forward match").toBeLessThanOrEqual(1);
        expect(card.edgeSkew, "speed and more match").toBeLessThanOrEqual(2);
        expect(card.timeSkew, "time labels stay with the bar").toBeLessThanOrEqual(2);
      }
      if (viewport.width < 760) {
        const tappable = await page.locator(".item .shk-btn_more").evaluateAll((buttons) => buttons.map((button) => {
          const fab = document.querySelector(".add-fab")!.getBoundingClientRect();
          const rect = button.getBoundingClientRect();
          const delta = rect.top - (fab.top + fab.height / 2 - rect.height / 2);
          window.scrollBy(0, delta);
          const next = button.getBoundingClientRect();
          const hit = document.elementFromPoint(next.left + next.width / 2, next.top + next.height / 2);
          window.scrollBy(0, -delta);
          return button.contains(hit);
        }));
        expect(tappable, "more stays clear of Add").toEqual([true, true, true, true]);
      }
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  test("transport and more-options controls stay inside the card and off each other", { timeout: 40_000 }, async () => {
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 720 },
    ]) {
      const { page, errors } = await open("/", viewport, { reducedMotion: true });
      await page.locator(".item h2").nth(3).waitFor();
      const count = await page.locator(".item").count();
      for (let index = 0; index < count; index += 1) {
        const card = page.locator(".item").nth(index);
        await card.locator(".shk-btn_more").scrollIntoViewIfNeeded();
        const closed = await card.evaluate(readPlayerRows);
        expect(closed.basicOverlaps, `${viewport.width}px transport`).toEqual([]);
        expect(closed.basicOutside, `${viewport.width}px transport inside card`).toEqual([]);
        expect(closed.dotsTappable, `${viewport.width}px dots`).toBe(true);

        await card.locator(".shk-btn_more").click();
        await expect.poll(() => card.locator(".shk").getAttribute("data-extra"), { timeout: 2_000 }).toBe("");
        // Chromium reports no cast devices, so the button the player added stays hidden.
        await card.locator(".shk-btn_cast").evaluate((button) => {
          (button as HTMLElement).hidden = false;
        });
        const opened = await card.evaluate(readPlayerRows);
        expect(opened.extraNames, `${viewport.width}px more options`).toEqual(
          expect.arrayContaining(["toggle volume", "download", "Cast", "more controls"]),
        );
        expect(opened.extraOverlaps, `${viewport.width}px more options`).toEqual([]);
        expect(opened.extraOutside, `${viewport.width}px more options inside card`).toEqual([]);
        expect(opened.dotsTappable, `${viewport.width}px dots while open`).toBe(true);

        await card.locator(".shk").evaluate((player) => player.setAttribute("data-cast", ""));
        const casting = await card.evaluate(readPlayerRows);
        expect(casting.extraOverlaps, `${viewport.width}px while casting`).toEqual([]);
        expect(casting.extraOutside, `${viewport.width}px while casting`).toEqual([]);
        expect(casting.dotsTappable, `${viewport.width}px dots while casting`).toBe(true);
        await card.locator(".shk-btn_more").click();
      }
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  test("the article page still preloads metadata, saved progress, and alignment without writing", { timeout: 20_000 }, async () => {
    const { page, requests, errors, hits } = await open("/article/alpha");
    await page.waitForTimeout(QUIET_MS);
    expect(hits("GET", "/audio/alpha.mp3")).toBeGreaterThan(0);
    expect(requests.filter((request) => request.method === "GET" && request.path === "/progress").length).toBe(1);
    expect(hits("GET", "/progress/alpha")).toBe(0);
    expect(hits("GET", "/alignment/alpha.json")).toBe(1);
    expect(hits("PUT", "/progress/")).toBe(0);
    expect(await page.textContent("#article-player .shk-time_now")).toBe("00:20");
    expect(await page.textContent("#article-player .shk-time_duration")).toBe("00:45");
    expect(errors).toEqual([]);
  });
});
