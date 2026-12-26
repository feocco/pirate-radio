import { describe, expect, test } from "vitest";
import {
  FOLLOW_DEAD_ZONE_RATIO,
  FOLLOW_TARGET_RATIO,
  followDeadZone,
  followScrollTarget,
} from "../src/readAlongScroll.js";

describe("read-along scroll dead zone", () => {
  test("uses the middle 40 percent of the viewport as the dead zone", () => {
    expect(FOLLOW_DEAD_ZONE_RATIO).toBe(0.4);
    expect(followDeadZone(1000)).toEqual({ top: 300, bottom: 700 });
    expect(followDeadZone(800)).toEqual({ top: 240, bottom: 560 });
  });

  test("does not scroll while the active point stays inside the dead zone", () => {
    expect(followScrollTarget({
      elementCenter: 500,
      viewportHeight: 1000,
      scrollY: 120,
      maxScrollY: 4000,
    })).toBeNull();
    expect(followScrollTarget({
      elementCenter: 300,
      viewportHeight: 1000,
      scrollY: 120,
      maxScrollY: 4000,
    })).toBeNull();
    expect(followScrollTarget({
      elementCenter: 700,
      viewportHeight: 1000,
      scrollY: 120,
      maxScrollY: 4000,
    })).toBeNull();
  });

  test("eases back so the active point sits 40 to 45 percent from the top", () => {
    expect(FOLLOW_TARGET_RATIO).toBeGreaterThanOrEqual(0.4);
    expect(FOLLOW_TARGET_RATIO).toBeLessThanOrEqual(0.45);
    expect(followScrollTarget({
      elementCenter: 860,
      viewportHeight: 1000,
      scrollY: 200,
      maxScrollY: 4000,
    })).toBe(200 + 860 - 1000 * FOLLOW_TARGET_RATIO);
    expect(followScrollTarget({
      elementCenter: 80,
      viewportHeight: 1000,
      scrollY: 800,
      maxScrollY: 4000,
    })).toBe(800 + 80 - 1000 * FOLLOW_TARGET_RATIO);
  });

  test("clamps the target scroll to the document", () => {
    expect(followScrollTarget({
      elementCenter: 80,
      viewportHeight: 1000,
      scrollY: 10,
      maxScrollY: 4000,
    })).toBe(0);
    expect(followScrollTarget({
      elementCenter: 980,
      viewportHeight: 1000,
      scrollY: 3900,
      maxScrollY: 4000,
    })).toBe(4000);
  });
});
