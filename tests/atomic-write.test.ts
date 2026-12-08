import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { writeJsonAtomic } from "../src/atomicWrite.js";
import { collectDirectJsonWriteIssues, directJsonWriteIssues } from "../src/checks/directJsonWrite.js";

const renameControl = vi.hoisted(() => ({ fail: false }));

vi.mock("node:fs/promises", async () => {
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      if (renameControl.fail) throw new Error("disk full");
      return actual.rename(...args);
    },
  };
});

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

describe("writeJsonAtomic", () => {
  test("overlapping replacements publish one complete payload", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-radio-atomic-"));
    const path = join(tempDir, "story.json");
    await Promise.all([
      writeJsonAtomic(path, { n: 1, pad: "a".repeat(200_000) }),
      writeJsonAtomic(path, { n: 2, pad: "b".repeat(200_000) }),
    ]);
    const parsed = JSON.parse(await readFile(path, "utf8")) as { n: number; pad: string };
    expect([1, 2]).toContain(parsed.n);
    expect(parsed.pad).toBe((parsed.n === 1 ? "a" : "b").repeat(200_000));
    expect((await readdir(tempDir)).filter((name) => name.includes("tmp"))).toEqual([]);
  });

  test("a failed rename leaves the previous JSON intact and removes the temporary file", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "pirate-radio-atomic-"));
    const path = join(tempDir, "story.json");
    await writeJsonAtomic(path, { ok: true });
    renameControl.fail = true;
    try {
      await expect(writeJsonAtomic(path, { ok: false })).rejects.toThrow("disk full");
    } finally {
      renameControl.fail = false;
    }
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ ok: true });
    expect((await readdir(tempDir)).filter((name) => name.includes("tmp"))).toEqual([]);
  });
});

describe("direct JSON writes", () => {
  test("src no longer writes JSON with writeFile", () => {
    expect(collectDirectJsonWriteIssues()).toEqual([]);
  });

  test("the alignment write introduced in b3bcf3a is rejected", () => {
    const historical = [
      "const alignmentPath = join(alignmentDir, `${input.slug}.json`);",
      "await mkdir(alignmentDir, { recursive: true });",
      "await writeFile(alignmentPath, `${JSON.stringify(result, null, 2)}\\n`, \"utf8\");",
    ].join("\n");
    const issues = directJsonWriteIssues("src/alignment.ts", historical);
    expect(issues.map((issue) => issue.message).join("\n")).toContain("writeJsonAtomic from src/atomicWrite.ts");
    expect(issues[0]?.line).toBe(3);
  });

  test("the pid-only story rewrite in d14c0a2 is rejected", () => {
    const historical = [
      "const temporary = `${path}.${process.pid}.tmp`;",
      "await writeFile(temporary, `${JSON.stringify(story, null, 2)}\\n`);",
      "await rename(temporary, path);",
    ].join("\n");
    const messages = directJsonWriteIssues("src/thumbnailBackfill.ts", historical).map((issue) => issue.message);
    expect(messages.some((message) => message.includes("writeJsonAtomic"))).toBe(true);
    expect(messages.some((message) => message.includes("pid-only"))).toBe(true);
  });
});
