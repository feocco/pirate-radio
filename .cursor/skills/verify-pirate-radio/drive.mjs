#!/usr/bin/env node
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const expectedArticles = [
  {
    slug: "return-of-the-generalist-engineer",
    title: "The Quiet Return of the Generalist Engineer",
    opening: "For a decade the industry rewarded specialization.",
    heading: "The tide turns",
    titleWord: "Quiet",
    headingWord: "tide",
    bodyWord: "specialization",
  },
  {
    slug: "regulators-discover-the-data-center",
    title: "Regulators Discover the Data Center",
  },
  {
    slug: "notes-on-shipping-audio",
    title: "Notes on Shipping Software That Reads Itself Aloud",
  },
];

const step = process.argv[2] ?? "all";
const knownSteps = new Set(["all", "health", "auth", "article", "read-along", "look", "queue"]);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function loadState() {
  const statePath = path.join(root, "output/qa/verify/state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const url = new URL(state.publicUrl);
  assert(url.protocol === "http:" && url.hostname === "localhost", "publicUrl must be http://localhost:<port>");
  assert(Number(url.port) === state.servicePort, "publicUrl port does not match servicePort");
  assert(state.servicePort !== 8123 && state.oidcPort !== 9443, "refusing the shared dev ports");
  assert(/^pirate_radio_verify_[a-z0-9_]+$/.test(String(state.databaseName || "")), "refusing unexpected database");
  assert(String(state.libraryDir).startsWith("/tmp/pirate-radio-verify-"), "refusing unexpected library");
  assert(String(state.evidenceDir).startsWith(path.join(root, "output/qa/verify") + path.sep), "refusing unexpected evidence dir");
  return state;
}

function assertSeedMatchesMap() {
  const specs = JSON.parse(readFileSync(path.join(root, "scripts/dev/seed-assets/articles.json"), "utf8"));
  const actual = specs.map((spec) => `${spec.slug}\t${spec.title}`).join("\n");
  const expected = expectedArticles.map((spec) => `${spec.slug}\t${spec.title}`).join("\n");
  assert(actual === expected, "scripts/dev/seed-assets/articles.json no longer matches the feature map");
  const generalist = specs[0];
  assert(generalist.text.startsWith(expectedArticles[0].opening), "generalist opening sentence changed");
}

function log(evidenceDir, line) {
  appendFileSync(path.join(evidenceDir, "drive.log"), `${line}\n`);
}

function writeJson(evidenceDir, name, value) {
  writeFileSync(path.join(evidenceDir, name), `${JSON.stringify(value, null, 2)}\n`);
}

async function healthHttp(state) {
  const healthResponse = await fetch(`${state.publicUrl}/health`);
  const healthText = await healthResponse.text();
  writeFileSync(path.join(state.evidenceDir, "health.json"), healthText.endsWith("\n") ? healthText : `${healthText}\n`);
  assert(healthResponse.status === 200, `GET /health status ${healthResponse.status}`);
  assert(JSON.parse(healthText).ok === true, "GET /health body was not ok");
  const lockedResponse = await fetch(`${state.publicUrl}/library.json`);
  const locked = await lockedResponse.json();
  writeJson(state.evidenceDir, "library-locked.json", locked);
  assert(lockedResponse.status === 401, `GET /library.json status ${lockedResponse.status}`);
  assert(locked.error === "authentication_required", "anonymous library error was not authentication_required");
  log(state.evidenceDir, "health 200");
  log(state.evidenceDir, "library-locked 401");
}

async function shotSignIn(page, state) {
  const response = await page.goto(`${state.publicUrl}/`, { waitUntil: "domcontentloaded" });
  assert(response?.status() === 401, `GET / status ${response?.status()}`);
  await page.getByRole("heading", { name: "Pirate Radio" }).waitFor();
  await page.getByRole("link", { name: "Sign in" }).waitFor();
  await page.screenshot({ path: path.join(state.evidenceDir, "sign-in.png"), fullPage: true });
  log(state.evidenceDir, "sign-in page");
}

async function signIn(page, state, alreadyThere) {
  if (!alreadyThere) await shotSignIn(page, state);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.origin === new URL(state.publicUrl).origin && url.pathname === "/");
  await page.getByRole("heading", { name: expectedArticles[0].title }).waitFor();
  log(state.evidenceDir, "signed in");
}

async function authChecks(page, state) {
  const meResponse = await page.request.get(`${state.publicUrl}/auth/me`);
  const me = await meResponse.json();
  writeJson(state.evidenceDir, "auth-me.json", me);
  assert(meResponse.status() === 200, `GET /auth/me status ${meResponse.status()}`);
  assert(me.username === "demo.reader", "username was not demo.reader");
  assert(me.isAdmin === true, "demo.reader was not admin");
  assert(me.groups?.includes("pirate-radio-users") && me.groups?.includes("pirate-radio-admins"), "groups missing member or admin");
  await page.locator("#account-trigger").waitFor();
  assert(await page.getByRole("link", { name: "Admin" }).count() === 0, "Admin is still a header link");
  await page.locator("#account-trigger").click();
  await page.getByRole("menuitem", { name: "Admin" }).waitFor();
  await page.keyboard.press("Escape");
  for (const article of expectedArticles) {
    await page.getByRole("heading", { name: article.title }).waitFor();
  }
  const generalist = page.locator(".item", { has: page.getByRole("heading", { name: expectedArticles[0].title }) });
  const custom = page.locator(".item", { has: page.getByRole("heading", { name: expectedArticles[2].title }) });
  assert(await generalist.locator("img.thumb").count() === 1, "generalist card has no image");
  const customThumbs = custom.locator("img.thumb");
  const customThumbCount = await customThumbs.count();
  assert(customThumbCount === 0 || customThumbCount === 1, "custom-text card has more than one image");
  if (customThumbCount === 1) {
    assert((await customThumbs.getAttribute("src") || "").startsWith("/images/"), "custom-text card image is not local");
  }
  await page.locator("#library-filter-open").click();
  await page.locator('#library-filter-panel [data-source="Hyperdimensional"]').click();
  await page.locator("#library-filter-panel [data-close].primary").click();
  await page.getByRole("heading", { name: expectedArticles[0].title }).waitFor();
  assert(await page.getByRole("heading", { name: expectedArticles[1].title }).count() === 0, "filter kept Regulators");
  assert(await page.getByRole("heading", { name: expectedArticles[2].title }).count() === 0, "filter kept custom text");
  await page.locator('.library-chip[data-clear="source"]').click();
  for (const article of expectedArticles) {
    await page.getByRole("heading", { name: article.title }).waitFor();
  }
  const libraryResponse = await page.request.get(`${state.publicUrl}/library.json`);
  const library = await libraryResponse.json();
  writeJson(state.evidenceDir, "library.json", library);
  assert(libraryResponse.status() === 200, `GET /library.json status ${libraryResponse.status()}`);
  const slugs = library.items.map((item) => item.slug).sort();
  assert(JSON.stringify(slugs) === JSON.stringify(expectedArticles.map((article) => article.slug).sort()), "library.json slugs mismatch");
  await page.screenshot({ path: path.join(state.evidenceDir, "library.png"), fullPage: true });
  log(state.evidenceDir, "auth demo.reader");
  log(state.evidenceDir, "library 3");
}

async function articleChecks(page, state) {
  if (new URL(page.url()).pathname !== "/") {
    await page.goto(`${state.publicUrl}/`, { waitUntil: "domcontentloaded" });
    await page.locator(".item").first().waitFor();
  }
  const audioWait = page.waitForResponse(
    (response) => {
      try {
        return new URL(response.url()).pathname === `/audio/${expectedArticles[0].slug}.mp3`;
      } catch {
        return false;
      }
    },
    { timeout: 15000 },
  ).catch(() => undefined);
  await page.locator(`.item h2 a[href="/article/${expectedArticles[0].slug}"]`).click();
  await page.waitForURL((url) => url.pathname === `/article/${expectedArticles[0].slug}`);
  const audio = await audioWait;
  if (audio) assert(audio.status() === 200 || audio.status() === 206, `audio status ${audio.status()}`);
  else {
    const status = await page.evaluate(async (slug) => (await fetch(`/audio/${slug}.mp3`, { headers: { range: "bytes=0-1" } })).status, expectedArticles[0].slug);
    assert(status === 200 || status === 206, `audio status ${status}`);
  }
  await page.locator(".article-hero h1").waitFor();
  assert((await page.locator(".article-hero h1").innerText()) === expectedArticles[0].title, "article h1 mismatch");
  assert((await page.locator(".article-meta").first().innerText()).includes("By Mara Whitfield"), "byline missing");
  assert((await page.locator("#story-body").innerText()).includes(expectedArticles[0].opening), "opening sentence missing");
  await page.locator("#article-player .shk-btn_toggle").waitFor();
  await page.waitForFunction(() => {
    const text = document.querySelector("#article-player .shk-time_duration")?.textContent?.trim() ?? "";
    return text.length > 0 && !/^(00:)?00:00$/.test(text);
  }, null, { timeout: 15000 });
  const progressResponse = await page.request.get(`${state.publicUrl}/progress/${expectedArticles[0].slug}`);
  const progress = await progressResponse.json();
  writeJson(state.evidenceDir, "progress.json", progress);
  assert(progressResponse.status() === 200, `progress status ${progressResponse.status()}`);
  assert(progress.positionSeconds === 100 && progress.durationSeconds === 100, "seeded progress mismatch");
  assert(typeof progress.completedAt === "string" && progress.completedAt.length > 0, "completedAt missing");
  const emptyResponse = await page.request.get(`${state.publicUrl}/progress/${expectedArticles[2].slug}`);
  const empty = await emptyResponse.json();
  assert(emptyResponse.status() === 404, `empty progress status ${emptyResponse.status()}`);
  assert(empty.error === "progress_not_found", "empty progress error mismatch");
  await page.screenshot({ path: path.join(state.evidenceDir, "article.png"), fullPage: true });
  log(state.evidenceDir, `article audio ${audio?.status() ?? "dock"}`);
  log(state.evidenceDir, "progress 100");
}

function playerRoot(page) {
  return page.locator("#article-player .shk");
}

async function wordOpacity(page, selector) {
  return page.locator(selector).first().evaluate((node) => Number(getComputedStyle(node).opacity));
}

async function playerSeconds(page) {
  const text = (await page.locator("#article-player .shk-time_now").innerText()).trim();
  const parts = text.split(":").map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return (parts[0] || 0) * 60 + (parts[1] || 0);
}

async function playerDuration(page) {
  const text = (await page.locator("#article-player .shk-time_duration").innerText()).trim();
  const parts = text.split(":").map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return (parts[0] || 0) * 60 + (parts[1] || 0);
}

async function ensurePlaying(page) {
  if ((await playerRoot(page).getAttribute("data-play")) !== "playing") {
    await page.locator("#article-player .shk-btn_toggle").click();
  }
  await page.waitForFunction(() => document.querySelector("#article-player .shk")?.getAttribute("data-play") === "playing", null, { timeout: 10000 });
}

async function ensurePaused(page) {
  if ((await playerRoot(page).getAttribute("data-play")) === "playing") {
    await page.locator("#article-player .shk-btn_toggle").click();
  }
  await page.waitForFunction(() => document.querySelector("#article-player .shk")?.getAttribute("data-play") !== "playing", null, { timeout: 5000 });
}

async function seekAndPlay(page, seconds) {
  const duration = await playerDuration(page);
  assert(duration > 0, "player duration missing");
  const bar = page.locator("#article-player .shk-bar");
  const box = await bar.boundingBox();
  assert(box, "progress bar missing");
  const ratio = Math.min(0.99, Math.max(0.01, seconds / duration));
  await bar.click({ position: { x: Math.max(1, box.width * ratio), y: Math.max(1, box.height / 2) } });
  await ensurePlaying(page);
}

async function currentWordText(page) {
  return page.locator(".word.current").first().innerText();
}

async function waitForCurrentWord(page, expected, seconds) {
  await seekAndPlay(page, seconds);
  const handle = await page.waitForFunction((word) => {
    const text = document.querySelector(".word.current")?.textContent ?? "";
    return text.replace(/[^A-Za-z]/g, "") === word ? text : "";
  }, expected, { timeout: 5000 });
  const current = await handle.jsonValue();
  assert(String(current).replace(/[^A-Za-z]/g, "") === expected, `sync highlighted ${current}, expected ${expected}`);
  return String(current);
}

async function readAlongChecks(page, state) {
  const article = expectedArticles[0];
  await page.setViewportSize({ width: 390, height: 640 });
  if (!page.url().includes(`/article/${article.slug}`)) {
    await page.goto(`${state.publicUrl}/article/${article.slug}`, { waitUntil: "domcontentloaded" });
  }
  const alignmentResponse = await page.request.get(`${state.publicUrl}/alignment/${article.slug}.json`);
  assert(alignmentResponse.status() === 200, `alignment status ${alignmentResponse.status()}`);
  const alignment = await alignmentResponse.json();
  assert(Array.isArray(alignment.words) && alignment.words.length > 0, "alignment words missing");

  await page.locator(".article-hero h1 .word").first().waitFor();
  await page.locator("#story-body h2 .word").first().waitFor();
  await page.locator("#story-body p .word").first().waitFor();
  assert((await page.locator(".article-hero h1").innerText()) === article.title, "read-along title mismatch");
  assert((await page.locator("#story-body h2").innerText()) === article.heading, "read-along heading mismatch");

  const idleTitle = await wordOpacity(page, ".article-hero h1 .word");
  const idleBody = await wordOpacity(page, "#story-body p .word");
  assert(idleTitle === 1 && idleBody === 1, `idle opacity title=${idleTitle} body=${idleBody}`);
  assert(await page.locator("#resume-following").count() === 0 || await page.locator("#resume-following").isHidden(), "Resume following visible while idle");

  const neighbor = page.locator("#story-body p .word").nth(3);
  const beforeBox = await neighbor.evaluate((node) => ({ x: node.offsetLeft, y: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight }));
  await ensurePlaying(page);
  await page.waitForFunction(() => document.querySelector(".word.current"), null, { timeout: 10000 });
  await page.waitForFunction(() => {
    const current = document.querySelector(".word.current");
    const sentence = current?.closest("h1, h2, h3, p, blockquote, li");
    const other = Array.from(document.querySelectorAll(".word")).find((node) => node !== current && !sentence?.contains(node));
    return Boolean(other && Number(getComputedStyle(other).opacity) < 0.4);
  }, null, { timeout: 5000 });

  const playing = await page.evaluate(() => {
    const current = document.querySelector(".word.current");
    const sentence = current?.closest("h1, h2, h3, p, blockquote, li");
    const other = Array.from(document.querySelectorAll(".word")).find((node) => node !== current && !sentence?.contains(node));
    const currentStyle = current ? getComputedStyle(current) : undefined;
    return {
      current: current?.textContent ?? "",
      currentOpacity: current ? Number(currentStyle.opacity) : 0,
      otherOpacity: other ? Number(getComputedStyle(other).opacity) : 1,
      sentenceOpacity: sentence ? Number(getComputedStyle(sentence).opacity) : 0,
      underline: currentStyle?.boxShadow ?? "",
      glow: currentStyle?.textShadow ?? "",
    };
  });
  assert(playing.current, "no current word while playing");
  assert(playing.currentOpacity === 1, `active word opacity ${playing.currentOpacity}`);
  assert(playing.sentenceOpacity === 1, `active sentence opacity ${playing.sentenceOpacity}`);
  assert(playing.otherOpacity > 0.3 && playing.otherOpacity < 0.4, `inactive opacity ${playing.otherOpacity}`);
  const dark = await page.evaluate(() => document.documentElement.getAttribute("data-theme") === "dark" || (!document.documentElement.getAttribute("data-theme") && window.matchMedia("(prefers-color-scheme: dark)").matches));
  if (dark) assert(playing.glow && playing.glow !== "none", `active word glow missing: ${playing.glow}`);
  else assert(playing.underline.includes("inset"), `active word underline missing: ${playing.underline}`);
  const afterBox = await neighbor.evaluate((node) => ({ x: node.offsetLeft, y: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight }));
  assert(Math.abs(beforeBox.x - afterBox.x) < 1 && Math.abs(beforeBox.y - afterBox.y) < 1, "highlight shifted layout");
  assert(Math.abs(beforeBox.width - afterBox.width) < 1 && Math.abs(beforeBox.height - afterBox.height) < 1, "highlight changed word size");

  const titleStamp = alignment.words.find((word) => String(word.word).replace(/[^A-Za-z]/g, "") === article.titleWord);
  const headingStamp = alignment.words.find((word) => String(word.word).replace(/[^A-Za-z]/g, "") === article.headingWord);
  const bodyStamp = alignment.words.find((word) => String(word.word).replace(/[^A-Za-z]/g, "") === article.bodyWord);
  assert(titleStamp && headingStamp && bodyStamp, "alignment missing title, heading, or body stamp");

  const titleCurrent = await waitForCurrentWord(page, article.titleWord, titleStamp.start + 0.01);
  const headingCurrent = await waitForCurrentWord(page, article.headingWord, headingStamp.start + 0.01);
  const bodyCurrent = await waitForCurrentWord(page, article.bodyWord, bodyStamp.start + 0.01);

  await ensurePaused(page);
  await page.waitForFunction(() => {
    const word = document.querySelector("#story-body p .word");
    return word && Number(getComputedStyle(word).opacity) === 1;
  }, null, { timeout: 5000 });
  const pausedOpacity = await wordOpacity(page, "#story-body p .word");
  assert(pausedOpacity === 1, `paused opacity ${pausedOpacity}`);

  const bodyParagraph = page.locator("#story-body p").first();
  await bodyParagraph.evaluate((node) => {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  assert(selected.includes(article.opening), "text selection failed");
  const timeBeforeClick = await playerSeconds(page);
  await page.locator("#story-body p .word").nth(2).click();
  const timeAfterClick = await playerSeconds(page);
  assert(Math.abs(timeAfterClick - timeBeforeClick) < 1.1, "clicking a word sought the audio");

  const midStamp = alignment.words[Math.floor(alignment.words.length / 2)] ?? bodyStamp;
  await seekAndPlay(page, midStamp.start + 0.01);
  await page.waitForFunction(() => document.querySelector(".word.current"), null, { timeout: 5000 });
  await page.waitForFunction(() => {
    const current = document.querySelector(".word.current");
    if (!current) return false;
    const box = current.getBoundingClientRect();
    const dock = document.getElementById("listen-dock");
    const dockHeight = dock && !dock.hidden ? dock.getBoundingClientRect().height + 12 : 0;
    const height = (window.visualViewport?.height ?? window.innerHeight) - dockHeight;
    const center = (box.top + box.bottom) / 2;
    return center >= height * 0.3 && center <= height * 0.7;
  }, null, { timeout: 5000 });
  const band = await page.evaluate(() => {
    const current = document.querySelector(".word.current");
    if (!current) return undefined;
    const box = current.getBoundingClientRect();
    const dock = document.getElementById("listen-dock");
    const dockHeight = dock && !dock.hidden ? dock.getBoundingClientRect().height + 12 : 0;
    const height = (window.visualViewport?.height ?? window.innerHeight) - dockHeight;
    return { wordTop: box.top, wordBottom: box.bottom, wordCenter: (box.top + box.bottom) / 2, view: height };
  });
  assert(band, "active word missing for follow-scroll");
  assert(band.wordCenter >= band.view * 0.3 && band.wordCenter <= band.view * 0.7, "active word not in the middle band");

  await page.mouse.wheel(0, 480);
  await page.locator("#resume-following").waitFor({ state: "visible", timeout: 5000 });
  await page.waitForFunction(() => {
    const first = window.scrollY;
    return new Promise((resolve) => {
      window.setTimeout(() => resolve(Math.abs(window.scrollY - first) < 2), 200);
    });
  }, null, { timeout: 5000 });
  const scrollAfterManual = await page.evaluate(() => window.scrollY);
  await page.waitForTimeout(500);
  const scrollHeld = await page.evaluate(() => window.scrollY);
  assert(Math.abs(scrollHeld - scrollAfterManual) < 8, "auto-scroll continued after a manual scroll");

  await page.locator("#resume-following").click();
  await page.locator("#resume-following").waitFor({ state: "hidden", timeout: 5000 });
  await page.waitForFunction(() => {
    const current = document.querySelector(".word.current");
    if (!current) return false;
    const box = current.getBoundingClientRect();
    const dock = document.getElementById("listen-dock");
    const dockHeight = dock && !dock.hidden ? dock.getBoundingClientRect().height + 12 : 0;
    const height = (window.visualViewport?.height ?? window.innerHeight) - dockHeight;
    const center = (box.top + box.bottom) / 2;
    return center >= height * 0.3 && center <= height * 0.7;
  }, null, { timeout: 5000 });
  const bandAfterBack = await page.evaluate(() => {
    const current = document.querySelector(".word.current");
    if (!current) return undefined;
    const box = current.getBoundingClientRect();
    const dock = document.getElementById("listen-dock");
    const dockHeight = dock && !dock.hidden ? dock.getBoundingClientRect().height + 12 : 0;
    const height = (window.visualViewport?.height ?? window.innerHeight) - dockHeight;
    return { wordCenter: (box.top + box.bottom) / 2, view: height };
  });
  assert(bandAfterBack, "active word missing after Resume following");
  assert(bandAfterBack.wordCenter >= bandAfterBack.view * 0.3 && bandAfterBack.wordCenter <= bandAfterBack.view * 0.7, "Resume following left the word outside the middle band");

  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: path.join(state.evidenceDir, "read-along-light.png"), fullPage: true });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: path.join(state.evidenceDir, "read-along-dark.png"), fullPage: true });
  const darkInactive = await page.evaluate(() => {
    const current = document.querySelector(".word.current");
    const sentence = current?.closest("h1, h2, h3, p, blockquote, li");
    const other = Array.from(document.querySelectorAll("#story-body .word")).find((node) => !sentence?.contains(node));
    return other ? Number(getComputedStyle(other).opacity) : 1;
  });
  assert(darkInactive > 0.3 && darkInactive < 0.4, `dark inactive opacity ${darkInactive}`);

  writeJson(state.evidenceDir, "read-along.json", {
    alignmentWords: alignment.words.length,
    idleTitle,
    idleBody,
    playing,
    titleCurrent,
    headingCurrent,
    bodyCurrent,
    pausedOpacity,
    selected: selected.slice(0, 80),
    clickSeekDelta: timeAfterClick - timeBeforeClick,
    band,
    bandAfterBack,
    darkInactive,
  });
  log(state.evidenceDir, `read-along words ${alignment.words.length}`);
  log(state.evidenceDir, `read-along sync ${titleCurrent} / ${headingCurrent} / ${bodyCurrent}`);
}

async function queueChecks(page, state) {
  await page.goto(`${state.publicUrl}/queue`);
  await page.waitForURL((url) => url.pathname === "/");
  assert(await page.getByRole("link", { name: "Queue" }).count() === 0, "Queue nav link is still present");
  await page.locator("#add-open").click();
  await page.locator("#add-url").waitFor();
  assert((await page.locator("#add-url").inputValue()) === "", "add field is not empty when the sheet opens");
  await page.locator("#add-clipboard").waitFor();
  assert(await page.locator("#add-submit").isDisabled(), "Add to queue is enabled before a link");
  const queueResponse = await page.request.get(`${state.publicUrl}/queue.json`);
  const queueBody = await queueResponse.json();
  writeJson(state.evidenceDir, "queue.json", queueBody);
  assert(queueResponse.status() === 200, `GET /queue.json status ${queueResponse.status()}`);
  assert(Array.isArray(queueBody.items), "queue.json items is not a list");
  const micronItem = queueBody.items.find((item) => item.title === "Inside Micron's Attempts");
  assert(micronItem, "queue.json missing Inside Micron's Attempts");
  assert(micronItem.converted === false, "queue.json marks Inside Micron's Attempts converted");
  assert(queueBody.items.every((item) => item.title !== "Monday: Three Morning Takes"), "queue.json includes the filtered morning-takes row");
  const submissionsResponse = await page.request.get(`${state.publicUrl}/submissions.json`);
  const submissionsBody = await submissionsResponse.json();
  writeJson(state.evidenceDir, "submissions.json", submissionsBody);
  assert(submissionsResponse.status() === 200, `GET /submissions.json status ${submissionsResponse.status()}`);
  assert(Array.isArray(submissionsBody.items), "submissions.json items is not a list");
  for (const article of expectedArticles) {
    const row = submissionsBody.items.find((item) => item.title === article.title);
    assert(row, `submissions.json missing ${article.title}`);
    assert(row.status === "succeeded", `${article.title} status is ${row.status}`);
    assert(row.submittedByUsername === "demo.reader", `${article.title} submitter is not demo.reader`);
  }
  await page.screenshot({ path: path.join(state.evidenceDir, "queue.png"), fullPage: true });
  log(state.evidenceDir, "queue.json Inside Micron's Attempts");
  log(state.evidenceDir, "submissions.json seeded succeeded");
  log(state.evidenceDir, "add sheet open");
  log(state.evidenceDir, "queue redirected home");
}

async function assertArticleDockLayout(page, width) {
  const layout = await page.evaluate(() => {
    const dock = document.getElementById("listen-dock");
    const time = document.querySelector("#article-player .shk-time");
    const now = document.querySelector("#article-player .shk-time_now");
    const duration = document.querySelector("#article-player .shk-time_duration");
    const bar = document.querySelector("#article-player .shk-bar");
    if (!dock || !time || !now || !duration || !bar) return null;
    const dockBox = dock.getBoundingClientRect();
    const barBox = bar.getBoundingClientRect();
    const parts = [now, duration].map((node) => {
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
        inside: hostBox.top >= dockBox.top - 0.5 && hostBox.bottom <= dockBox.bottom + 0.5
          && hostBox.left >= dockBox.left - 0.5 && hostBox.right <= dockBox.right + 0.5,
        clipped: host.scrollHeight > host.clientHeight,
        covered,
      };
    });
    return {
      inside: parts.every((part) => part.inside),
      clipped: parts.some((part) => part.clipped),
      covered: parts.some((part) => part.covered),
      barShare: barBox.width / dockBox.width,
    };
  });
  assert(layout, `${width}px article dock layout missing`);
  assert(layout.inside, `${width}px time readout left the dock: ${JSON.stringify(layout)}`);
  assert(!layout.clipped, `${width}px time readout clipped: ${JSON.stringify(layout)}`);
  assert(!layout.covered, `${width}px time readout covered: ${JSON.stringify(layout)}`);
  if (width >= 768) assert(layout.barShare >= 0.5, `${width}px scrubber share ${layout.barShare}`);
  return layout;
}

async function lookChecks(page, state) {
  const regulators = expectedArticles[1];
  const viewports = [
    { width: 412, height: 800, tag: "412" },
    { width: 1280, height: 900, tag: "1280" },
  ];
  const proof = { viewports: {} };
  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const reset = await page.request.put(`${state.publicUrl}/progress/${regulators.slug}`, {
      headers: { "content-type": "application/json", origin: state.publicUrl },
      data: { positionSeconds: 42, durationSeconds: 210 },
    });
    assert(reset.status() === 200, `progress reset status ${reset.status()}`);
    await page.goto(`${state.publicUrl}/`, { waitUntil: "domcontentloaded" });
    await page.locator("#listen-dock").waitFor();
    assert(await page.locator("#continue-listening").count() === 0, "Continue listening card still rendered");
    const dockTitle = await page.locator("#listen-dock-title").innerText();
    const dockStatus = await page.locator("#listen-dock-status").innerText();
    assert(dockTitle === regulators.title, `dock title was ${dockTitle}`);
    assert(/min left/.test(dockStatus), `dock missing time left: ${dockStatus}`);
    const radius = await page.locator(".item").first().evaluate((node) => Number.parseFloat(getComputedStyle(node).borderRadius));
    assert(radius >= 16, `card radius ${radius}`);
    await page.locator("#article-player .shk-btn_toggle").click();
    await page.waitForFunction(() => {
      const audio = window.__pirateRadioDock?.audio;
      return audio && !audio.paused && audio.currentTime >= 40;
    }, null, { timeout: 10000 });
    const resumedAt = await page.evaluate(() => window.__pirateRadioDock.audio.currentTime);
    assert(resumedAt >= 40 && resumedAt < 55, `resume started at ${resumedAt}`);
    const beforeNav = await page.evaluate(() => ({ t: window.__pirateRadioDock.audio.currentTime, paused: window.__pirateRadioDock.audio.paused }));
    await page.locator(`.item h2 a[href="/article/${regulators.slug}"]`).click();
    await page.waitForURL((url) => url.pathname === `/article/${regulators.slug}`);
    await page.locator("#listen-dock").waitFor();
    const afterArticle = await page.evaluate(() => ({ t: window.__pirateRadioDock.audio.currentTime, paused: window.__pirateRadioDock.audio.paused }));
    assert(!afterArticle.paused, "dock paused after opening the article");
    assert(afterArticle.t + 0.4 >= beforeNav.t, `audio restarted after article nav: ${beforeNav.t} -> ${afterArticle.t}`);
    assert(await page.locator("#add-open").isHidden(), "Add stayed visible on the article");
    await page.locator("#article-player .shk-btn_toggle").click();
    await page.waitForFunction(() => window.__pirateRadioDock.audio.paused, null, { timeout: 5000 });
    await page.locator("#article-player .shk-btn_toggle").click();
    await page.waitForFunction(() => !window.__pirateRadioDock.audio.paused, null, { timeout: 5000 });
    const bar = page.locator("#article-player .shk-bar");
    const barBox = await bar.boundingBox();
    assert(barBox, "dock progress bar missing");
    await bar.click({ position: { x: Math.max(1, barBox.width * 0.2), y: Math.max(1, barBox.height / 2) } });
    await page.waitForFunction(() => window.__pirateRadioDock.audio.currentTime < 20, null, { timeout: 5000 });
    await page.getByRole("link", { name: "Pirate Radio home" }).click();
    await page.waitForURL((url) => url.pathname === "/");
    await page.locator(".item").first().waitFor();
    const afterLibrary = await page.evaluate(() => ({ t: window.__pirateRadioDock.audio.currentTime, paused: window.__pirateRadioDock.audio.paused }));
    assert(!afterLibrary.paused, "dock paused after returning to the library");
    assert(await page.locator("#add-open").isVisible(), "Add stayed hidden on the library");
    await page.locator("#listen-dock-open").click();
    await page.waitForURL((url) => url.pathname === `/article/${regulators.slug}`);
    await page.getByRole("link", { name: "Pirate Radio home" }).click();
    await page.waitForURL((url) => url.pathname === "/");
    await page.locator(".item").last().waitFor();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const clear = await page.evaluate(() => {
      const dock = document.getElementById("listen-dock").getBoundingClientRect();
      const items = document.querySelectorAll(".item");
      const last = items[items.length - 1]?.getBoundingClientRect();
      return { dockTop: dock.top, lastBottom: last?.bottom ?? 0 };
    });
    assert(clear.lastBottom <= clear.dockTop + 1, `last card overlapped dock: ${JSON.stringify(clear)}`);
    proof.viewports[viewport.tag] = { resumedAt, beforeNav, afterArticle, afterLibrary, radius, clear };
    for (const theme of ["light", "dark"]) {
      await page.evaluate((next) => {
        localStorage.setItem("pirate-radio-theme", next);
        document.documentElement.setAttribute("data-theme", next);
      }, theme);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(state.evidenceDir, `look-library-${viewport.tag}-${theme}.png`) });
      await page.goto(`${state.publicUrl}/article/return-of-the-generalist-engineer`, { waitUntil: "domcontentloaded" });
      await page.locator("#listen-dock").waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(state.evidenceDir, `look-article-${viewport.tag}-${theme}.png`) });
      await page.goto(`${state.publicUrl}/`, { waitUntil: "domcontentloaded" });
    }
  }

  proof.articleDockLayout = {};
  for (const width of [768, 900, 1024, 1280, 1440, 412]) {
    await page.setViewportSize({ width, height: width === 412 ? 800 : 900 });
    await page.goto(`${state.publicUrl}/article/${regulators.slug}`, { waitUntil: "domcontentloaded" });
    await page.locator("#listen-dock").waitFor();
    const playing = await page.evaluate(() => {
      const audio = window.__pirateRadioDock?.audio;
      return Boolean(audio && !audio.paused);
    });
    if (!playing) {
      await page.locator("#article-player .shk-btn_toggle").click();
      await page.waitForFunction(() => {
        const audio = window.__pirateRadioDock?.audio;
        return Boolean(audio && !audio.paused);
      }, null, { timeout: 10000 });
    }
    proof.articleDockLayout[width] = await assertArticleDockLayout(page, width);
    await page.locator("#listen-dock").screenshot({ path: path.join(state.evidenceDir, `look-article-dock-${width}.png`) });
  }
  await page.locator("#article-player .shk-btn_toggle").click();
  await page.waitForFunction(() => window.__pirateRadioDock.audio.paused, null, { timeout: 5000 });

  await page.setViewportSize({ width: 412, height: 800 });
  await page.goto(`${state.publicUrl}/article/${regulators.slug}`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const measured = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--dock-measured")) || 0;
    document.documentElement.style.setProperty("--dock-measured", `${measured + 34}px`);
    const dock = document.getElementById("listen-dock");
    if (dock) dock.style.bottom = "34px";
  });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const articleClear = await page.evaluate(() => {
    const dock = document.getElementById("listen-dock").getBoundingClientRect();
    const body = document.getElementById("story-body").getBoundingClientRect();
    return { dockTop: dock.top, bodyBottom: body.bottom };
  });
  assert(articleClear.bodyBottom <= articleClear.dockTop + 1, `article end overlapped dock: ${JSON.stringify(articleClear)}`);

  await page.goto(`${state.publicUrl}/article/return-of-the-generalist-engineer`, { waitUntil: "domcontentloaded" });
  await page.setViewportSize({ width: 412, height: 640 });
  await page.locator("#article-player .shk-btn_toggle").click();
  await page.waitForFunction(() => document.querySelector(".word.current"), null, { timeout: 10000 });
  await page.waitForTimeout(800);
  const follow = await page.evaluate(() => {
    const current = document.querySelector(".word.current");
    const box = current.getBoundingClientRect();
    const dock = document.getElementById("listen-dock");
    const dockHeight = dock && !dock.hidden ? dock.getBoundingClientRect().height + 12 : 0;
    const height = (window.visualViewport?.height ?? window.innerHeight) - dockHeight;
    const center = (box.top + box.bottom) / 2;
    return { center, height, inBand: center >= height * 0.3 && center <= height * 0.7 };
  });
  assert(follow.inBand, `spoken line not centered with dock: ${JSON.stringify(follow)}`);

  await page.goto(`${state.publicUrl}/`, { waitUntil: "domcontentloaded" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => localStorage.removeItem("pirate-radio-theme"));
  await page.reload({ waitUntil: "domcontentloaded" });
  const systemTheme = await page.evaluate(() => ({
    stored: document.documentElement.getAttribute("data-theme"),
    paper: getComputedStyle(document.body).backgroundColor,
  }));
  assert(systemTheme.stored == null, `system theme wrote data-theme ${systemTheme.stored}`);
  assert(systemTheme.paper === "rgb(18, 17, 13)", `system dark paper was ${systemTheme.paper}`);
  await page.locator("#account-trigger").click();
  await page.locator("#theme-toggle").click();
  const afterToggle = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  assert(afterToggle === "light", `theme toggle set ${afterToggle}`);
  await page.reload({ waitUntil: "domcontentloaded" });
  const persisted = await page.evaluate(() => localStorage.getItem("pirate-radio-theme"));
  assert(persisted === afterToggle, `theme did not persist: ${persisted}`);
  assert(await page.evaluate(() => document.documentElement.getAttribute("data-theme")) === "light", "reload lost the light theme");
  const contrast = await page.evaluate(() => {
    const parse = (value) => {
      const m = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    };
    const lin = (c) => {
      const x = c / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const ratio = (a, b) => {
      const L1 = lum(a);
      const L2 = lum(b);
      return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    };
    const ink = parse(getComputedStyle(document.body).color);
    const paper = parse(getComputedStyle(document.body).backgroundColor);
    return ratio(ink, paper);
  });
  assert(contrast >= 4.5, `body contrast ${contrast}`);
  await page.goto(`${state.publicUrl}/article/return-of-the-generalist-engineer`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => document.fonts.ready);
  const fonts = await page.evaluate(() => ({
    body: getComputedStyle(document.body).fontFamily,
    story: getComputedStyle(document.getElementById("story-body")).fontFamily,
  }));
  assert(/Inter/i.test(fonts.body), `body font ${fonts.body}`);
  assert(/Newsreader/i.test(fonts.story), `story font ${fonts.story}`);
  const fontStatus = await page.evaluate(async () => (await fetch("/fonts/InterVariable.woff2")).status);
  assert(fontStatus === 200, `font status ${fontStatus}`);
  const cls = await page.evaluate(async () => {
    let value = 0;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) value += entry.value;
      }
    });
    observer.observe({ type: "layout-shift", buffered: true });
    await document.fonts.ready;
    observer.disconnect();
    return value;
  });
  assert(cls <= 0.1, `font layout shift ${cls}`);
  proof.articleClear = articleClear;
  proof.follow = follow;
  proof.theme = { systemTheme, afterToggle, persisted, contrast, fonts, cls };
  writeJson(state.evidenceDir, "look.json", proof);
  log(state.evidenceDir, "look continue regulators");
  log(state.evidenceDir, "look dock persist");
  const restoreGeneralist = await page.request.put(`${state.publicUrl}/progress/return-of-the-generalist-engineer`, {
    headers: { "content-type": "application/json", origin: state.publicUrl },
    data: { positionSeconds: 100, durationSeconds: 100, ended: true },
  });
  const restoreRegulators = await page.request.put(`${state.publicUrl}/progress/${regulators.slug}`, {
    headers: { "content-type": "application/json", origin: state.publicUrl },
    data: { positionSeconds: 42, durationSeconds: 210 },
  });
  assert(restoreGeneralist.status() === 200 && restoreRegulators.status() === 200, "progress restore failed");
}

async function withPage(state, fn) {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    await fn(page);
  } finally {
    await browser.close();
  }
}

async function main() {
  assert(knownSteps.has(step), "usage: node .cursor/skills/verify-pirate-radio/drive.mjs all|health|auth|article|read-along|look|queue");
  const state = loadState();
  assertSeedMatchesMap();
  mkdirSync(state.evidenceDir, { recursive: true });
  if (step === "health" || step === "all") await healthHttp(state);
  if (step === "health") {
    await withPage(state, async (page) => {
      await shotSignIn(page, state);
    });
    return;
  }
  await withPage(state, async (page) => {
    await signIn(page, state, false);
    if (step === "all" || step === "auth") await authChecks(page, state);
    if (step === "all" || step === "look") await lookChecks(page, state);
    if (step === "all" || step === "article") await articleChecks(page, state);
    if (step === "all" || step === "read-along") await readAlongChecks(page, state);
    if (step === "all" || step === "queue") await queueChecks(page, state);
  });
}

main()
  .then(() => {
    const state = loadState();
    log(state.evidenceDir, `ok ${step}`);
  })
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    try {
      const state = loadState();
      mkdirSync(state.evidenceDir, { recursive: true });
      log(state.evidenceDir, `fail ${step} ${message}`);
    } catch {
      console.error(message);
    }
    console.error(message);
    process.exitCode = 1;
  });
