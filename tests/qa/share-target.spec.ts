import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { DEFAULT_QA_DATABASE_URL, startQaStack, type QaStack } from "./stack.js";

interface SubmissionRow {
  slug?: string;
  status: string;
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

test("a shared title-plus-link is queued and read aloud", async ({ page }) => {
  const slug = `share-direct-${Date.now().toString(36)}`;
  const articleUrl = stack.fixtureArticleUrl(slug);
  await signIn(page);
  await page.goto(shareUrl(`Night reading ${articleUrl}`));
  await expect(page.locator("#share-status")).toHaveText("Queued.");
  await expect(page.locator("#share-url")).toHaveText(articleUrl);
  await page.screenshot({ path: "/opt/cursor/artifacts/share-target-queued.png", fullPage: true });
  const submission = await waitForSubmission(page, articleUrl, /^(succeeded|failed)$/);
  expect(submission, stack.serveLog()).toMatchObject({ status: "succeeded", slug });
});

test("a shared link survives an expired session and is queued after login", async ({ page }) => {
  const slug = `share-expired-${Date.now().toString(36)}`;
  const articleUrl = stack.fixtureArticleUrl(slug);
  await signIn(page);
  const session = (await page.context().cookies()).find((cookie) => cookie.name === "pirate_radio_session");
  expect(session?.value).toBeTruthy();
  const tokenHash = createHash("sha256").update(session!.value, "utf8").digest("hex");
  const pool = new Pool({ connectionString: process.env.PIRATE_RADIO_QA_DATABASE_URL ?? DEFAULT_QA_DATABASE_URL });
  try {
    const expired = await pool.query("UPDATE sessions SET expires_at = now() - interval '1 hour' WHERE token_hash = $1", [tokenHash]);
    expect(expired.rowCount).toBe(1);
  } finally {
    await pool.end();
  }

  await page.goto(shareUrl(`After midnight ${articleUrl}`));
  await expect(page).toHaveURL(new RegExp(`/share-target\\?`));
  await expect(page.locator("#share-url")).toHaveText(articleUrl);
  await expect(page.locator("#share-status")).toHaveText(/Queued\.|Already processing\./);
  const submission = await waitForSubmission(page, articleUrl, /^(queued|processing|succeeded|failed)$/);
  expect(submission?.status, stack.serveLog()).not.toBe("failed");
});

test("a cross-site share shows the link and does not queue until Add to queue", async ({ page }) => {
  const slug = `share-cross-${Date.now().toString(36)}`;
  const articleUrl = stack.fixtureArticleUrl(slug);
  await signIn(page);
  const target = shareUrl(`From elsewhere ${articleUrl}`);
  const attacker = createServer((_request, response) => {
    const href = target.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><a id="go" href="${href}">Share</a>`);
  });
  await new Promise<void>((resolve) => attacker.listen(0, "127.0.0.1", () => resolve()));
  const address = attacker.address();
  if (!address || typeof address === "string") throw new Error("Expected an attacker port");
  try {
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.click("#go");
    await expect(page.locator("#share-url")).toHaveText(articleUrl);
    await expect(page.locator("#share-add")).toBeVisible();
    await expect(page.locator("#share-status")).toHaveText("");
    expect(await submissionFor(page, articleUrl)).toBeUndefined();
    await page.screenshot({ path: "/opt/cursor/artifacts/share-target-confirm.png", fullPage: true });

    await page.click("#share-add");
    await expect(page.locator("#share-status")).toHaveText("Queued.");
    const submission = await waitForSubmission(page, articleUrl, /^(queued|processing|succeeded|failed)$/);
    expect(submission?.status).not.toBe("failed");
  } finally {
    await new Promise<void>((resolve) => attacker.close(() => resolve()));
  }
});

test("the install manifest and icons load without a session", async ({ playwright }) => {
  const anonymous = await playwright.request.newContext({ baseURL: stack.baseUrl });
  try {
    const manifest = await anonymous.get("/manifest.webmanifest");
    expect(manifest.status()).toBe(200);
    expect(manifest.headers()["content-type"]).toContain("application/manifest+json");
    const body = await manifest.json();
    expect(body.share_target).toEqual({
      action: "/share-target",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    });
    expect(JSON.stringify(body)).not.toMatch(/token|email|cookie|secret/i);
    expect((await anonymous.get("/pwa/icon-192.png")).status()).toBe(200);
    expect((await anonymous.get("/pwa/icon-512.png")).status()).toBe(200);
    expect((await anonymous.get("/library.json")).status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }
});

async function signIn(page: import("@playwright/test").Page): Promise<void> {
  await page.goto(`${stack.baseUrl}/auth/login?returnTo=/`);
  await expect(page).toHaveURL(`${stack.baseUrl}/`);
}

function shareUrl(text: string): string {
  return `${stack.baseUrl}/share-target?text=${encodeURIComponent(text)}&url=`;
}

async function submissionFor(page: import("@playwright/test").Page, articleUrl: string): Promise<SubmissionRow | undefined> {
  const response = await page.request.get(`${stack.baseUrl}/submissions.json`);
  const { items } = (await response.json()) as { items: SubmissionRow[] };
  return items.find((item) => item.sourceUrl === articleUrl);
}

async function waitForSubmission(
  page: import("@playwright/test").Page,
  articleUrl: string,
  status: RegExp,
): Promise<SubmissionRow | undefined> {
  let submission: SubmissionRow | undefined;
  await expect.poll(async () => {
    submission = await submissionFor(page, articleUrl);
    return submission?.status;
  }, { timeout: 60_000 }).toMatch(status);
  return submission;
}
