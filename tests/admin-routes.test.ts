import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { PirateRadioConfig } from "../src/config.js";
import { appendLibraryItem } from "../src/library.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { createInitialState } from "../src/state.js";
import { FakeAuthenticator, MemoryStore, adminUser, memberUser } from "./support/fakes.js";

const servers: Array<ReturnType<typeof createServer>> = [];
afterEach(async () => Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve())))));

const ADMIN_ROUTES = [
  { method: "GET", path: "/admin", adminStatus: 200 },
  { method: "POST", path: "/admin/propose-adapter", adminStatus: 400 },
  { method: "POST", path: "/admin/articles/test/delete", adminStatus: 303 },
  { method: "POST", path: "/simulate/accept/test", adminStatus: 200 },
  { method: "POST", path: "/simulate/skip/test", adminStatus: 200 },
  { method: "POST", path: "/simulate/refresh/missing", adminStatus: 404 },
] as const;

async function testServer(principal: FakeAuthenticator["principal"]) {
  const libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-admin-routes-"));
  await mkdir(join(libraryDir, "audio"), { recursive: true });
  await writeFile(join(libraryDir, "audio", "test.mp3"), "0123456789");
  await appendLibraryItem(libraryDir, {
    slug: "test",
    title: "Test Article",
    sourceUrl: "https://example.com/test",
    audioPath: join(libraryDir, "audio", "test.mp3"),
    jsonPath: join(libraryDir, "stories", "test.json"),
    textPath: join(libraryDir, "text", "test.txt"),
    publishedAt: "2026-07-16T00:00:00.000Z",
    generatedAt: "2026-07-16T01:00:00.000Z",
    estimatedCostUsd: 0.01,
    wordCount: 2,
    characterCount: 12,
  });
  const config: PirateRadioConfig = {
    port: 0, host: "127.0.0.1", publicBaseUrl: "https://pirate-radio.example.com",
    libraryDir, statePath: join(libraryDir, "state.json"), pollIntervalMs: 60_000,
    maxNotificationsPerPoll: 1, feedUrl: "https://example.com/feed.xml", feeds: [],
    enableAlignment: false, oidcScopes: "openid profile email groups", memberGroup: "pirate-radio-users",
    adminGroup: "pirate-radio-admins", sessionLifetimeHours: 24,
  };
  const authenticator = new FakeAuthenticator();
  authenticator.principal = principal;
  const handler = createPirateRadioRequestHandler({
    config,
    store: new MemoryStore(),
    authenticator,
    getState: async () => createInitialState(),
    decide: async () => {},
  });
  const server = createServer((request, response) => void handler(request, response));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing address");
  return { baseUrl: `http://127.0.0.1:${address.port}`, origin: config.publicBaseUrl };
}

async function call(baseUrl: string, origin: string, method: string, path: string) {
  const headers: Record<string, string> = { accept: "application/json" };
  if (method !== "GET") {
    headers.origin = origin;
    headers["content-type"] = "application/json";
  }
  return fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: method === "GET" ? undefined : JSON.stringify({}),
    redirect: "manual",
  });
}

describe("admin route authorization", () => {
  test.each(ADMIN_ROUTES)("$method $path returns 200-class success for an admin", async (route) => {
    const runtime = await testServer({ user: adminUser, isAdmin: true });
    const response = await call(runtime.baseUrl, runtime.origin, route.method, route.path);
    expect(response.status).toBe(route.adminStatus);
  });

  test.each(ADMIN_ROUTES)("$method $path returns 403 for an authenticated non-admin", async (route) => {
    const runtime = await testServer({ user: memberUser, isAdmin: false });
    const response = await call(runtime.baseUrl, runtime.origin, route.method, route.path);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "admin_required" });
  });

  test.each(ADMIN_ROUTES)("$method $path returns 401 when unauthenticated", async (route) => {
    const runtime = await testServer(undefined);
    const response = await call(runtime.baseUrl, runtime.origin, route.method, route.path);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "authentication_required" });
  });
});
