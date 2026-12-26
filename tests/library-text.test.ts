import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { PirateRadioConfig } from "../src/config.js";
import { appendLibraryItem } from "../src/library.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { FakeAuthenticator, MemoryStore, memberUser } from "./support/fakes.js";

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

async function writeArticle(libraryDir: string, slug: string, title: string, text: string, generatedAt: string) {
  await mkdir(join(libraryDir, "audio"), { recursive: true });
  await mkdir(join(libraryDir, "stories"), { recursive: true });
  await mkdir(join(libraryDir, "text"), { recursive: true });
  const audioPath = join(libraryDir, "audio", `${slug}.mp3`);
  const jsonPath = join(libraryDir, "stories", `${slug}.json`);
  const textPath = join(libraryDir, "text", `${slug}.txt`);
  await writeFile(audioPath, "0123456789");
  await writeFile(jsonPath, JSON.stringify({ title, text }));
  await writeFile(textPath, `${title}\n\n${text}\n`);
  await appendLibraryItem(libraryDir, {
    slug,
    title,
    sourceName: "Fixture",
    sourceUrl: `https://example.com/${slug}`,
    audioPath,
    jsonPath,
    textPath,
    publishedAt: generatedAt,
    generatedAt,
    estimatedCostUsd: 0,
    wordCount: text.split(/\s+/).length,
    characterCount: text.length,
  });
}

async function testServer(authenticated = true) {
  const libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-text-"));
  await writeArticle(
    libraryDir,
    "harbor",
    "Harbor Notes",
    "The harbor lights flickered twice before the night shift began.",
    "2026-01-02T00:00:00.000Z",
  );
  const config: PirateRadioConfig = {
    port: 0,
    host: "127.0.0.1",
    publicBaseUrl: "https://pirate-radio.example.com",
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
  const authenticator = new FakeAuthenticator({ user: memberUser, isAdmin: false });
  if (!authenticated) authenticator.principal = undefined;
  const handler = createPirateRadioRequestHandler({
    config,
    store: new MemoryStore(),
    authenticator,
  });
  const server = createServer((request, response) => void handler(request, response));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing address");
  return { baseUrl: `http://127.0.0.1:${address.port}`, libraryDir, authenticator };
}

describe("library text endpoint", () => {
  test("returns 401 when the caller has no session", async () => {
    const runtime = await testServer(false);
    const response = await fetch(`${runtime.baseUrl}/library-text.json`);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "authentication_required" });
  });

  test("serves slug to plain text and keeps article text out of library.json", async () => {
    const runtime = await testServer();
    const library = await fetch(`${runtime.baseUrl}/library.json`).then((response) => response.json()) as {
      items: Array<Record<string, unknown>>;
    };
    expect(JSON.stringify(library)).not.toContain("harbor lights flickered");
    expect(library.items[0]).not.toHaveProperty("text");

    const response = await fetch(`${runtime.baseUrl}/library-text.json`);
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBeTruthy();
    const body = await response.json() as { items: Record<string, string> };
    expect(body.items.harbor).toContain("harbor lights flickered twice");
  });

  test("returns 304 when If-None-Match matches the current ETag", async () => {
    const runtime = await testServer();
    const first = await fetch(`${runtime.baseUrl}/library-text.json`);
    const etag = first.headers.get("etag");
    expect(first.status).toBe(200);
    expect(etag).toBeTruthy();

    const cached = await fetch(`${runtime.baseUrl}/library-text.json`, {
      headers: { "if-none-match": etag ?? "" },
    });
    expect(cached.status).toBe(304);
    expect(await cached.text()).toBe("");

    await writeArticle(
      runtime.libraryDir,
      "pier",
      "Pier Notes",
      "A second article changes the library.",
      "2026-01-03T00:00:00.000Z",
    );
    const changed = await fetch(`${runtime.baseUrl}/library-text.json`, {
      headers: { "if-none-match": etag ?? "" },
    });
    expect(changed.status).toBe(200);
    expect(changed.headers.get("etag")).not.toBe(etag);
    const body = await changed.json() as { items: Record<string, string> };
    expect(body.items.pier).toContain("second article");
  });
});
