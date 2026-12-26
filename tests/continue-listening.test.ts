import { describe, expect, test } from "vitest";
import { continueListeningChoice, minutesLeftFromSavedProgress } from "../src/continueListening.js";

const items = [
  { slug: "done", title: "Done", durationSeconds: 100 },
  { slug: "older", title: "Older", durationSeconds: 200 },
  { slug: "newer", title: "Newer", durationSeconds: 210 },
  { slug: "fresh", title: "Fresh", durationSeconds: 90 },
];

describe("continue listening", () => {
  test("picks the most recently updated in-progress article and reports time left", () => {
    const choice = continueListeningChoice(items, {
      done: { positionSeconds: 100, durationSeconds: 100, updatedAt: "2026-12-26T12:00:00.000Z", completedAt: "2026-12-26T12:00:00.000Z" },
      older: { positionSeconds: 40, durationSeconds: 200, updatedAt: "2026-12-26T11:00:00.000Z" },
      newer: { positionSeconds: 42, durationSeconds: 210, updatedAt: "2026-12-26T13:00:00.000Z" },
    });
    expect(choice?.item.slug).toBe("newer");
    expect(choice?.minutesLeft).toBe(3);
    expect(choice?.positionSeconds).toBe(42);
  });

  test("reports the same minutes left from saved progress that the banner uses", () => {
    expect(minutesLeftFromSavedProgress({
      positionSeconds: 42,
      durationSeconds: 210,
      updatedAt: "2026-12-26T13:00:00.000Z",
    })).toBe(3);
  });

  test("returns nothing when every started article is complete", () => {
    expect(continueListeningChoice(items, {
      done: { positionSeconds: 100, durationSeconds: 100, updatedAt: "2026-12-26T12:00:00.000Z", completedAt: "2026-12-26T12:00:00.000Z" },
    })).toBeUndefined();
  });
});
