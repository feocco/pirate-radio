import type { IncomingHttpHeaders } from "node:http";
import { articleUrlInText } from "./addArticle.js";
import { validateArticleUrl, type QueueBacklogUrlConversionResult } from "./backlog.js";
import { ACCENT } from "./theme.js";

export interface ShareFields {
  title: string;
  text: string;
  url: string;
}

export type ShareIntake =
  | { kind: "queue"; url: string }
  | { kind: "confirm"; url: string }
  | { kind: "reject"; error: string; fields: ShareFields };

export function shareNavigationCanWrite(headers: IncomingHttpHeaders): boolean {
  const site = headerText(headers["sec-fetch-site"]);
  if (site !== "none" && site !== "same-origin") return false;
  return headerText(headers["sec-fetch-mode"]) === "navigate" && headerText(headers["sec-fetch-dest"]) === "document";
}

export async function shareIntake(fields: ShareFields, headers: IncomingHttpHeaders): Promise<ShareIntake> {
  const extracted = articleUrlInText(fields.url) || articleUrlInText(fields.text) || articleUrlInText(fields.title);
  if (!extracted) return { kind: "reject", error: "Enter a valid URL.", fields };
  const validation = await validateArticleUrl(extracted);
  if (!validation.ok) return { kind: "reject", error: validation.error, fields };
  if (!shareNavigationCanWrite(headers)) return { kind: "confirm", url: validation.url };
  return { kind: "queue", url: validation.url };
}

export function shareResultMessage(result: QueueBacklogUrlConversionResult): { message: string; articleHref?: string } {
  if (!result.ok) return { message: result.error };
  if (result.status === "converted") {
    return { message: "Already in the library.", articleHref: `/article/${encodeURIComponent(result.slug)}` };
  }
  if (result.status === "processing") return { message: "Already processing." };
  return { message: "Queued." };
}

export function renderShareTargetPage(page: SharePage): string {
  const heading = page.kind === "reject" ? "Link not added" : "Add an article";
  const body = page.kind === "reject"
    ? `${statusParagraph(page.error)}
    <h2>Received</h2>
    <p>Title</p>
    <p id="share-title">${escapeHtml(page.fields.title)}</p>
    <p>Text</p>
    <p id="share-text">${escapeHtml(page.fields.text)}</p>
    <p>URL</p>
    <p id="share-received-url">${escapeHtml(page.fields.url)}</p>
    <p><a href="/">Library</a></p>`
    : page.kind === "confirm"
      ? `<p id="share-url">${escapeHtml(page.url)}</p>
    <button id="share-add" type="button">Add to queue</button>
    <p id="share-status" role="status"></p>
    <p><a href="/">Library</a></p>
    <script>
      document.getElementById("share-add").addEventListener("click", () => {
        const url = document.getElementById("share-url").textContent;
        const status = document.getElementById("share-status");
        const button = document.getElementById("share-add");
        button.disabled = true;
        fetch("/queue/convert-url", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url }),
        }).then((response) => response.json().then((payload) => ({ response, payload })))
          .then(({ response, payload }) => {
            if (!response.ok || !payload.ok) throw new Error(payload.error || "Could not queue that link.");
            status.textContent = payload.status === "converted"
              ? "Already in the library."
              : payload.status === "processing"
                ? "Already processing."
                : "Queued.";
          })
          .catch((error) => {
            status.textContent = error.message;
            button.disabled = false;
          });
      });
    </script>`
      : `${statusParagraph(page.message)}
    <p id="share-url">${escapeHtml(page.url)}</p>
    ${page.articleHref ? `<p><a href="${escapeHtml(page.articleHref)}">Open article</a></p>` : ""}
    <p><a href="/">Library</a></p>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${heading} - Pirate Radio</title>
  <style>
    body { margin: 0; background: #f3f1ea; color: #16150f; font-family: "Helvetica Neue", Arial, Helvetica, sans-serif; }
    main { max-width: 36rem; margin: 0 auto; padding: 24px; }
    a, button { font: inherit; color: ${ACCENT}; }
    button { min-height: 44px; padding: 8px 16px; background: ${ACCENT}; color: #fff8f4; border: 1px solid ${ACCENT}; }
    p { overflow-wrap: anywhere; }
  </style>
</head>
<body>
  <main>
    <h1>${heading}</h1>
    ${body}
  </main>
</body>
</html>`;
}

type SharePage =
  | { kind: "reject"; error: string; fields: ShareFields }
  | { kind: "confirm"; url: string }
  | { kind: "result"; url: string; message: string; articleHref?: string };

export type { SharePage };

function statusParagraph(message: string): string {
  return `<p id="share-status" role="status">${escapeHtml(message)}</p>`;
}

function headerText(value: string | string[] | undefined): string {
  const first = Array.isArray(value) ? value[0] : value;
  return (first ?? "").toLowerCase();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
