import { describe, expect, test } from "vitest";
import { configFromEnv } from "../src/config.js";

describe("alignment config", () => {
  test("enables alignment unless the flag is explicitly false", () => {
    expect(configFromEnv({}).enableAlignment).toBe(true);
    expect(configFromEnv({ PIRATE_RADIO_ENABLE_ALIGNMENT: "true" }).enableAlignment).toBe(true);
    expect(configFromEnv({ PIRATE_RADIO_ENABLE_ALIGNMENT: "false" }).enableAlignment).toBe(false);
  });
});
