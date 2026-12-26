import { describe, expect, test } from "vitest";
import { contrastRatio, DARK_PALETTE, LIGHT_PALETTE } from "../src/theme.js";

const AA = 4.5;

function pairs(palette: typeof LIGHT_PALETTE | typeof DARK_PALETTE) {
  return [
    ["ink on paper", palette.ink, palette.paper],
    ["ink on raised", palette.ink, palette.paperRaised],
    ["ink on sunken", palette.ink, palette.paperSunken],
    ["muted on paper", palette.inkMuted, palette.paper],
    ["muted on raised", palette.inkMuted, palette.paperRaised],
    ["faint on paper", palette.inkFaint, palette.paper],
    ["faint on raised", palette.inkFaint, palette.paperRaised],
    ["accent on paper", palette.accent, palette.paper],
    ["on-accent on accent", palette.onAccent, palette.accent],
    ["danger on paper", palette.danger, palette.paper],
  ] as const;
}

describe("theme contrast", () => {
  test("light and dark text pairs meet WCAG AA", () => {
    for (const palette of [LIGHT_PALETTE, DARK_PALETTE]) {
      for (const [name, foreground, background] of pairs(palette)) {
        expect(contrastRatio(foreground, background), name).toBeGreaterThanOrEqual(AA);
      }
    }
  });
});
