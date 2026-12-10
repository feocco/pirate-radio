import { expect, test } from "@playwright/test";
import { readPlayerRows } from "../playerLayout.js";
import { QA_XAI_KEY, startQaStack, UNSUPPORTED_SERVICE_TOKEN, type QaStack } from "./stack.js";

const TITLE = "Harbor Lights After Midnight";
const FIRST_PARAGRAPH = "The harbor lights flickered twice before the night shift began its slow walk along the pier.";
const LAST_PARAGRAPH = "By dawn the fog had lifted and the last ferry slipped quietly into its berth.";
const PROCESSING_TIMEOUT_MS = 60_000;

interface SubmissionRow {
  slug?: string;
  status: string;
  type?: string;
  sourceUrl?: string;
  error?: string;
}

let stack: QaStack;

test.beforeAll(async () => {
  stack = await startQaStack();
});

test.afterAll(async () => {
  await stack?.stop();
});

test("a submitted fixture URL is processed and the reader renders title, text, and the shared player", async ({ page }) => {
  const slug = `harbor-lights-${Date.now().toString(36)}`;
  const articleUrl = stack.fixtureArticleUrl(slug);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto(`${stack.baseUrl}/auth/login?returnTo=/`);
  await expect(page).toHaveURL(`${stack.baseUrl}/`);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#add-open")).toBeInViewport();
  await page.click("#add-open");
  await expect(page.locator("#add-dialog")).toBeVisible();
  await expect(page.locator("#add-url")).toHaveValue("");
  await expect(page.locator("#add-clipboard")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#add-dialog")).toBeHidden();

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.keyboard.press("Control+k");
  await expect(page.locator("#add-dialog.add-sheet")).toBeVisible();
  await expect(page.locator("#add-url")).toBeFocused();
  await expect(page.locator("#add-url")).toHaveValue("");
  await page.evaluate(async (url) => navigator.clipboard.writeText(url), articleUrl);
  await page.click("#add-clipboard");
  await expect(page.locator("#add-preview-title")).toHaveText(TITLE, { timeout: 15_000 });
  await expect(page.locator("#add-preview")).not.toContainText(FIRST_PARAGRAPH);
  await page.click("#add-submit");
  await expect(page.locator("#add-status")).toHaveText(/^Queued\./);

  let submission: SubmissionRow | undefined;
  await expect
    .poll(
      async () => {
        const response = await page.request.get(`${stack.baseUrl}/submissions.json`);
        const { items } = (await response.json()) as { items: SubmissionRow[] };
        submission = items.find((item) => item.sourceUrl === articleUrl);
        return submission?.status;
      },
      { timeout: PROCESSING_TIMEOUT_MS, message: "submission reaches a terminal status" },
    )
    .toMatch(/^(succeeded|failed)$/);
  expect(submission, `submission error: ${submission?.error}\n${stack.serveLog()}`).toMatchObject({ status: "succeeded", slug });

  await page.goto(`${stack.baseUrl}/`);
  const card = page.locator(".item", { hasText: TITLE });
  await expect(card.locator(".shk-btn_toggle")).toBeVisible();
  const thumb = card.locator("img.thumb");
  await expect(thumb).toHaveAttribute("src", new RegExp(`^/images/${slug}\\.card\\.webp$`));
  await expect(thumb).toHaveAttribute("loading", "lazy");
  await expect(thumb).toHaveAttribute("width", "600");
  await expect(thumb).toHaveAttribute("height", "375");
  await expect(page.locator(".thumb.placeholder")).toHaveCount(0);
  expect(await page.locator(".item img.thumb").count()).toBe(await page.locator(".item").count());
  const imageResponse = await page.request.get(`${stack.baseUrl}${await thumb.getAttribute("src")}`);
  expect(imageResponse.status()).toBe(200);
  expect(imageResponse.headers()["content-type"]).toContain("image/webp");
  expect(imageResponse.headers()["cache-control"]).toContain("max-age=604800");
  expect((await imageResponse.body()).byteLength).toBeLessThan(100_000);
  const library = (await (await page.request.get(`${stack.baseUrl}/library.json`)).json()) as {
    items: Array<{ slug?: string; imageUrl?: string; imageOrigin?: string; imageWidth?: number; imageHeight?: number }>;
  };
  expect(library.items.find((item) => item.slug === slug)).toMatchObject({
    imageUrl: `/images/${slug}.webp`,
    imageOrigin: "og",
    imageWidth: 600,
    imageHeight: 375,
  });

  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    const cards = page.locator(".item");
    expect(await cards.count()).toBeGreaterThan(0);
    for (let index = 0; index < (await cards.count()); index += 1) {
      const row = cards.nth(index);
      await row.locator(".shk-btn_more").scrollIntoViewIfNeeded();
      const closed = await row.evaluate(readPlayerRows);
      expect(closed.basicOverlaps, `${viewport.width}px transport`).toEqual([]);
      expect(closed.basicOutside, `${viewport.width}px transport inside the card`).toEqual([]);
      expect(closed.dotsTappable, `${viewport.width}px dots`).toBe(true);

      await row.locator(".shk-btn_more").click();
      await expect.poll(() => row.locator(".shk").getAttribute("data-extra")).toBe("");
      // Chromium reports no cast devices, so the button the player added stays hidden.
      await row.locator(".shk-btn_cast").evaluate((button) => {
        (button as HTMLElement).hidden = false;
      });
      const opened = await row.evaluate(readPlayerRows);
      expect(opened.extraNames, `${viewport.width}px more options`).toEqual(
        expect.arrayContaining(["toggle volume", "download", "Cast", "more controls"]),
      );
      expect(opened.extraOverlaps, `${viewport.width}px more options`).toEqual([]);
      expect(opened.extraOutside, `${viewport.width}px more options inside the card`).toEqual([]);
      expect(opened.dotsTappable, `${viewport.width}px dots while open`).toBe(true);

      await row.locator(".shk").evaluate((player) => player.setAttribute("data-cast", ""));
      const casting = await row.evaluate(readPlayerRows);
      expect(casting.extraOverlaps, `${viewport.width}px while casting`).toEqual([]);
      expect(casting.extraOutside, `${viewport.width}px while casting`).toEqual([]);
      expect(casting.dotsTappable, `${viewport.width}px dots while casting`).toBe(true);
      await row.locator(".shk-btn_more").click();
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: test.info().outputPath("reader-library.png"), fullPage: true });

  const audioResponse = page.waitForResponse((response) => new URL(response.url()).pathname === `/audio/${slug}.mp3`);
  await card.locator(`a.readlink[href="/article/${slug}"]`).click();
  await expect(page).toHaveURL(`${stack.baseUrl}/article/${slug}`);

  await expect(page.locator(".article-hero h1")).toHaveText(TITLE);
  await expect(page.locator(".hero-image")).toHaveAttribute("src", `/images/${slug}.webp`);
  const body = page.locator("#story-body");
  await expect(body).toContainText(FIRST_PARAGRAPH);
  await expect(body).toContainText(LAST_PARAGRAPH);
  await expect(body).not.toContainText("reader comment");
  await expect(body).not.toContainText("Subscribe");

  const player = page.locator("#article-player");
  await expect(player.locator(".shk-btn_toggle")).toBeVisible();
  await expect(player.locator(".shk-time_duration")).not.toHaveText(/^(00:)?00:00$/);
  expect([200, 206]).toContain((await audioResponse).status());

  expect(stack.xaiRequests.length).toBeGreaterThan(0);
  expect(stack.xaiRequests.every((request) => request.authorization === `Bearer ${QA_XAI_KEY}`)).toBe(true);
  const spokenText = stack.xaiRequests.map((request) => request.text).join("\n");
  expect(spokenText).toContain(TITLE);
  expect(spokenText).toContain(FIRST_PARAGRAPH);
  expect(stack.blockedRequests()).toEqual([]);
  expect(pageErrors).toEqual([]);

  const duration = await player.locator(".shk-time_duration").textContent();
  await page.screenshot({ path: test.info().outputPath("reader-article.png"), fullPage: true });
  console.log(
    `[qa] PASS slug=${slug} submission=${submission?.status} title="${TITLE}" ` +
      `player.duration=${duration} audio=${(await audioResponse).status()} ` +
      `mockXaiRequests=${stack.xaiRequests.length} blockedExternal=${stack.blockedRequests().length}`,
  );
});

test("Add to queue enables while preview is stalled", async ({ page }) => {
  const articleUrl = "https://x.com/fixture_reader/status/1847291055839200000";
  let previewStarted = 0;
  const stalls: Array<() => void> = [];
  await page.route("**/queue/preview", async (route) => {
    previewStarted += 1;
    await new Promise<void>((resolve) => stalls.push(resolve));
    await route.abort().catch(() => {});
  });

  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${stack.baseUrl}/auth/login?returnTo=/`);
    await expect(page).toHaveURL(`${stack.baseUrl}/`);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.click("#add-open");
    await expect(page.locator("#add-dialog")).toBeVisible();
    await expect(page.locator("#add-submit")).toBeDisabled();

    await page.evaluate(async (url) => navigator.clipboard.writeText(url), articleUrl);
    await page.click("#add-clipboard");
    await expect(page.locator("#add-url")).toHaveValue(articleUrl);
    await expect(page.locator("#add-submit")).toBeEnabled({ timeout: 1_000 });
    await expect.poll(() => previewStarted, { timeout: 1_000 }).toBeGreaterThan(0);

    const posted = page.waitForRequest(
      (request) => request.method() === "POST" && new URL(request.url()).pathname === "/queue/convert-url",
    );
    await page.click("#add-submit");
    expect((await posted).postDataJSON()).toEqual({ url: articleUrl });
  } finally {
    for (const release of stalls) release();
  }
});

test("bots authenticate only with an OIDC browser-session cookie, never a bearer or service token", async ({ page, playwright }) => {
  await page.goto(`${stack.baseUrl}/auth/login?returnTo=/`);
  const session = (await page.context().cookies()).find((cookie) => cookie.name === "pirate_radio_session");
  expect(session).toMatchObject({ httpOnly: true, secure: true });

  const bot = await playwright.request.newContext({ baseURL: stack.baseUrl, maxRedirects: 0 });
  try {
    expect((await bot.get("/health")).status()).toBe(200);
    const botCredentials: Array<[label: string, headers: Record<string, string>]> = [
      ["no credential", {}],
      ["bearer service token", { authorization: `Bearer ${UNSUPPORTED_SERVICE_TOKEN}` }],
      ["x-api-key service token", { "x-api-key": UNSUPPORTED_SERVICE_TOKEN }],
    ];
    for (const [label, headers] of botCredentials) {
      const rejected = await bot.get("/library.json", { headers });
      expect(rejected.status(), label).toBe(401);
      expect(await rejected.json()).toMatchObject({ error: "authentication_required" });
    }

    const cookie = { cookie: `pirate_radio_session=${session!.value}` };
    const me = await bot.get("/auth/me", { headers: cookie });
    expect(me.status()).toBe(200);
    expect(await me.json()).toMatchObject({ username: "qa.reader" });
    expect((await bot.get("/library.json", { headers: cookie })).status()).toBe(200);

    const noOrigin = await bot.post("/auth/logout", { headers: cookie });
    expect(noOrigin.status()).toBe(403);
    expect(await noOrigin.json()).toMatchObject({ error: "invalid_origin" });
    expect((await bot.post("/auth/logout", { headers: { ...cookie, origin: stack.baseUrl } })).status()).toBe(303);
    expect((await bot.get("/auth/me", { headers: cookie })).status()).toBe(401);
  } finally {
    await bot.dispose();
  }
  console.log("[qa] PASS bot-auth: bearer/x-api-key/PIRATE_RADIO_SERVICE_TOKEN rejected (401); session cookie accepted; writes need Origin (403 without); logout revokes");
});

test("the old queue URL redirects to the library", async ({ page }) => {
  await page.goto(`${stack.baseUrl}/auth/login?returnTo=/queue`);
  await expect(page).toHaveURL(`${stack.baseUrl}/`);
  await expect(page.locator("#add-open")).toBeVisible();
  await expect(page.locator("#article-url")).toHaveCount(0);

  await page.goto(`${stack.baseUrl}/backlog`);
  await expect(page).toHaveURL(`${stack.baseUrl}/`);
  await expect(page.locator("#add-open")).toBeVisible();
});
