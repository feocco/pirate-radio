import { validateArticleUrl } from "./backlog.js";
import { publicFailureReason } from "./notifications.js";
import type { Story } from "./types.js";

export type AddArticleVariant = "a" | "b" | "c";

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

export function addArticlePreviewEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PIRATE_RADIO_DEV_STACK === "1" && env.NODE_ENV !== "production";
}

export function addArticleVariantFromQuery(
  value: string | null,
  env: NodeJS.ProcessEnv = process.env,
): AddArticleVariant | undefined {
  if (!addArticlePreviewEnabled(env)) return undefined;
  if (value === "a" || value === "b" || value === "c") return value;
  return undefined;
}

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
  switcher: string;
  beforeToolbar: string;
  wrapFilters: boolean;
  toolbarEnd: string;
  activity: string;
  tail: string;
}

export function addArticleParts(variant: AddArticleVariant): AddArticleParts {
  return {
    css: addArticleCss,
    switcher: renderSwitcher(variant),
    beforeToolbar: variant === "b" ? renderBar() : "",
    wrapFilters: variant === "a",
    toolbarEnd: variant === "a" ? renderPaletteButton() : "",
    activity: renderActivity(),
    tail: `${variant === "c" ? renderSheet() : ""}${variant === "a" ? renderPaletteDialog() : ""}${renderAddArticleScript(variant)}`,
  };
}

const addArticleCss = `
  .add-switch { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); padding-top: var(--space-3); color: var(--ink-muted); font-size: var(--text-sm); font-weight: 700; }
  .add-switch a { color: inherit; text-decoration: none; }
  .add-switch a[aria-current="page"] { color: var(--ink); border-bottom: 2px solid var(--accent); }
  .add-filters { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
  .add-kbd { margin-left: 8px; padding: 1px 5px; border: 1px solid currentColor; font-family: var(--sans); font-size: 11px; font-weight: 700; }
  .add-bar-block { margin-top: var(--space-4); }
  .add-bar { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-2); align-items: center; margin-top: var(--space-2); }
  .add-bar .search { width: 100%; min-width: 0; font-size: var(--text-md); }
  .add-expand { grid-column: 1 / -1; display: grid; gap: var(--space-2); }
  .add-dialog { width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: transparent; overflow: hidden; }
  .add-dialog::backdrop { background: rgba(22, 21, 15, 0.5); }
  .add-dialog[open] { display: flex; flex-direction: column; }
  .add-palette[open] { align-items: center; justify-content: center; padding: var(--space-4); }
  .add-sheet[open] { align-items: center; justify-content: flex-end; }
  .add-preview[hidden], .add-expand[hidden], .add-recent[hidden], .add-activity[hidden] { display: none; }
  .add-panel { display: grid; gap: var(--space-2); padding: var(--space-4); background: var(--paper-raised); border: 1px solid var(--rule); box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.16); }
  .add-panel .search { width: 100%; min-width: 0; font-size: var(--text-md); }
  .add-palette .add-panel { width: min(560px, 100%); max-height: min(80vh, 720px); overflow: auto; }
  .add-sheet .add-panel { width: min(560px, 100%); max-height: min(88vh, 760px); overflow: auto; border-bottom: 0; padding-bottom: max(var(--space-4), env(safe-area-inset-bottom)); }
  .add-panel-head { display: grid; gap: var(--space-1); }
  .add-preview { display: grid; gap: var(--space-1); padding: var(--space-3); border: 1px solid var(--rule-soft); background: var(--paper); }
  .add-preview h2 { font-size: var(--text-xl); }
  .add-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .add-actions .status { flex: 1 1 160px; }
  .add-recent, .add-activity-list { display: grid; }
  .add-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-2) 0; border-top: 1px solid var(--rule-soft); }
  .add-row-title { font-weight: 800; }
  .add-activity { margin-top: var(--space-3); }
  .add-fab { position: fixed; z-index: 30; right: var(--space-3); bottom: max(var(--space-3), env(safe-area-inset-bottom)); min-width: 56px; min-height: 56px; background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  body:has(.add-fab) .media-player.compact .shk-controls { width: min(280px, calc(100% - 72px)); margin-left: 0; margin-right: auto; }
  .add-fab:hover:not(:disabled) { background: var(--ink); border-color: var(--ink); color: var(--paper); }
  .add-fab-spacer { height: 80px; }
  @media (max-width: 760px) {
    .add-filters, .add-toolbar { width: 100%; }
    .add-bar { grid-template-columns: 1fr; }
    .add-palette[open] { padding: 0; align-items: stretch; }
    .add-palette .add-panel, .add-sheet .add-panel { width: 100%; box-shadow: none; }
    .add-palette .add-panel { max-height: 100%; }
    .add-sheet .add-panel { max-height: 92vh; }
  }
`;

function renderSwitcher(variant: AddArticleVariant): string {
  const link = (id: AddArticleVariant, label: string) =>
    `<a href="/?add=${id}"${variant === id ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<nav class="add-switch wrap" aria-label="Draft add article previews"><span>Draft preview. The Queue page is unchanged.</span>${link("a", "Palette")}${link("b", "Bar")}${link("c", "Sheet")}<a href="/queue">Queue</a></nav>`;
}

function renderPaletteButton(): string {
  return `<button id="add-open" class="button add-toolbar" type="button" aria-haspopup="dialog" aria-controls="add-dialog" aria-keyshortcuts="Control+K">Add <kbd class="add-kbd" id="add-kbd">Ctrl K</kbd></button>`;
}

function previewFields(includeClose: boolean): string {
  return `<div id="add-preview" class="add-preview" hidden>
    <p class="meta" id="add-preview-site"></p>
    <h2 id="add-preview-title"></h2>
    <p class="meta" id="add-preview-meta"></p>
    <p class="tagline" id="add-preview-tagline"></p>
  </div>
  <div class="add-actions">
    <button id="add-submit" class="button" type="submit" disabled>Add to queue</button>
    ${includeClose ? `<button id="add-close" class="button secondary" type="button">Close</button>` : ""}
    <div id="add-status" class="status" role="status"></div>
  </div>
  ${includeClose ? `<div id="add-recent" class="add-recent" hidden></div>` : ""}`;
}

function linkField(): string {
  return `<input id="add-url" class="search" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" placeholder="Paste an article link" aria-label="Article link">
    <button id="add-clipboard" class="button secondary" type="button">Paste link from clipboard?</button>`;
}

function renderBar(): string {
  return `<div class="add-bar-block wrap">
    <div class="kicker">Add an article</div>
    <form id="add-form" class="add-bar" novalidate>
      ${linkField()}
      <div id="add-expand" class="add-expand" hidden>
        ${previewFields(false)}
      </div>
    </form>
  </div>`;
}

function renderPaletteDialog(): string {
  return `<dialog id="add-dialog" class="add-dialog add-palette" aria-labelledby="add-title">
    <form id="add-form" class="add-panel" novalidate>
      <div class="add-panel-head">
        <h2 id="add-title">Add an article</h2>
        <p class="meta">Paste a link, or use the clipboard button.</p>
      </div>
      ${linkField()}
      ${previewFields(true)}
    </form>
  </dialog>`;
}

function renderSheet(): string {
  return `<button id="add-open" class="button add-fab" type="button" aria-haspopup="dialog" aria-controls="add-dialog">Add</button>
    <dialog id="add-dialog" class="add-dialog add-sheet" aria-labelledby="add-title">
      <form id="add-form" class="add-panel" novalidate>
        <div class="add-panel-head">
          <h2 id="add-title">Add an article</h2>
          <p class="meta">Paste a link, or use the clipboard button.</p>
        </div>
        ${linkField()}
        ${previewFields(true)}
      </form>
    </dialog>
    <div class="add-fab-spacer"></div>`;
}

function renderActivity(): string {
  return `<section id="add-activity" class="add-activity wrap" hidden aria-live="polite"><div class="kicker">Added</div><div id="add-activity-list" class="add-activity-list"></div></section>`;
}

function renderAddArticleScript(variant: AddArticleVariant): string {
  return `<script>
(() => {
  const addVariant = ${JSON.stringify(variant)};
  const dialog = document.getElementById("add-dialog");
  const form = document.getElementById("add-form");
  const input = document.getElementById("add-url");
  const clipboardButton = document.getElementById("add-clipboard");
  const preview = document.getElementById("add-preview");
  const submit = document.getElementById("add-submit");
  const status = document.getElementById("add-status");
  const expand = document.getElementById("add-expand");
  const kbd = document.getElementById("add-kbd");
  let addPreviewToken = 0;
  let addPreviewTimer;
  let addPollTimer;
  let addReadyUrl = "";
  let addPreviewTitle = "";
  let watchedUrl = "";

  if (kbd && /Mac|iPhone|iPad/.test(navigator.userAgent)) kbd.textContent = "⌘K";

  function addUrlIn(value) {
    const match = String(value || "").match(/https?:\\/\\/[^\\s<>"']+/i);
    if (!match) return "";
    try {
      const url = new URL(match[0].replace(/[),.;]+$/, ""));
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      if (!url.hostname.includes(".")) return "";
      return url.toString();
    } catch {
      return "";
    }
  }

  function addReveal() {
    if (expand) expand.hidden = false;
  }

  function addClearPreview() {
    addPreviewToken += 1;
    addReadyUrl = "";
    addPreviewTitle = "";
    submit.disabled = true;
    preview.hidden = true;
    status.className = "status";
    status.textContent = "";
    if (expand) expand.hidden = true;
  }

  function addShowPreview(payload) {
    addReveal();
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
    addReadyUrl = "";
    submit.disabled = true;
    status.className = "status";
    status.textContent = "Reading the page.";
    addReveal();
    preview.hidden = true;
    let payload = {};
    try {
      const response = await fetch("/queue/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      payload = await response.json();
      if (token !== addPreviewToken) return;
      if (!response.ok || !payload.ok) {
        status.className = "status error";
        status.textContent = payload.error || "Could not read that link.";
        return;
      }
    } catch (error) {
      if (token !== addPreviewToken) return;
      status.className = "status error";
      status.textContent = error.message || "Could not read that link.";
      return;
    }
    addShowPreview(payload);
    addReadyUrl = url;
    submit.disabled = false;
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
      await addLoadPreview(found);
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
    if (!addReadyUrl) return;
    const queuedUrl = addReadyUrl;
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
      addReadyUrl = "";
    } catch (error) {
      status.className = "status error";
      status.textContent = error.message;
      submit.disabled = false;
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
    addLoadPreview(found);
  });
  input.addEventListener("input", () => {
    clearTimeout(addPreviewTimer);
    const found = addUrlIn(input.value);
    if (!found) {
      addClearPreview();
      return;
    }
    if (found === addReadyUrl) return;
    addPreviewTimer = setTimeout(() => { addLoadPreview(found); }, 320);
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
    if (addVariant === "b" || !dialog) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else addOpen();
    }
  });
})();
</script>`;
}
