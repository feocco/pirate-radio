import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { PirateRadioConfig } from "../src/config.js";
import {
  dropUnapprovedPodcastState,
  isStoredPodcastEnclosureUrl,
  type PirateArticle,
} from "../src/feed.js";
import { PirateRadioService } from "../src/server.js";
import { createInitialState, type PirateRadioState } from "../src/state.js";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function article(id: string, heroImageOriginalUrl?: string): PirateArticle {
  return {
    id,
    title: id,
    url: `https://piratewires.substack.com/p/${id}`,
    slug: id,
    author: "Example Host",
    publishedAt: "",
    description: "",
    heroImageOriginalUrl,
  };
}

describe("stored podcast state", () => {
  test("drops unapproved podcast pending state and leaves approved and image items", () => {
    const state = createInitialState();
    const pending = article(
      "example-episode",
      "https://cdn.example.com/example-hash.mp3?token=1",
    );
    const approved = article(
      "example-episode-approved",
      "https://api.substack.com/feed/podcast/1001/example-hash.mp3",
    );
    const image = article(
      "example-note",
      "https://substackcdn.com/image/fetch/f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2Fexample-hash.jpg",
    );
    const skipped = article("example-episode-skipped", "https://cdn.example.com/example-hash.wav");
    state.pending[pending.slug!] = pending;
    state.seen[pending.id] = pending;
    state.pending[approved.slug!] = approved;
    state.seen[approved.id] = approved;
    state.approved[approved.id] = { article: approved, decidedAt: "2026-03-02T00:00:00.000Z" };
    state.pending[image.slug!] = image;
    state.seen[image.id] = image;
    state.skipped[skipped.id] = { article: skipped, decidedAt: "2026-03-02T00:00:00.000Z" };
    state.seen[skipped.id] = skipped;

    expect(dropUnapprovedPodcastState(state).map((item) => item.id)).toEqual(["example-episode"]);
    expect(state.pending).not.toHaveProperty("example-episode");
    expect(state.seen).not.toHaveProperty("example-episode");
    expect(state.pending["example-episode-approved"]).toBe(approved);
    expect(state.seen["example-episode-approved"]).toBe(approved);
    expect(state.approved["example-episode-approved"]?.article).toBe(approved);
    expect(state.pending["example-note"]).toBe(image);
    expect(state.seen["example-note"]).toBe(image);
    expect(state.skipped["example-episode-skipped"]?.article).toBe(skipped);
    expect(state.seen["example-episode-skipped"]).toBe(skipped);

    expect(isStoredPodcastEnclosureUrl("https://cdn.example.com/example-hash.m4a")).toBe(true);
    expect(isStoredPodcastEnclosureUrl("https://cdn.example.com/example-hash.aac")).toBe(true);
    expect(isStoredPodcastEnclosureUrl("https://cdn.example.com/example-hash.ogg")).toBe(true);
    expect(isStoredPodcastEnclosureUrl("https://cdn.example.com/example-hash.wav")).toBe(true);
    expect(isStoredPodcastEnclosureUrl("https://api.substack.com/feed/podcast/1001/example-hash")).toBe(
      true,
    );
    expect(isStoredPodcastEnclosureUrl("https://substackcdn.com/image/fetch/example-hash.jpg")).toBe(
      false,
    );
    expect(isStoredPodcastEnclosureUrl("https://api.substack.com/feed/other/example-hash")).toBe(false);
    expect(isStoredPodcastEnclosureUrl(undefined)).toBe(false);
    expect(isStoredPodcastEnclosureUrl("not a url")).toBe(false);
  });

  test("a poll persists the dropped podcast and does not notify it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pirate-podcast-state-"));
    directories.push(dir);
    const statePath = join(dir, "state.json");
    const pending = article(
      "example-episode",
      "https://api.substack.com/feed/podcast/1001/example-hash.mp3",
    );
    pending.title = "Example Leftover Episode";
    const image = article(
      "example-note",
      "https://substackcdn.com/image/fetch/example-hash.jpg",
    );
    const state = createInitialState();
    state.initialized = true;
    state.pending[pending.slug!] = pending;
    state.seen[pending.id] = pending;
    state.pending[image.slug!] = image;
    await writeFile(statePath, `${JSON.stringify(state)}\n`);

    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((message) => {
      logs.push(String(message));
    });
    const notifications: string[] = [];
    try {
      const service = new PirateRadioService({
        config: pollConfig(dir, statePath),
        notifier: {
          send: async (notification) => {
            notifications.push(notification.message);
          },
        },
      });
      await service.pollOnce();
    } finally {
      spy.mockRestore();
    }

    const persisted = JSON.parse(await readFile(statePath, "utf8")) as PirateRadioState;
    expect(persisted.pending).not.toHaveProperty("example-episode");
    expect(persisted.seen).not.toHaveProperty("example-episode");
    expect(persisted.pending["example-note"]?.heroImageOriginalUrl).toBe(
      "https://substackcdn.com/image/fetch/example-hash.jpg",
    );
    expect(notifications).toEqual([]);
    expect(logs).toContain(
      '[pirate-radio] dropped pending podcast state "Example Leftover Episode" (guid=example-episode)',
    );
  });
});

function pollConfig(libraryDir: string, statePath: string): PirateRadioConfig {
  return {
    port: 0,
    host: "127.0.0.1",
    publicBaseUrl: "http://127.0.0.1",
    libraryDir,
    statePath,
    pollIntervalMs: 60_000,
    maxNotificationsPerPoll: 1,
    feedUrl: "https://example.test/feed.xml",
    feeds: [],
    enableAlignment: false,
    oidcScopes: "openid",
    memberGroup: "pirate-radio-users",
    adminGroup: "pirate-radio-admins",
    sessionLifetimeHours: 24,
    imageProvider: "off",
    imageModel: "grok-imagine-image",
    imageRatePerHour: 20,
  };
}
