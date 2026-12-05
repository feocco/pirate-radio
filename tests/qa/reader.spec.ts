import { expect, test, type Page } from "@playwright/test";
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

  await page.goto(`${stack.baseUrl}/auth/login?returnTo=/queue`);
  await expect(page).toHaveURL(`${stack.baseUrl}/queue`);

  await page.fill("#article-url", articleUrl);
  await page.click("#queue-url");
  await expect(page.locator("#url-status")).toHaveText(/^Queued\./);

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
  await expect(thumb).toHaveAttribute("src", new RegExp(`^/images/${slug}\\.webp$`));
  await expect(page.locator(".thumb.placeholder")).toHaveCount(0);
  expect(await page.locator(".item img.thumb").count()).toBe(await page.locator(".item").count());
  const imageResponse = await page.request.get(`${stack.baseUrl}${await thumb.getAttribute("src")}`);
  expect(imageResponse.status()).toBe(200);
  expect(imageResponse.headers()["content-type"]).toContain("image/webp");
  const library = (await (await page.request.get(`${stack.baseUrl}/library.json`)).json()) as {
    items: Array<{ slug?: string; imageUrl?: string; imageOrigin?: string }>;
  };
  expect(library.items.find((item) => item.slug === slug)).toMatchObject({
    imageUrl: `/images/${slug}.webp`,
    imageOrigin: "og",
  });

  const audioResponse = page.waitForResponse((response) => new URL(response.url()).pathname === `/audio/${slug}.mp3`);
  await card.locator(`a.readlink[href="/article/${slug}"]`).click();
  await expect(page).toHaveURL(`${stack.baseUrl}/article/${slug}`);

  await expect(page.locator(".article-hero h1")).toHaveText(TITLE);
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

test.describe("draft add article previews", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("the default library and the queue page do not show a draft add control", async ({ page }) => {
    await page.goto(`${stack.baseUrl}/auth/login?returnTo=/`);
    await expect(page).toHaveURL(`${stack.baseUrl}/`);
    await expect(page.locator("#library")).toBeVisible();
    await expect(page.locator("#add-form")).toHaveCount(0);
    await page.goto(`${stack.baseUrl}/?add=nope`);
    await expect(page.locator("#library")).toBeVisible();
    await expect(page.locator("#add-form")).toHaveCount(0);
    await page.goto(`${stack.baseUrl}/queue`);
    await expect(page.locator("#article-url")).toBeVisible();
    await expect(page.locator("#queue-url")).toBeVisible();
    await expect(page.locator("#add-form")).toHaveCount(0);
  });

  test("option A opens from the keyboard, previews the fixture, and queues it", async ({ page }) => {
    await queueFixtureFromLibrary(page, "a");
  });

  test("option B pastes from the clipboard chip, previews the fixture, and queues it", async ({ page }) => {
    await queueFixtureFromLibrary(page, "b");
  });

  test("option C opens the sheet, previews the fixture, and queues it", async ({ page }) => {
    await queueFixtureFromLibrary(page, "c");
  });
});

async function queueFixtureFromLibrary(page: Page, variant: "a" | "b" | "c") {
  const slug = `harbor-${variant}-${Date.now().toString(36)}`;
  const articleUrl = stack.fixtureArticleUrl(slug);
  await page.goto(`${stack.baseUrl}/auth/login?returnTo=${encodeURIComponent(`/?add=${variant}`)}`);
  await expect(page).toHaveURL(`${stack.baseUrl}/?add=${variant}`);
  await expect(page.locator("#library")).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  if (variant === "a") await page.keyboard.press("Control+k");
  if (variant === "c") {
    await expect(page.locator("#add-open")).toBeInViewport();
    await page.click("#add-open");
  }
  await expect(page.locator("#add-url")).toBeVisible();
  await expect(page.locator("#add-clipboard")).toBeVisible();
  if (variant !== "b") {
    await page.keyboard.press("Escape");
    await expect(page.locator("#add-dialog")).toBeHidden();
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  if (variant === "a") await page.keyboard.press("Control+k");
  if (variant === "c") await page.click("#add-open");
  await expect(page.locator("#add-clipboard")).toBeVisible();
  await page.evaluate(async (url) => navigator.clipboard.writeText(url), articleUrl);
  await page.click("#add-clipboard");
  await expect(page.locator("#add-preview-title")).toHaveText(TITLE, { timeout: 15_000 });
  await expect(page.locator("#add-preview-site")).toHaveText("Pirate Radio Qa");
  await expect(page.locator("#add-preview-meta")).toContainText("Quinn Fixture");
  await expect(page.locator("#add-preview")).not.toContainText(FIRST_PARAGRAPH);
  await page.click("#add-submit");
  await expect(page.locator("#add-status")).toHaveText(/^(Queued|Already processing|Already in the library)\./);
  await expect(page.locator("#add-activity")).toContainText(TITLE);
  await expect(page.locator("#add-activity")).toContainText(/Queued|Processing|Succeeded/);

  const response = await page.request.get(`${stack.baseUrl}/submissions.json`);
  const body = (await response.json()) as { items: SubmissionRow[] };
  const row = body.items.find((item) => item.sourceUrl === articleUrl);
  expect(row?.type).toBe("url");
  expect(row?.status).toMatch(/^(queued|processing|succeeded)$/);
  console.log(`[qa] PASS add-preview ${variant} slug=${slug} status=${row?.status}`);
}
