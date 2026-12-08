import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const THEME_COLOR = "#16150f";
const BACKGROUND_COLOR = "#f3f1ea";

export function webAppManifest(): {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: "standalone";
  background_color: string;
  theme_color: string;
  icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
  share_target: {
    action: string;
    method: "GET";
    params: { title: string; text: string; url: string };
  };
} {
  return {
    id: "/",
    name: "Pirate Radio",
    short_name: "Pirate Radio",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: BACKGROUND_COLOR,
    theme_color: THEME_COLOR,
    icons: [
      { src: "/pwa/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
    share_target: {
      action: "/share-target",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    },
  };
}

export function webAppManifestBody(): string {
  return `${JSON.stringify(webAppManifest())}\n`;
}

export function renderWebAppHead(): string {
  return `<link rel="manifest" href="/manifest.webmanifest">
  <meta name="theme-color" content="${THEME_COLOR}">`;
}

export function pwaIconPath(fileName: "icon-192.png" | "icon-512.png"): string {
  return fileURLToPath(new URL(`./pwa/${fileName}`, import.meta.url));
}

export async function readPwaIcon(fileName: "icon-192.png" | "icon-512.png"): Promise<Buffer> {
  return readFile(pwaIconPath(fileName));
}
