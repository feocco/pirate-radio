import { parseWebUrl, validateArticleUrl } from "./backlog.js";
import { publicFailureReason } from "./notifications.js";
import type { Story } from "./types.js";

export function articleUrlInText(value: string): string {
  const text = String(value || "");
  const explicit = text.match(/https?:\/\/[^\s<>"']+/i);
  if (explicit) return acceptedWebUrl(explicit[0]);
  for (const raw of text.split(/\s+/)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
    const accepted = acceptedWebUrl(raw);
    if (accepted) return accepted;
  }
  return "";

  function acceptedWebUrl(raw: string): string {
    const trimmed = raw.replace(/^[("'<]+/, "").replace(/[),.;]+$/, "");
    if (!/^https?:\/\//i.test(trimmed) && !trimmed.includes("/")) return "";
    const url = parseWebUrl(trimmed);
    if (!url || !url.hostname.includes(".")) return "";
    return url.toString();
  }
}

export interface ArticlePreview {
  ok: true;
  title: string;
  author: string;
  site: string;
  tagline: string;
  url: string;
  slug: string;
  confirmed: boolean;
}

export type ArticlePreviewResult =
  | { status: 200; body: ArticlePreview }
  | { status: 400; body: { ok: false; error: string } };

export function articlePreviewFromStory(
  story: Pick<Story, "title" | "author" | "tagline">,
  source: { url: string; slug: string; sourceName: string },
): ArticlePreview {
  return {
    ok: true,
    title: story.title,
    author: story.author ?? "",
    site: source.sourceName,
    tagline: story.tagline ?? "",
    url: source.url,
    slug: source.slug,
    confirmed: true,
  };
}

export function articlePreviewWithoutFetch(source: {
  url: string;
  slug: string;
  sourceName: string;
}): ArticlePreview {
  return {
    ok: true,
    title: "",
    author: "",
    site: source.sourceName,
    tagline: "",
    url: source.url,
    slug: source.slug,
    confirmed: false,
  };
}

export async function buildArticlePreview(
  value: string,
  extract: (url: string) => Promise<Pick<Story, "title" | "author" | "tagline">>,
): Promise<ArticlePreviewResult> {
  const validation = await validateArticleUrl(value);
  if (!validation.ok) return { status: 400, body: { ok: false, error: validation.error } };
  if (validation.sourceType !== "substack") {
    return { status: 200, body: articlePreviewWithoutFetch(validation) };
  }
  try {
    const story = await extract(validation.url);
    return { status: 200, body: articlePreviewFromStory(story, validation) };
  } catch (error) {
    return { status: 400, body: { ok: false, error: publicFailureReason(error) } };
  }
}

export interface AddArticleParts {
  css: string;
  activity: string;
  tail: string;
}

export function addArticleParts(): AddArticleParts {
  return {
    css: addArticleCss,
    activity: `<section id="add-activity" class="add-activity wrap" hidden aria-live="polite"><div class="kicker">Added</div><div id="add-activity-list" class="add-activity-list"></div></section>`,
    tail: `${renderSheet()}${renderAddArticleScript()}`,
  };
}

const addArticleCss = `
  .add-dialog { width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: transparent; overflow: hidden; }
  .add-dialog::backdrop { background: rgba(22, 21, 15, 0.5); }
  .add-dialog[open] { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
  .add-preview[hidden], .add-recent[hidden], .add-activity[hidden] { display: none; }
  .add-panel { display: grid; gap: var(--space-2); width: min(560px, 100%); max-height: min(88vh, 760px); overflow: auto; padding: var(--space-4); padding-bottom: max(var(--space-4), env(safe-area-inset-bottom)); background: var(--paper-raised); border: 1px solid var(--rule); border-bottom: 0; box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.16); }
  .add-panel .search { width: 100%; min-width: 0; font-size: var(--text-md); }
  .add-panel-head { display: grid; gap: var(--space-1); }
  .add-preview { display: grid; gap: var(--space-1); padding: var(--space-3); border: 1px solid var(--rule-soft); background: var(--paper); }
  .add-preview h2 { font-size: var(--text-xl); }
  .add-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .add-actions .status { flex: 1 1 160px; }
  .add-recent, .add-activity-list { display: grid; }
  .add-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-2) 0; border-top: 1px solid var(--rule-soft); }
  .add-row-title { font-weight: 800; }
  .add-activity { margin-top: var(--space-3); }
  .add-fab { position: fixed; z-index: 45; right: var(--space-3); bottom: calc(var(--dock-space, 16px) + 12px); min-width: 56px; min-height: 56px; background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .add-fab:hover:not(:disabled) { background: var(--ink); border-color: var(--ink); color: var(--paper); }
  .add-fab[hidden], .add-dialog[hidden], .add-fab-spacer[hidden] { display: none; }
  .add-fab-spacer { height: 80px; }
  @media (max-width: 760px) {
    .add-panel { width: 100%; max-height: 92vh; box-shadow: none; }
  }
`;

function renderSheet(): string {
  return `<button id="add-open" class="button add-fab" type="button" aria-haspopup="dialog" aria-controls="add-dialog" aria-keyshortcuts="Control+K">Add</button>
    <dialog id="add-dialog" class="add-dialog add-sheet" aria-labelledby="add-title">
      <form id="add-form" class="add-panel" novalidate>
        <div class="add-panel-head">
          <h2 id="add-title">Add an article</h2>
          <p class="meta">Paste a link, or use the clipboard button.</p>
        </div>
        <input id="add-url" class="search" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" placeholder="Paste an article link" aria-label="Article link">
        <button id="add-clipboard" class="button secondary" type="button">Paste link from clipboard?</button>
        <div id="add-preview" class="add-preview" hidden>
          <p class="meta" id="add-preview-site"></p>
          <h2 id="add-preview-title"></h2>
          <p class="meta" id="add-preview-meta"></p>
          <p class="tagline" id="add-preview-tagline"></p>
        </div>
        <div class="add-actions">
          <button id="add-submit" class="button" type="submit" disabled>Add to queue</button>
          <button id="add-close" class="button secondary" type="button">Close</button>
          <div id="add-status" class="status" role="status"></div>
        </div>
        <div id="add-recent" class="add-recent" hidden></div>
      </form>
    </dialog>
    <div id="add-fab-spacer" class="add-fab-spacer"></div>`;
}

function renderAddArticleScript(): string {
  return `<script>
(() => {
  const dialog = document.getElementById("add-dialog");
  const form = document.getElementById("add-form");
  const input = document.getElementById("add-url");
  const clipboardButton = document.getElementById("add-clipboard");
  const preview = document.getElementById("add-preview");
  const submit = document.getElementById("add-submit");
  const status = document.getElementById("add-status");
  const addPreviewTimeoutMs = 4000;
  let addPreviewToken = 0;
  let addPreviewTimer;
  let addPreviewController;
  let addPollTimer;
  let addPreviewFor = "";
  let addPreviewTitle = "";
  let watchedUrl = "";

  ${parseWebUrl.toString()}
  const addUrlIn = ${articleUrlInText.toString()};

  function addSiteLabel(value) {
    try {
      const host = new URL(value).hostname.toLowerCase().replace(/^www\\./, "");
      if (host === "x.com" || host === "mobile.x.com" || host === "twitter.com" || host === "mobile.twitter.com") return "X";
      return host || "Article";
    } catch {
      return "Article";
    }
  }

  function addClearPreview() {
    addPreviewToken += 1;
    addPreviewController?.abort();
    clearTimeout(addPreviewTimer);
    addPreviewFor = "";
    addPreviewTitle = "";
    submit.disabled = true;
    preview.hidden = true;
    status.className = "status";
    status.textContent = "";
  }

  function addShowPreview(payload) {
    preview.hidden = false;
    const site = document.getElementById("add-preview-site");
    const title = document.getElementById("add-preview-title");
    const meta = document.getElementById("add-preview-meta");
    const tagline = document.getElementById("add-preview-tagline");
    site.textContent = payload.site || "";
    if (payload.confirmed && payload.title) {
      title.textContent = payload.title;
      meta.textContent = payload.author ? "By " + payload.author : "";
      tagline.textContent = payload.tagline || "";
      addPreviewTitle = payload.title;
    } else {
      title.textContent = payload.site || "Article";
      meta.textContent = "";
      tagline.textContent = "The title is read when you add this link.";
      addPreviewTitle = payload.site || "Article";
    }
    meta.hidden = meta.textContent === "";
    tagline.hidden = tagline.textContent === "";
  }

  function addRenderRecent(item) {
    const lists = [document.getElementById("add-recent"), document.getElementById("add-activity-list")];
    for (const list of lists) {
      if (!list) continue;
      list.textContent = "";
      const row = document.createElement("div");
      row.className = "add-row";
      const title = document.createElement("span");
      title.className = "add-row-title";
      title.textContent = item.title;
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent = item.meta;
      row.append(title, meta);
      if (item.href) {
        const link = document.createElement("a");
        link.className = "readlink secondary";
        link.href = item.href;
        link.textContent = "In the library";
        row.append(link);
      }
      list.append(row);
      list.hidden = false;
    }
    const activity = document.getElementById("add-activity");
    if (activity) activity.hidden = false;
  }

  async function addLoadPreview(url) {
    const token = ++addPreviewToken;
    addPreviewController?.abort();
    const controller = new AbortController();
    addPreviewController = controller;
    const timeout = setTimeout(() => controller.abort(), addPreviewTimeoutMs);
    addPreviewFor = url;
    submit.disabled = false;
    preview.hidden = true;
    let payload = null;
    try {
      const response = await fetch("/queue/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
        signal: controller.signal,
      });
      const body = await response.json().catch(() => null);
      if (token !== addPreviewToken) return;
      if (response.ok && body && body.ok) payload = body;
    } catch {
      if (token !== addPreviewToken) return;
    } finally {
      clearTimeout(timeout);
    }
    if (token !== addPreviewToken) return;
    addShowPreview(payload || { site: addSiteLabel(url), confirmed: false });
    status.className = "status";
    status.textContent = "";
  }

  async function addReadClipboard() {
    status.className = "status";
    status.textContent = "";
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) throw new Error("blocked");
      const found = addUrlIn(await navigator.clipboard.readText());
      if (!found) {
        status.textContent = "Clipboard has no link. Paste one into the field.";
        input.focus();
        return;
      }
      input.value = found;
      submit.disabled = false;
      void addLoadPreview(found);
    } catch {
      status.className = "status";
      status.textContent = "Clipboard is blocked. Paste the link into the field.";
      input.focus();
    }
  }

  async function addRefresh() {
    if (!watchedUrl) return;
    const response = await fetch("/submissions.json", { cache: "no-store" });
    if (!response.ok) return;
    const payload = await response.json();
    const list = Array.isArray(payload.items) ? payload.items : [];
    const match = list.find((item) => item.type === "url" && item.sourceUrl === watchedUrl);
    if (!match) return;
    const href = match.status === "succeeded" && match.slug ? "/article/" + encodeURIComponent(match.slug) : "";
    addRenderRecent({
      title: addPreviewTitle || match.title || match.sourceUrl || "Article",
      meta: match.statusText || match.status || "Queued",
      href,
    });
    if (match.status === "succeeded") status.textContent = "In the library.";
    if (match.status === "failed") {
      status.className = "status error";
      status.textContent = match.statusText || "Failed.";
    }
    if (match.status === "succeeded" && typeof loadLibrary === "function") loadLibrary().catch(() => {});
    if (match.status === "succeeded" || match.status === "failed") {
      clearInterval(addPollTimer);
      addPollTimer = undefined;
    }
  }

  function addStartPoll() {
    clearInterval(addPollTimer);
    addPollTimer = setInterval(() => { addRefresh().catch(() => {}); }, 1000);
  }

  async function addEnqueue(event) {
    event.preventDefault();
    const queuedUrl = addUrlIn(input.value);
    if (!queuedUrl) return;
    addPreviewToken += 1;
    addPreviewController?.abort();
    submit.disabled = true;
    submit.textContent = "Adding";
    status.className = "status";
    status.textContent = "";
    try {
      const response = await fetch("/queue/convert-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: queuedUrl }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error || "Could not queue that link.");
      watchedUrl = queuedUrl;
      let message = "Queued.";
      if (payload.status === "processing") message = "Already processing.";
      if (payload.status === "converted") message = "Already in the library.";
      status.textContent = message;
      addRenderRecent({
        title: addPreviewTitle || payload.slug || "Article",
        meta: message.slice(0, -1),
        href: payload.status === "converted" && payload.slug ? "/article/" + encodeURIComponent(payload.slug) : "",
      });
      if (payload.status === "queued" || payload.status === "processing") addStartPoll();
      if (payload.status === "converted" && typeof loadLibrary === "function") loadLibrary().catch(() => {});
      input.value = "";
      addPreviewFor = "";
      submit.disabled = true;
    } catch (error) {
      status.className = "status error";
      status.textContent = error.message;
      submit.disabled = !addUrlIn(input.value);
    } finally {
      submit.textContent = "Add to queue";
    }
  }

  function addOpen() {
    if (dialog && !dialog.open) dialog.showModal();
    input.focus();
  }

  clipboardButton.addEventListener("click", () => { addReadClipboard(); });
  input.addEventListener("paste", (event) => {
    const text = event.clipboardData ? event.clipboardData.getData("text") : "";
    const found = addUrlIn(text);
    if (!found) return;
    event.preventDefault();
    input.value = found;
    submit.disabled = false;
    void addLoadPreview(found);
  });
  input.addEventListener("input", () => {
    clearTimeout(addPreviewTimer);
    const found = addUrlIn(input.value);
    if (!found) {
      addClearPreview();
      return;
    }
    submit.disabled = false;
    if (found === addPreviewFor) return;
    addPreviewTimer = setTimeout(() => {
      if (addUrlIn(input.value) !== found) return;
      void addLoadPreview(found);
    }, 320);
  });
  form.addEventListener("submit", addEnqueue);
  document.getElementById("add-open")?.addEventListener("click", addOpen);
  document.getElementById("add-close")?.addEventListener("click", () => { if (dialog) dialog.close(); });
  if (dialog) {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
  document.addEventListener("keydown", (event) => {
    if (!dialog) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else addOpen();
    }
  });
})();
</script>`;
}
