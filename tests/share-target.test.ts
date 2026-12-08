import { createServer, request as httpRequest } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { articleUrlInText } from "../src/addArticle.js";
import { parseWebUrl, validateArticleUrl } from "../src/backlog.js";
import type { PirateRadioConfig } from "../src/config.js";
import { createInitialState } from "../src/state.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { shareIntake, shareNavigationCanWrite } from "../src/shareTarget.js";
import { renderReaderHtml } from "../src/reader.js";
import { webAppManifest } from "../src/webAppManifest.js";
import { FakeAuthenticator, MemoryStore, memberUser } from "./support/fakes.js";

const X_TEXT = "A dispatch worth hearing https://x.com/demishassabis/status/2076957440109625718.";
const X_URL = "https://x.com/demishassabis/status/2076957440109625718";
const navigation = {
  "sec-fetch-site": "none",
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
  accept: "text/html",
};

describe("shared text uses the quick-add URL extract", () => {
  test("pulls an http URL out of title-plus-link text and drops trailing punctuation", () => {
    expect(articleUrlInText(X_TEXT)).toBe(X_URL);
    expect(articleUrlInText("")).toBe("");
    expect(articleUrlInText("javascript:alert(1)")).toBe("");
    expect(articleUrlInText("https://localhost/p/local")).toBe("");
    expect(renderReaderHtml()).toContain(articleUrlInText.toString());
    expect(renderReaderHtml()).toContain(parseWebUrl.toString());
  });

  test("queues a first-party navigation and only confirms a cross-site one", async () => {
    await expect(shareIntake({ title: "", text: X_TEXT, url: "" }, navigation)).resolves.toEqual({
      kind: "queue",
      url: X_URL,
    });
    await expect(shareIntake(
      { title: "ignored", text: "see https://example.com/nope", url: "https://www.hyperdimensional.co/p/what-should-be-done?utm=1" },
      navigation,
    )).resolves.toEqual({
      kind: "queue",
      url: "https://www.hyperdimensional.co/p/what-should-be-done",
    });
    await expect(shareIntake({ title: "", text: X_TEXT, url: "" }, { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" })).resolves.toEqual({
      kind: "confirm",
      url: X_URL,
    });
    expect(shareNavigationCanWrite({ "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" })).toBe(false);
    await expect(shareIntake({ title: "no link", text: "just words", url: "" }, navigation)).resolves.toMatchObject({
      kind: "reject",
      error: "Enter a valid URL.",
    });
    await expect(shareIntake({ title: "", text: "https://x.com/i/article/1847291055839200000?s=19", url: "" }, navigation)).resolves.toEqual({
      kind: "queue",
      url: "https://x.com/i/article/1847291055839200000",
    });
  });

  test("scheme-less X article and Substack text shares queue as https URLs", async () => {
    const xText = "x.com/i/article/2076946210397552640";
    const xUrl = "https://x.com/i/article/2076946210397552640";
    const substackText = "www.noahpinion.blog/p/foo";
    const substackUrl = "https://www.noahpinion.blog/p/foo";
    expect(articleUrlInText(xText)).toBe(xUrl);
    expect(articleUrlInText(`Read ${substackText}`)).toBe(substackUrl);
    await expect(shareIntake({ title: "", text: xText, url: "" }, navigation)).resolves.toEqual({
      kind: "queue",
      url: xUrl,
    });
    await expect(shareIntake({ title: "Noahpinion", text: `Read ${substackText}`, url: "" }, navigation)).resolves.toEqual({
      kind: "queue",
      url: substackUrl,
    });
  });

  test("javascript, ftp, mailto, and plain text stay rejected", async () => {
    for (const text of [
      "javascript:alert(1)",
      "ftp://files.example/doc",
      "mailto:reader@example.com",
      "see ftp://files.example/doc please",
      "not a url",
    ]) {
      expect(articleUrlInText(text)).toBe("");
      await expect(shareIntake({ title: "", text, url: "" }, navigation)).resolves.toMatchObject({
        kind: "reject",
        error: "Enter a valid URL.",
      });
    }
  });
});

describe("share target route", () => {
  const servers: Array<ReturnType<typeof createServer>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    })));
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  test("serves the manifest and icons without a session, and the manifest carries the GET share target", async () => {
    const baseUrl = await start();
    const manifestResponse = await fetch(`${baseUrl}/manifest.webmanifest`);
    expect(manifestResponse.status).toBe(200);
    expect(manifestResponse.headers.get("content-type")).toContain("application/manifest+json");
    expect(await manifestResponse.json()).toEqual(webAppManifest());
    expect(JSON.stringify(await (await fetch(`${baseUrl}/manifest.webmanifest`)).json())).not.toMatch(/token|email|cookie|secret/i);

    const icon = await fetch(`${baseUrl}/pwa/icon-192.png`);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toContain("image/png");
    expect(Buffer.from(await icon.arrayBuffer()).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect((await fetch(`${baseUrl}/pwa/icon-512.png`)).status).toBe(200);
    expect((await fetch(`${baseUrl}/library.json`)).status).toBe(401);
  });

  test("an expired session redirects to login with the share URL intact and does not queue", async () => {
    const store = new MemoryStore();
    const baseUrl = await start(store, false);
    const share = "/share-target?text=" + encodeURIComponent(X_TEXT) + "&url=";
    const response = await fetch(`${baseUrl}${share}`, { redirect: "manual", headers: navigation });
    expect(response.status).toBe(302);
    const location = response.headers.get("location") ?? "";
    const returnTo = new URL(location, baseUrl).searchParams.get("returnTo");
    expect(returnTo).toBe(share);
    expect(store.submissionRows).toEqual([]);
  });

  test("a first-party share queues through the pasted-URL intake, and a cross-site share does not", async () => {
    const store = new MemoryStore();
    const queued: string[] = [];
    const baseUrl = await start(store, true, queued);
    const headers = { ...navigation, origin: "https://evil.example" };
    const shared = await send(`${baseUrl}/share-target?text=${encodeURIComponent(`Read ${X_TEXT}`)}&url=`, headers);
    expect(shared.status).toBe(200);
    expect(shared.text).toContain('id="share-status" role="status">Queued.</p>');
    expect(store.submissionRows.map((item) => item.sourceUrl)).toEqual([X_URL]);
    expect(queued).toEqual(["2076957440109625718"]);

    const crossSite = await send(`${baseUrl}/share-target?url=${encodeURIComponent("https://www.hyperdimensional.co/p/other-story")}`, {
      ...navigation,
      "sec-fetch-site": "cross-site",
    });
    const page = crossSite.text;
    expect(page).toContain("https://www.hyperdimensional.co/p/other-story");
    expect(page).toContain('id="share-add"');
    expect(page).toContain('<p id="share-status" role="status"></p>');
    expect(page).not.toContain('id="share-status" role="status">Queued.</p>');
    expect(store.submissionRows).toHaveLength(1);

    const blocked = await fetch(`${baseUrl}/queue/convert-url`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "pirate_radio_session=member" },
      body: JSON.stringify({ url: "https://www.hyperdimensional.co/p/other-story" }),
    });
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ error: "invalid_origin" });
    expect(store.submissionRows).toHaveLength(1);
  });

  test("a shared X link with tracking params queues the same URL as quick-add", async () => {
    const shared = "https://x.com/illscience/status/2129966778709418122?a=mrqMBcI-0D1qHg4J2bQ&s=19";
    const paste = `Title ${shared}`;
    const pasted = articleUrlInText(paste);
    expect(pasted).toBe(shared);
    expect(articleUrlInText(shared)).toBe(shared);
    const quickAdd = await validateArticleUrl(pasted);
    const tracked = await validateArticleUrl(
      "https://mobile.x.com/illscience/status/2129966778709418122?t=12&si=abc&s=19",
    );
    expect(quickAdd).toMatchObject({
      ok: true,
      url: "https://x.com/illscience/status/2129966778709418122",
      slug: "2129966778709418122",
    });
    expect(tracked).toMatchObject({ ok: true, url: quickAdd.ok ? quickAdd.url : "" });

    const store = new MemoryStore();
    const queued: string[] = [];
    const baseUrl = await start(store, true, queued);
    const canonical = quickAdd.ok ? quickAdd.url : "";
    const byUrl = await send(`${baseUrl}/share-target?url=${encodeURIComponent(shared)}`, navigation);
    const byText = await send(`${baseUrl}/share-target?text=${encodeURIComponent(paste)}&url=`, navigation);
    expect(byUrl.status).toBe(200);
    expect(byText.status).toBe(200);
    expect(byUrl.text).toContain(`id="share-url">${canonical}</p>`);
    expect(byText.text).toContain(`id="share-url">${canonical}</p>`);
    expect(byUrl.text).toContain('id="share-status" role="status">Queued.</p>');
    expect(byText.text).toContain('id="share-status" role="status">Queued.</p>');
    expect(store.submissionRows.map((item) => item.sourceUrl)).toEqual([canonical, canonical]);
    expect(queued).toEqual(["2129966778709418122", "2129966778709418122"]);

    const added = await fetch(`${baseUrl}/queue/convert-url`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://127.0.0.1:8123",
      },
      body: JSON.stringify({ url: pasted }),
    });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ ok: true, slug: "2129966778709418122" });
    expect(store.submissionRows[0]?.sourceUrl).toBe(pasted);
    expect(await validateArticleUrl(store.submissionRows[0]?.sourceUrl ?? "")).toMatchObject({
      ok: true,
      url: canonical,
    });
  });

  test("scheme-less X article and Substack text shares are queued as https URLs", async () => {
    const xText = "x.com/i/article/2076946210397552640";
    const xUrl = "https://x.com/i/article/2076946210397552640";
    const substackText = "www.noahpinion.blog/p/foo";
    const substackUrl = "https://www.noahpinion.blog/p/foo";
    const store = new MemoryStore();
    const queued: string[] = [];
    const baseUrl = await start(store, true, queued);
    const previousKey = process.env.CURSOR_API_KEY;
    process.env.CURSOR_API_KEY = "crsr_test";
    try {
      const xShare = await send(`${baseUrl}/share-target?text=${encodeURIComponent(xText)}&url=`, navigation);
      const substackShare = await send(
        `${baseUrl}/share-target?text=${encodeURIComponent(`Read ${substackText}`)}&url=`,
        navigation,
      );
      expect(xShare.status).toBe(200);
      expect(substackShare.status).toBe(200);
      expect(xShare.text).toContain(`id="share-url">${xUrl}</p>`);
      expect(xShare.text).toContain('id="share-status" role="status">Queued.</p>');
      expect(substackShare.text).toContain(`id="share-url">${substackUrl}</p>`);
      expect(substackShare.text).toContain('id="share-status" role="status">Queued.</p>');
    } finally {
      if (previousKey === undefined) delete process.env.CURSOR_API_KEY;
      else process.env.CURSOR_API_KEY = previousKey;
    }
    expect(store.submissionRows.map((item) => item.sourceUrl)).toEqual([substackUrl, xUrl]);
    expect(queued).toEqual(["x-com-2076946210397552640", "noahpinion-blog-foo"]);
  });

  test("an X article link share queues through the cloud-extract intake", async () => {
    const article = "https://mobile.x.com/i/article/2076946210397552640?s=19";
    const store = new MemoryStore();
    const queued: string[] = [];
    const baseUrl = await start(store, true, queued);
    const previousKey = process.env.CURSOR_API_KEY;
    process.env.CURSOR_API_KEY = "crsr_test";
    try {
      const response = await send(
        `${baseUrl}/share-target?text=${encodeURIComponent(`Title ${article}`)}&url=`,
        navigation,
      );
      expect(response.status).toBe(200);
      expect(response.text).toContain('id="share-status" role="status">Queued.</p>');
      expect(response.text).toContain('id="share-url">https://mobile.x.com/i/article/2076946210397552640</p>');
    } finally {
      if (previousKey === undefined) delete process.env.CURSOR_API_KEY;
      else process.env.CURSOR_API_KEY = previousKey;
    }
    expect(store.submissionRows.map((item) => item.sourceUrl)).toEqual([
      "https://mobile.x.com/i/article/2076946210397552640",
    ]);
    expect(queued).toEqual(["x-com-2076946210397552640"]);
  });

  test("a share with no link shows what arrived", async () => {
    const baseUrl = await start(new MemoryStore(), true);
    const response = await send(`${baseUrl}/share-target?title=Hello&text=no%20link%20here&url=`, navigation);
    const page = response.text;
    expect(page).toContain("Enter a valid URL.");
    expect(page).toContain("Hello");
    expect(page).toContain("no link here");
  });

  async function start(store = new MemoryStore(), signedIn = false, queued: string[] = []): Promise<string> {
    const libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-share-"));
    dirs.push(libraryDir);
    const config: PirateRadioConfig = {
      port: 0,
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1:8123",
      libraryDir,
      statePath: join(libraryDir, "state.json"),
      pollIntervalMs: 60_000,
      maxNotificationsPerPoll: 1,
      feedUrl: "https://example.com/feed.xml",
      feeds: [],
      enableAlignment: false,
      oidcScopes: "openid profile email groups",
      memberGroup: "pirate-radio-users",
      adminGroup: "pirate-radio-admins",
      sessionLifetimeHours: 24,
    };
    const authenticator = new FakeAuthenticator();
    authenticator.principal = signedIn ? { user: memberUser, isAdmin: false } : undefined;
    const handler = createPirateRadioRequestHandler({
      config,
      store,
      authenticator,
      getState: async () => createInitialState(),
      decide: async (slug) => {
        queued.push(slug);
      },
    });
    const server = createServer((request, response) => {
      void handler(request, response);
    });
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.listen(0, "127.0.0.1", () => resolve());
      server.once("error", reject);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected an ephemeral TCP port");
    return `http://127.0.0.1:${address.port}`;
  }
});

function send(url: string, headers: Record<string, string>): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = httpRequest({
      hostname: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: "GET",
      headers,
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}
