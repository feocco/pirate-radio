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
const knownSteps = new Set(["all", "health", "auth", "article", "read-along", "queue"]);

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
  await page.locator("#account-menu summary").waitFor();
  await page.getByRole("link", { name: "Admin" }).waitFor();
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
  const audioWait = page.waitForResponse(
    (response) => {
      try {
        return new URL(response.url()).pathname === `/audio/${expectedArticles[0].slug}.mp3`;
      } catch {
        return false;
      }
    },
    { timeout: 15000 },
  );
  await page.getByRole("link", { name: expectedArticles[0].title }).click();
  await page.waitForURL((url) => url.pathname === `/article/${expectedArticles[0].slug}`);
  const audio = await audioWait;
  assert(audio.status() === 200 || audio.status() === 206, `audio status ${audio.status()}`);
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
  log(state.evidenceDir, `article audio ${audio.status()}`);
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
  assert(await page.locator("#back-to-audio").count() === 0 || await page.locator("#back-to-audio").isHidden(), "Back to audio visible while idle");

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
    };
  });
  assert(playing.current, "no current word while playing");
  assert(playing.currentOpacity === 1, `active word opacity ${playing.currentOpacity}`);
  assert(playing.sentenceOpacity === 1, `active sentence opacity ${playing.sentenceOpacity}`);
  assert(playing.otherOpacity > 0.3 && playing.otherOpacity < 0.4, `inactive opacity ${playing.otherOpacity}`);
  assert(playing.underline.includes("inset"), `active word underline missing: ${playing.underline}`);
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

  const lateStamp = alignment.words[alignment.words.length - 8] ?? bodyStamp;
  await seekAndPlay(page, lateStamp.start + 0.01);
  await page.waitForFunction(() => document.querySelector(".word.current"), null, { timeout: 5000 });
  await page.waitForFunction(() => {
    const panel = document.querySelector(".player-panel");
    const current = document.querySelector(".word.current");
    const sentence = current?.closest("h1, h2, h3, p, blockquote, li");
    if (!panel || !sentence) return false;
    const top = sentence.getBoundingClientRect().top;
    return top >= panel.getBoundingClientRect().bottom - 2 && top < window.innerHeight * 0.75;
  }, null, { timeout: 5000 });
  const band = await page.evaluate(() => {
    const panel = document.querySelector(".player-panel");
    const current = document.querySelector(".word.current");
    const sentence = current?.closest("h1, h2, h3, p, blockquote, li");
    if (!panel || !sentence) return undefined;
    const panelBox = panel.getBoundingClientRect();
    const sentenceBox = sentence.getBoundingClientRect();
    return { panelBottom: panelBox.bottom, sentenceTop: sentenceBox.top, sentenceBottom: sentenceBox.bottom, view: window.innerHeight };
  });
  assert(band, "active sentence missing for follow-scroll");
  assert(band.sentenceTop >= band.panelBottom - 2, "active sentence hid under the player");
  assert(band.sentenceTop < band.view * 0.75, "active sentence not in the reading band");

  await page.mouse.wheel(0, 480);
  await page.locator("#back-to-audio").waitFor({ state: "visible", timeout: 5000 });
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

  await page.locator("#back-to-audio").click();
  await page.locator("#back-to-audio").waitFor({ state: "hidden", timeout: 5000 });
  await page.waitForFunction(() => {
    const panel = document.querySelector(".player-panel");
    const current = document.querySelector(".word.current");
    const sentence = current?.closest("h1, h2, h3, p, blockquote, li");
    if (!panel || !sentence) return false;
    return sentence.getBoundingClientRect().top >= panel.getBoundingClientRect().bottom - 2;
  }, null, { timeout: 5000 });
  const bandAfterBack = await page.evaluate(() => {
    const panel = document.querySelector(".player-panel");
    const current = document.querySelector(".word.current");
    const sentence = current?.closest("h1, h2, h3, p, blockquote, li");
    if (!panel || !sentence) return undefined;
    return { panelBottom: panel.getBoundingClientRect().bottom, sentenceTop: sentence.getBoundingClientRect().top };
  });
  assert(bandAfterBack, "active sentence missing after Back to audio");
  assert(bandAfterBack.sentenceTop >= bandAfterBack.panelBottom - 2, "Back to audio left the sentence under the player");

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
  assert(knownSteps.has(step), "usage: node .cursor/skills/verify-pirate-radio/drive.mjs all|health|auth|article|read-along|queue");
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
