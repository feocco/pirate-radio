import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PirateRadioConfig } from "../src/config.js";
import { createPirateRadioRequestHandler } from "../src/server.js";
import { FakeAuthenticator, MemoryStore, adminUser, memberUser } from "./support/fakes.js";

describe.skipIf(!existsSync(chromium.executablePath()))("account menu in Chromium", () => {
  let browser: Browser;
  let libraryDir: string;

  beforeAll(async () => {
    libraryDir = await mkdtemp(join(tmpdir(), "pirate-radio-account-"));
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    await rm(libraryDir, { recursive: true, force: true });
  });

  async function openAs(principal: FakeAuthenticator["principal"]) {
    const config = {
      host: "127.0.0.1",
      publicBaseUrl: "http://127.0.0.1",
      libraryDir,
      enableAlignment: false,
    } as PirateRadioConfig;
    const handler = createPirateRadioRequestHandler({
      config,
      store: new MemoryStore(),
      authenticator: new FakeAuthenticator(principal),
    });
    const server = createServer((request, response) => void handler(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const page = await browser.newPage({ viewport: { width: 412, height: 800 } });
    await page.goto(`${baseUrl}/`);
    return { page, server };
  }

  test("shows Admin in the account menu for an admin and restores focus on Escape", async () => {
    const { page, server } = await openAs({ user: adminUser, isAdmin: true });
    try {
      expect(await page.locator("nav.topbar").count()).toBe(0);
      expect(await page.getByRole("link", { name: "Admin" }).count()).toBe(0);
      const trigger = page.getByRole("button", { name: /Account menu for admin/ });
      expect(await trigger.getAttribute("aria-haspopup")).toBe("menu");
      expect(await trigger.getAttribute("aria-expanded")).toBe("false");
      await trigger.click();
      expect(await trigger.getAttribute("aria-expanded")).toBe("true");
      expect(await page.getByRole("menuitem", { name: "Admin" }).isVisible()).toBe(true);
      await page.keyboard.press("Escape");
      expect(await trigger.getAttribute("aria-expanded")).toBe("false");
      expect(await trigger.evaluate((node) => node === document.activeElement)).toBe(true);
    } finally {
      await page.close();
      await new Promise((resolve) => server.close(resolve));
    }
  }, 15_000);

  test("hides Admin from a non-admin account menu", async () => {
    const { page, server } = await openAs({ user: memberUser, isAdmin: false });
    try {
      await page.getByRole("button", { name: /Account menu for member/ }).click();
      expect(await page.getByRole("menuitem", { name: "Admin" }).count()).toBe(0);
      expect(await page.getByRole("menuitem", { name: "Log out" }).isVisible()).toBe(true);
    } finally {
      await page.close();
      await new Promise((resolve) => server.close(resolve));
    }
  }, 15_000);
});
