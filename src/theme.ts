/**
 * Shikwasa takes its accent as a constructor option and writes it to an
 * inline `--color-primary`, so it cannot read the stylesheet's custom property.
 */
export const ACCENT = "#c1440e";
export const ACCENT_DARK = "#ff6a35";

export const THEME_STORAGE_KEY = "pirate-radio-theme";

export const LIGHT_PALETTE = {
  paper: "#f3f1ea",
  paperRaised: "#fbfaf6",
  paperSunken: "#e8e4d9",
  ink: "#16150f",
  inkMuted: "#5c584c",
  inkFaint: "#6a665a",
  rule: "#16150f",
  ruleSoft: "#cfcabb",
  accent: ACCENT,
  onAccent: "#fff8f4",
  danger: "#9d1111",
  onDanger: "#fff5f5",
} as const;

export const DARK_PALETTE = {
  paper: "#12110d",
  paperRaised: "#1b1914",
  paperSunken: "#26231b",
  ink: "#f1ede2",
  inkMuted: "#aaa392",
  inkFaint: "#918b7c",
  rule: "#3a362b",
  ruleSoft: "#2e2b22",
  accent: ACCENT_DARK,
  onAccent: "#1a0c05",
  danger: "#e26060",
  onDanger: "#200606",
} as const;

export type ThemePalette = typeof LIGHT_PALETTE | typeof DARK_PALETTE;

export function paletteCss(palette: ThemePalette): string {
  return `
      --paper: ${palette.paper};
      --paper-raised: ${palette.paperRaised};
      --paper-sunken: ${palette.paperSunken};
      --ink: ${palette.ink};
      --ink-muted: ${palette.inkMuted};
      --ink-faint: ${palette.inkFaint};
      --rule: ${palette.rule};
      --rule-soft: ${palette.ruleSoft};
      --accent: ${palette.accent};
      --on-accent: ${palette.onAccent};
      --danger: ${palette.danger};
      --on-danger: ${palette.onDanger};`;
}

export function relativeLuminance(hex: string): number {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(value.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

export function contrastRatio(foreground: string, background: string): number {
  const lighter = Math.max(relativeLuminance(foreground), relativeLuminance(background));
  const darker = Math.min(relativeLuminance(foreground), relativeLuminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

export function themeBootScript(): string {
  return `(function(){try{var stored=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(stored==="light"||stored==="dark")document.documentElement.setAttribute("data-theme",stored);}catch(e){}})();`;
}

export function themeClientSource(): string {
  return `
    const themeStorageKey = ${JSON.stringify(THEME_STORAGE_KEY)};
    function storedTheme() {
      try {
        const value = localStorage.getItem(themeStorageKey);
        return value === "light" || value === "dark" ? value : "";
      } catch (error) {
        return "";
      }
    }
    function systemTheme() {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    function resolvedTheme() {
      return storedTheme() || systemTheme();
    }
    function applyTheme(theme) {
      if (theme === "light" || theme === "dark") document.documentElement.setAttribute("data-theme", theme);
      else document.documentElement.removeAttribute("data-theme");
      const toggle = document.getElementById("theme-toggle");
      if (toggle) toggle.textContent = resolvedTheme() === "dark" ? "Light mode" : "Dark mode";
    }
    function toggleTheme() {
      const next = resolvedTheme() === "dark" ? "light" : "dark";
      try { localStorage.setItem(themeStorageKey, next); } catch (error) {}
      applyTheme(next);
    }
    applyTheme(storedTheme());
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (!storedTheme()) applyTheme("");
    });
    document.getElementById("theme-toggle")?.addEventListener("click", () => {
      toggleTheme();
    });
  `;
}

export const FONT_PRELOAD_HTML = `
  <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin="use-credentials">
  <link rel="preload" href="/fonts/Newsreader.woff2" as="font" type="font/woff2" crossorigin="use-credentials">
`;

export const FONT_FACE_CSS = `
  @font-face { font-family: "Inter"; src: url("/fonts/InterVariable.woff2") format("woff2"); font-weight: 100 900; font-style: normal; font-display: swap; }
  @font-face { font-family: "Newsreader"; src: url("/fonts/Newsreader.woff2") format("woff2"); font-weight: 200 800; font-style: normal; font-display: swap; }
  @font-face { font-family: "Newsreader"; src: url("/fonts/Newsreader-Italic.woff2") format("woff2"); font-weight: 200 800; font-style: italic; font-display: swap; }
`;
