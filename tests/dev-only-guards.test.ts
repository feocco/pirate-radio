import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";
import { appendKeptCustomText, devStackRefusal } from "../scripts/dev/harvest.mjs";
import { ACCENT, ACCENT_DARK } from "../src/theme.js";
import { DEFAULT_QA_DATABASE_URL } from "./qa/stack.js";

const root = join(import.meta.dirname, "..");

function runNode(script: string, env: Record<string, string>) {
  return spawnSync(process.execPath, [join(root, script)], {
    cwd: root,
    env: { PATH: process.env.PATH, ...env },
    encoding: "utf8",
    timeout: 15_000,
  });
}

function filesUnder(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "output") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) filesUnder(path, found);
    else found.push(path);
  }
  return found;
}

describe("dev-only tools refuse a production or unmarked process", () => {
  test("seed exits before it touches a database", () => {
    const unmarked = runNode("scripts/dev/seed.mjs", {});
    expect(unmarked.status).toBe(1);
    expect(unmarked.stderr).toContain("refusing to run");
    expect(unmarked.stderr).not.toContain("demo user");

    const production = runNode("scripts/dev/seed.mjs", {
      PIRATE_RADIO_DEV_STACK: "1",
      NODE_ENV: "production",
    });
    expect(production.status).toBe(1);
    expect(production.stderr).toContain("refusing to run");
  });

  test("harvest exits before it reads a feed or calls xAI", () => {
    const unmarked = runNode("scripts/dev/harvest.mjs", {});
    expect(unmarked.status).toBe(1);
    expect(unmarked.stderr).toContain("refusing to run");
    expect(unmarked.stderr).not.toContain("XAI_API_KEY");

    const production = runNode("scripts/dev/harvest.mjs", {
      PIRATE_RADIO_DEV_STACK: "1",
      NODE_ENV: "production",
    });
    expect(production.status).toBe(1);
    expect(production.stderr).toContain("NODE_ENV!=production");
    expect(devStackRefusal({})).toMatch(/PIRATE_RADIO_DEV_STACK=1/);
    expect(devStackRefusal({ PIRATE_RADIO_DEV_STACK: "1", NODE_ENV: "production" })).toMatch(/NODE_ENV!=production/);
    expect(devStackRefusal({ PIRATE_RADIO_DEV_STACK: "1", NODE_ENV: "development" })).toBeUndefined();
  });

  test("the local issuer exits outside the dev stack and refuses a non-loopback bind", () => {
    const unmarked = runNode("scripts/dev/local-oidc.mjs", {});
    expect(unmarked.status).toBe(1);
    expect(unmarked.stderr).toContain("refusing to start");

    const production = runNode("scripts/dev/local-oidc.mjs", {
      PIRATE_RADIO_DEV_STACK: "1",
      NODE_ENV: "production",
    });
    expect(production.status).toBe(1);
    expect(production.stderr).toContain("refusing to start");

    const exposed = runNode("scripts/dev/local-oidc.mjs", {
      PIRATE_RADIO_DEV_STACK: "1",
      NODE_ENV: "development",
      LOCAL_OIDC_HOST: "10.1.1.1",
    });
    expect(exposed.status).toBe(1);
    expect(exposed.stderr).toContain("refusing to bind non-loopback host");
    expect(exposed.stderr).not.toContain("dev issuer");
  });
});

describe("constraints formerly stated only in comments", () => {
  test("a missing articles.json is ignored and any other read or parse error surfaces", async () => {
    const kept = [{ slug: "fresh", sourceType: "substack" }];
    const missing = Object.assign(new Error("missing"), { code: "ENOENT" });
    await expect(appendKeptCustomText(kept, async () => {
      throw missing;
    })).resolves.toBe(kept);
    expect(kept).toEqual([{ slug: "fresh", sourceType: "substack" }]);

    const existing = [
      { slug: "note", sourceType: "custom-text", title: "Note" },
      { slug: "fresh", sourceType: "custom-text", title: "duplicate" },
      { slug: "feed", sourceType: "substack", title: "Feed" },
    ];
    await appendKeptCustomText(kept, async () => JSON.stringify(existing));
    expect(kept.map((entry) => entry.slug)).toEqual(["fresh", "note"]);

    await expect(appendKeptCustomText([], async () => "{")).rejects.toBeInstanceOf(SyntaxError);
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    await expect(appendKeptCustomText([], async () => {
      throw denied;
    })).rejects.toThrow("denied");
  });

  test("NODE_TLS_REJECT_UNAUTHORIZED is assigned only by the dev env and the QA harness", () => {
    const assignment = /NODE_TLS_REJECT_UNAUTHORIZED\s*[:=]/;
    const allowed = new Set(["scripts/dev/env.sh", "tests/qa/stack.ts"]);
    const hits: string[] = [];
    for (const dir of ["src", "scripts", "tests", ".github"]) {
      const path = join(root, dir);
      if (!existsSync(path)) continue;
      for (const file of filesUnder(path)) {
        const text = readFileSync(file, "utf8");
        if (!assignment.test(text)) continue;
        hits.push(relative(root, file));
      }
    }
    const dockerfile = join(root, "Dockerfile");
    if (existsSync(dockerfile)) expect(readFileSync(dockerfile, "utf8")).not.toMatch(assignment);
    for (const hit of hits) expect(allowed.has(hit), hit).toBe(true);
    expect(hits).toContain("scripts/dev/env.sh");
    expect(hits).toContain("tests/qa/stack.ts");
  });

  test("install.sh installs Postgres only when pg_ctlcluster is missing", () => {
    const source = readFileSync(join(root, "scripts/dev/install.sh"), "utf8");
    const guard = source.indexOf("if ! command -v pg_ctlcluster");
    const apt = source.indexOf("apt-get install");
    const rebuild = source.indexOf("npm run build");
    expect(guard).toBeGreaterThanOrEqual(0);
    expect(apt).toBeGreaterThan(guard);
    expect(rebuild).toBeGreaterThan(apt);
    expect(source).toContain("npm ci");
  });

  test("QA defaults to pirate_radio_qa and not the seeded dev database", () => {
    expect(new URL(DEFAULT_QA_DATABASE_URL).pathname).toBe("/pirate_radio_qa");
  });

  test("accent hex literals live only in theme.ts", () => {
    const literals = [ACCENT, ACCENT_DARK];
    const hits: string[] = [];
    for (const path of filesUnder(join(root, "src"))) {
      if (!path.endsWith(".ts")) continue;
      const text = readFileSync(path, "utf8");
      if (literals.some((literal) => text.includes(literal))) hits.push(relative(root, path));
    }
    expect(hits).toEqual(["src/theme.ts"]);
  });
});
