import { alignmentMatchBrowserSource } from "./alignmentMatch.js";
import { addArticleParts } from "./addArticle.js";
import { libraryCardImageUrl } from "./cardImage.js";
import type { LibraryItem } from "./library.js";
import type { ApplicationUser, Submission } from "./identity.js";
import {
  mediaPlayerTrack,
  renderMediaPlayerAssets,
  renderMediaPlayerClient,
  serializeMediaPlayerTrackForScript,
} from "./mediaPlayer.js";
import { ACCENT, ACCENT_DARK } from "./theme.js";
import { renderWebAppHead } from "./webAppManifest.js";
import type { Story, StoryContentBlock } from "./types.js";

const sharedCss = `
  :root {
    color-scheme: light dark;

    --paper: #f3f1ea;
    --paper-raised: #fbfaf6;
    --paper-sunken: #e8e4d9;
    --ink: #16150f;
    --ink-muted: #5c584c;
    --ink-faint: #8b8677;
    --rule: #16150f;
    --rule-soft: #cfcabb;
    --accent: ${ACCENT};
    --on-accent: #fff8f4;
    --danger: #9d1111;
    --on-danger: #fff5f5;

    --text-xs: 12px;
    --text-sm: 14px;
    --text-md: 16px;
    --text-lg: 18px;
    --text-xl: clamp(20px, 1.7vw, 23px);
    --text-2xl: clamp(25px, 2.6vw, 33px);
    --text-3xl: clamp(32px, 4.4vw, 50px);
    --text-4xl: clamp(36px, 5.4vw, 62px);

    --space-1: 6px;
    --space-2: 10px;
    --space-3: 16px;
    --space-4: 24px;
    --space-5: 36px;
    --space-6: 56px;

    --sans: "Helvetica Neue", Arial, Helvetica, sans-serif;
    --serif: Georgia, "Iowan Old Style", "Times New Roman", serif;

    font-family: var(--sans);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --paper: #14130e;
      --paper-raised: #1e1c15;
      --paper-sunken: #0d0c09;
      --ink: #efece2;
      --ink-muted: #a49e8e;
      --ink-faint: #7c7768;
      --rule: #d9d5c8;
      --rule-soft: #3b382e;
      --accent: ${ACCENT_DARK};
      --on-accent: #1a0c05;
      --danger: #e26060;
      --on-danger: #200606;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; color: var(--ink); background: var(--paper); line-height: 1.45; -webkit-font-smoothing: antialiased; }
  a { color: inherit; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  .masthead { border-bottom: 2px solid var(--rule); background: var(--paper); }
  .masthead-inner { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); padding: var(--space-3) 0; }
  .brandlink { display: flex; align-items: center; gap: var(--space-2); text-decoration: none; }
  .mark { display: grid; place-items: center; min-width: 40px; height: 34px; padding: 0 7px; background: var(--accent); color: var(--on-accent); font-size: 19px; font-weight: 800; letter-spacing: -.03em; }
  .wordmark { font-size: var(--text-lg); font-weight: 700; letter-spacing: -.01em; }
  .chrome-note { color: var(--ink-muted); font-size: var(--text-sm); font-weight: 600; }

  .account-menu { position: relative; }
  .account-menu summary { display: flex; align-items: center; gap: var(--space-1); list-style: none; padding: 5px 10px 5px 6px; border: 1px solid var(--rule-soft); border-radius: 999px; background: var(--paper-raised); cursor: pointer; font-weight: 600; font-size: var(--text-sm); }
  .account-menu summary::-webkit-details-marker { display: none; }
  .account-menu summary:hover { border-color: var(--rule); }
  .account-avatar { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--ink); color: var(--paper); font-size: var(--text-xs); font-weight: 700; }
  .account-chevron { width: 7px; height: 7px; margin: -3px 2px 0 2px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); transition: transform .15s ease; }
  .account-menu[open] .account-chevron { margin-top: 3px; transform: rotate(225deg); }
  .account-popover { position: absolute; z-index: 10; top: calc(100% + 8px); right: 0; min-width: 190px; padding: 5px; border: 1px solid var(--rule); background: var(--paper-raised); box-shadow: 3px 3px 0 rgba(0, 0, 0, .16); }
  .account-action { display: block; width: 100%; padding: 9px 11px; border: 0; background: transparent; color: var(--ink); text-align: left; text-decoration: none; font: inherit; font-size: var(--text-sm); font-weight: 600; cursor: pointer; }
  .account-action:hover { background: var(--paper-sunken); }
  .account-logout { margin: 0; }

  .topbar { border-bottom: 1px solid var(--rule-soft); background: var(--paper); }
  .topbar-inner { display: flex; gap: var(--space-4); }
  .navlink { display: block; padding: 11px 0; border-bottom: 2px solid transparent; margin-bottom: -1px; color: var(--ink-muted); font-size: var(--text-sm); font-weight: 700; letter-spacing: .02em; text-decoration: none; }
  .navlink:hover { color: var(--ink); }
  .navlink.active { color: var(--ink); border-bottom-color: var(--accent); }

  .wrap { width: min(1180px, calc(100% - 32px)); max-width: 100%; margin: 0 auto; }
  .hero { padding: var(--space-6) 0 var(--space-4); }
  .kicker { font-weight: 700; text-transform: uppercase; font-size: var(--text-xs); letter-spacing: .12em; color: var(--ink-muted); margin-bottom: var(--space-2); }
  h1, h2, h3 { margin: 0; letter-spacing: -.02em; line-height: 1.08; }
  h1 { font-size: var(--text-4xl); font-weight: 800; letter-spacing: -.03em; max-width: 20ch; }
  .deck { max-width: 62ch; margin-top: var(--space-3); font-size: var(--text-xl); line-height: 1.4; color: var(--ink-muted); }

  .library { display: grid; gap: var(--space-4); margin: var(--space-4) auto var(--space-6); }
  .item { display: grid; grid-template-columns: minmax(0, 300px) 1fr; grid-template-rows: auto auto; gap: 0; padding: 0; border: 1px solid var(--rule-soft); background: var(--paper-raised); overflow: hidden; }
  .thumb { grid-column: 1; grid-row: 1; width: 100%; height: 100%; min-height: 190px; object-fit: cover; background: var(--paper-sunken); border: 0; display: block; }
  .item-body { grid-column: 2; grid-row: 1; min-width: 0; padding: var(--space-4); }
  .item h2 { display: flex; align-items: flex-start; gap: var(--space-2); font-size: var(--text-2xl); font-weight: 800; }
  .item h2 a { min-width: 0; text-decoration: none; }
  .unread-mark { flex: none; width: 8px; height: 8px; margin-top: 0.45em; background: var(--accent); }
  .item h2 a:hover { color: var(--accent); }
  .meta { color: var(--ink-muted); font-size: var(--text-sm); font-weight: 600; margin: var(--space-1) 0 var(--space-2); }
  .tagline { font-size: var(--text-md); line-height: 1.5; color: var(--ink-muted); max-width: 62ch; margin: 0 0 var(--space-3); }

  .media-player { margin-top: 14px; width: 100%; max-width: 100%; min-width: 0; }
  .media-player .shk { width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box; }
  .media-player .shk-player, .media-player .shk-body { max-width: 100%; min-width: 0; }
  .media-player .shk-text { min-width: 0; }
  .media-player .shk-controls { max-width: 100%; }
  .item, .item > *, .player-panel { min-width: 0; max-width: 100%; }
  /* Shikwasa fixes .shk-player's height and centres
     .shk-controls with an auto margin; both have to be released before the
     transport can participate in the card footer. */
  .media-player.compact .shk-cover,
  .media-player.compact .shk-text { display: none; }
  .media-player.compact .shk { border: 0; background: transparent; }
  .media-player.compact .shk-player { height: auto; padding: 12px 0 0; background: transparent; box-shadow: none; }
  .media-player.compact .shk-body { height: auto; }
  .media-player.compact .shk-main { width: 100%; max-width: none; padding: 0; align-items: center; justify-content: center; }
  /* The same inset on both sides keeps play on the bar's center and leaves
     the more button clear of the 56px Add button. Shikwasa pins the extra
     row to this box and reserves 44px, the more button's width, so the row
     has to take the same inset or its last control lands on that button. */
  .media-player.compact .shk-controls { --player-edge: max(0px, min(48px, (100% - 232px) / 2)); width: 100%; max-width: none; flex: 1 1 auto; margin: 0; box-sizing: border-box; padding-inline: var(--player-edge); }
  .media-player.compact .shk-controls_extra { right: var(--player-edge); }
  .media-player.compact .shk[data-extra] .shk-controls_extra { width: calc(100% - 44px - (2 * var(--player-edge))); }
  .media-player.compact .shk-controls_basic { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto auto minmax(0, 1fr) auto; align-items: center; }
  .media-player.compact .shk-btn_speed { grid-column: 1; justify-self: start; }
  .media-player.compact .shk-btn_backward { grid-column: 3; }
  .media-player.compact .shk-btn_toggle { grid-column: 4; }
  .media-player.compact .shk-btn_forward { grid-column: 5; }
  .media-player.compact .shk-btn_more { grid-column: 7; justify-self: end; }
  .media-player.compact .shk-display { right: 0; }
  .card-player-footer { grid-column: 1 / -1; grid-row: 2; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: var(--space-4); min-width: 0; padding: var(--space-3) var(--space-4); border-top: 1px solid var(--rule-soft); }
  .card-player-footer .actions { margin: 0; white-space: nowrap; }
  .card-player-footer .media-player { min-width: 0; margin: 0; }
  /* Shikwasa writes the accent to an inline --color-primary, so the override
     has to win on specificity for the dark-scheme accent to apply. */
  .media-player .shk {
    --color-primary: var(--accent) !important;
    --background-body: var(--paper-raised);
    --color-title: var(--ink);
    --color-artist: var(--ink-muted);
    --color-text: var(--ink);
    --color-time: var(--ink-muted);
    --color-button: var(--ink);
    --color-bar-loaded: var(--rule-soft);
    --shadow-body: none;
    border: 1px solid var(--rule-soft);
  }

  .actions { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; margin-top: var(--space-3); }
  .readlink, .button { display: inline-block; background: var(--ink); color: var(--paper); text-decoration: none; padding: 8px 14px; font: inherit; font-size: var(--text-sm); font-weight: 700; border: 1px solid var(--ink); cursor: pointer; transition: background .12s ease, color .12s ease, border-color .12s ease; }
  .readlink:hover, .button:hover:not(:disabled) { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .secondary { background: transparent; color: var(--ink); border-color: var(--rule-soft); }
  .secondary:hover { background: var(--ink); border-color: var(--ink); color: var(--paper); }
  .danger-form { display: inline-block; margin: 0; }
  .danger-button { background: transparent; color: var(--danger); border-color: var(--danger); }
  .danger-button:hover:not(:disabled) { background: var(--danger); border-color: var(--danger); color: var(--on-danger); }
  .button:disabled { background: transparent; color: var(--ink-faint); border-color: var(--rule-soft); cursor: default; }
  .badge { display: inline-block; padding: 8px 14px; border: 1px dashed var(--rule-soft); color: var(--ink-muted); font-size: var(--text-sm); font-weight: 700; }

  .toolbar { display: flex; align-items: center; justify-content: flex-start; gap: var(--space-2); flex-wrap: wrap; margin: var(--space-4) auto 0; }
  .search, .select, .textarea { padding: 9px 11px; border: 1px solid var(--rule-soft); background: var(--paper-raised); color: var(--ink); font: inherit; font-size: var(--text-sm); }
  .search:hover, .select:hover, .textarea:hover { border-color: var(--rule); }
  .search { min-width: min(100%, 320px); }
  .select { min-width: 190px; font-weight: 600; }
  .toggle { display: flex; align-items: center; gap: var(--space-1); font-size: var(--text-sm); font-weight: 600; }
  .pager { display: flex; align-items: center; justify-content: center; gap: var(--space-2); margin: var(--space-4) 0 var(--space-6); font-size: var(--text-sm); color: var(--ink-muted); }

  .url-queue { display: grid; grid-template-columns: 1fr auto; gap: var(--space-2); margin: var(--space-4) auto 0; padding-bottom: var(--space-3); }
  .url-queue .search { width: 100%; min-width: 0; }
  .url-queue .anchors { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-2); }
  .text-queue { display: grid; grid-template-columns: minmax(180px, 280px) 1fr auto; align-items: start; gap: var(--space-2); margin: 0 auto; padding-bottom: var(--space-4); border-bottom: 1px solid var(--rule-soft); }
  .text-queue .search { width: 100%; min-width: 0; }
  .textarea { min-height: 150px; resize: vertical; }
  .status { grid-column: 1 / -1; min-height: 18px; color: var(--ink-muted); font-size: var(--text-sm); font-weight: 600; }
  .status.error { color: var(--danger); }
  .queue-summary { color: var(--ink-muted); font-size: var(--text-sm); font-weight: 600; }
  .queue-list { display: grid; gap: 0; margin: var(--space-4) auto var(--space-5); border-top: 2px solid var(--rule); }
  .queue-row { display: grid; grid-template-columns: 1fr auto; gap: var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--rule-soft); align-items: center; }
  .queue-row h2 { font-size: var(--text-xl); font-weight: 700; }
  .queue-row .meta { margin: var(--space-1) 0 0; }
  .queue-row .tagline { margin: var(--space-1) 0 0; font-size: var(--text-sm); }
  .queue-row .actions { justify-content: flex-end; margin-top: 0; min-width: 190px; }

  .article-shell { width: min(1040px, calc(100% - 32px)); max-width: 100%; margin: 0 auto; padding-bottom: var(--space-6); }
  .article-hero { padding: var(--space-6) 0 var(--space-4); text-align: center; }
  .article-hero h1 { margin: 0 auto; max-width: 18ch; }
  .article-hero .deck { margin-left: auto; margin-right: auto; }
  .article-meta { display: flex; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) 0; color: var(--ink-muted); font-size: var(--text-sm); font-weight: 600; }
  .article-meta:first-of-type { border-top: 1px solid var(--rule); padding-top: var(--space-3); }
  .article-meta:last-of-type { border-bottom: 1px solid var(--rule-soft); padding-bottom: var(--space-3); margin-bottom: var(--space-4); }
  .hero-image { width: 100%; max-height: 480px; object-fit: cover; border: 1px solid var(--rule-soft); display: block; }
  .player-panel { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; background: var(--paper); padding: var(--space-3) 0; border-bottom: 1px solid var(--rule-soft); margin-top: var(--space-4); }
  .player-panel .media-player { margin-top: 0; flex: 1 1 100%; }

  .body { max-width: 68ch; margin: var(--space-5) auto 0; font-family: var(--serif); }
  .body p, .body blockquote, .body li { font-size: var(--text-lg); line-height: 1.65; margin: 0 0 var(--space-4); }
  .body h2 { font-family: var(--sans); font-size: var(--text-2xl); margin: var(--space-6) 0 var(--space-3); font-weight: 800; }
  .body blockquote { border-left: 3px solid var(--accent); padding-left: var(--space-3); margin-left: 0; color: var(--ink-muted); font-style: italic; }
  .body ul { margin: 0 0 var(--space-4); padding-left: var(--space-4); }
  .word { transition: opacity .18s ease; }
  .article-shell.read-along .word { opacity: 0.34; }
  .article-shell.read-along .word.spoken { opacity: 1; }
  .article-shell.read-along .word.current {
    opacity: 1;
    box-shadow: inset 0 -3px 0 var(--accent);
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }
  #back-to-audio {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 4;
    padding: 8px 12px;
    border: 1px solid var(--rule-soft);
    background: var(--paper-raised);
    color: var(--ink);
    font: inherit;
    font-size: var(--text-sm);
    font-weight: 700;
    cursor: pointer;
  }
  #back-to-audio[hidden] { display: none; }

  .empty { padding: var(--space-5) 0; color: var(--ink-muted); font-size: var(--text-lg); }
  .empty-title { margin: 0; color: var(--ink); font-size: var(--text-xl); font-weight: 800; letter-spacing: -.02em; }
  .empty-note { margin: var(--space-2) 0 0; }
  .admin-grid { display: grid; gap: 0; margin: var(--space-4) auto var(--space-6); border-top: 2px solid var(--rule); }
  .admin-row { display: grid; grid-template-columns: 190px 1fr; gap: var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--rule-soft); align-items: center; }
  .admin-label { font-size: var(--text-sm); font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--ink-muted); }
  .admin-value { font-weight: 600; }

  @media (max-width: 760px) {
    .topbar-inner { gap: var(--space-3); }
    .item { grid-template-columns: 1fr; }
    .item > .thumb { grid-column: 1; grid-row: 1; height: auto; min-height: 0; aspect-ratio: 16 / 10; }
    .item-body { grid-column: 1; grid-row: 2; padding: var(--space-3); }
    .card-player-footer { grid-column: 1; grid-row: 3; grid-template-columns: 1fr; gap: var(--space-3); padding: var(--space-3); }
    .toolbar { align-items: stretch; }
    .select, .search { width: 100%; }
    .url-queue, .text-queue { grid-template-columns: 1fr; }
    .url-queue .anchors { grid-template-columns: 1fr; }
    .queue-row { grid-template-columns: 1fr; }
    .queue-row .actions { justify-content: flex-start; min-width: 0; }
    .article-meta, .admin-row { display: block; }
    .article-meta div + div { margin-top: var(--space-1); }
    .admin-row { grid-template-columns: 1fr; }
  }
  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; }
  }
`;

export function renderReaderHtml(user?: ApplicationUser, identitySettingsUrl?: string): string {
  const add = addArticleParts();
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pirate Radio</title>
  ${renderWebAppHead()}
  ${renderMediaPlayerAssets()}
  <style>${sharedCss}${add.css}</style>
</head>
<body>
  ${renderChrome("library", user, identitySettingsUrl)}
  <section class="toolbar wrap" aria-label="Library controls">
    <select id="source-filter" class="select" aria-label="Filter by source">
      <option value="">All sources</option>
    </select>
    <select id="reading-filter" class="select" aria-label="Filter by progress">
      <option value="">All articles</option>
      <option value="unread">Unread</option>
    </select>
    <select id="sort-order" class="select" aria-label="Sort library">
      <option value="generated-desc">Newest conversion</option>
      <option value="published-desc">Article date</option>
      <option value="title-asc">Title</option>
    </select>
  </section>
  ${add.activity}
  <main id="library" class="library wrap">Loading...</main>
  <script>
    const root = document.getElementById("library");
    const sourceFilter = document.getElementById("source-filter");
    const readingFilter = document.getElementById("reading-filter");
    const sortOrder = document.getElementById("sort-order");
    let libraryItems = [];
    let libraryPlayers = [];
    let progressBySlug = {};

    function text(value) {
      return value == null ? "" : String(value);
    }

    ${renderMediaPlayerClient(user?.id)}
    function timestamp(value) {
      const parsed = Date.parse(value || "");
      return Number.isFinite(parsed) ? parsed : 0;
    }

    function sourceName(item) {
      return text(item.sourceName || "Unknown Source");
    }

    function localImageUrl(value) {
      return typeof value === "string" && value.indexOf("/images/") === 0 ? value : "";
    }

    ${libraryCardImageUrl.toString()}

    function populateSourceFilter(items) {
      const selected = sourceFilter.value;
      const sources = Array.from(new Set(items.map(sourceName))).sort((left, right) => left.localeCompare(right));
      sourceFilter.textContent = "";
      const all = document.createElement("option");
      all.value = "";
      all.textContent = "All sources";
      sourceFilter.append(all);
      for (const source of sources) {
        const option = document.createElement("option");
        option.value = source;
        option.textContent = source;
        sourceFilter.append(option);
      }
      sourceFilter.value = sources.includes(selected) ? selected : "";
    }

    function isUnread(slug) {
      return !Object.hasOwn(progressBySlug, slug);
    }

    function sourceItems(items) {
      const selectedSource = sourceFilter.value;
      return selectedSource ? items.filter((item) => sourceName(item) === selectedSource) : items;
    }

    function filterLibraryItems(items) {
      const sourced = sourceItems(items);
      return readingFilter.value === "unread" ? sourced.filter((item) => isUnread(item.slug)) : sourced;
    }

    function updateUnreadOption(items) {
      const option = readingFilter.querySelector('option[value="unread"]');
      const count = sourceItems(items).filter((item) => isUnread(item.slug)).length;
      option.textContent = "Unread " + count;
    }

    function rememberReadingFilter() {
      const url = new URL(window.location.href);
      if (readingFilter.value === "unread") url.searchParams.set("unread", "1");
      else url.searchParams.delete("unread");
      history.replaceState(null, "", url);
    }

    function sortLibraryItems(items) {
      const sorted = [...items];
      if (sortOrder.value === "published-desc") {
        sorted.sort((left, right) => timestamp(right.publishedAt) - timestamp(left.publishedAt));
      } else if (sortOrder.value === "title-asc") {
        sorted.sort((left, right) => text(left.title).localeCompare(text(right.title)));
      } else {
        sorted.sort((left, right) => timestamp(right.generatedAt) - timestamp(left.generatedAt));
      }
      return sorted;
    }

    function destroyLibraryPlayers() {
      for (const mounted of libraryPlayers) {
        mounted.destroy();
      }
      libraryPlayers = [];
    }

    function renderLibrary() {
      destroyLibraryPlayers();
      root.textContent = "";
      updateUnreadOption(libraryItems);
      const visibleItems = sortLibraryItems(filterLibraryItems(libraryItems));
      if (visibleItems.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty";
        if (libraryItems.length === 0) {
          empty.textContent = "No audio yet.";
        } else if (readingFilter.value === "unread" && sourceFilter.value) {
          empty.textContent = "No unread articles for this source.";
        } else if (readingFilter.value === "unread") {
          const title = document.createElement("p");
          title.className = "empty-title";
          title.textContent = "No unread articles.";
          const note = document.createElement("p");
          note.className = "empty-note";
          note.textContent = "Every article has been started.";
          empty.append(title, note);
        } else {
          empty.textContent = "No audio for this source yet.";
        }
        root.append(empty);
        return;
      }
      for (const item of visibleItems) {
        renderLibraryItem(item);
      }
    }

    function renderLibraryItem(item) {
      const section = document.createElement("section");
      section.className = "item";

      const storedSrc = localImageUrl(item.imageUrl);
      const src = storedSrc ? (libraryCardImageUrl(storedSrc) || storedSrc) : "";
      const image = src ? document.createElement("img") : null;
      if (image) {
        image.className = "thumb";
        image.alt = "";
        image.loading = "lazy";
        image.src = src;
        const cardWidth = Number(item.imageWidth);
        const cardHeight = Number(item.imageHeight);
        if (cardWidth > 0 && cardHeight > 0) {
          image.width = cardWidth;
          image.height = cardHeight;
        }
      }

      const content = document.createElement("div");
      content.className = "item-body";
      const heading = document.createElement("h2");
      const headingLink = document.createElement("a");
      headingLink.href = "/article/" + encodeURIComponent(item.slug);
      headingLink.textContent = item.title;
      if (isUnread(item.slug)) {
        const mark = document.createElement("span");
        mark.className = "unread-mark";
        mark.setAttribute("aria-hidden", "true");
        heading.append(mark);
        headingLink.setAttribute("aria-label", "Unread " + item.title);
      }
      heading.append(headingLink);
      const meta = document.createElement("div");
      meta.className = "meta";
      meta.textContent = [sourceName(item), item.author ? "By " + item.author : "", item.publishedAt, item.wordCount ? item.wordCount + " words" : ""].filter(Boolean).join(" - ");
      const tagline = document.createElement("p");
      tagline.className = "tagline";
      tagline.textContent = text(item.tagline);
      const actions = document.createElement("div");
      actions.className = "actions";
      const readLink = document.createElement("a");
      readLink.className = "readlink";
      readLink.href = "/article/" + encodeURIComponent(item.slug);
      readLink.textContent = "Read";
      const downloadLink = document.createElement("a");
      downloadLink.className = "readlink secondary";
      downloadLink.href = item.audioUrl;
      downloadLink.download = item.slug + ".mp3";
      downloadLink.textContent = "Download MP3";
      const playerHost = document.createElement("div");
      playerHost.className = "media-player compact";
      const cardItem = Object.assign({}, item, { imageUrl: src || item.imageUrl });
      libraryPlayers.push(mountMediaPlayer(playerHost, mediaPlayerTrack(cardItem), "library"));
      const footer = document.createElement("div");
      footer.className = "card-player-footer";
      actions.append(readLink, downloadLink);
      footer.append(actions, playerHost);
      content.append(heading, meta);
      if (item.tagline) content.append(tagline);
      if (image) section.append(image, content, footer);
      else section.append(content, footer);
      root.append(section);
    }

    async function loadLibrary() {
      const [libraryResponse, progressResponse] = await Promise.all([
        fetch("/library.json", { cache: "no-store" }),
        fetch("/progress", { cache: "no-store" }),
      ]);
      if (!libraryResponse.ok || !progressResponse.ok) throw new Error("Could not load library");
      const manifest = await libraryResponse.json();
      const progress = await progressResponse.json();
      libraryItems = Array.isArray(manifest.items) ? manifest.items : [];
      const items = progress && progress.items;
      progressBySlug = items && typeof items === "object" && !Array.isArray(items) ? items : {};
      applyProgressMap(progressBySlug);
      populateSourceFilter(libraryItems);
      renderLibrary();
    }

    if (new URLSearchParams(window.location.search).get("unread") === "1") readingFilter.value = "unread";
    sourceFilter.addEventListener("change", renderLibrary);
    sortOrder.addEventListener("change", renderLibrary);
    readingFilter.addEventListener("change", () => {
      rememberReadingFilter();
      loadLibrary().catch((error) => {
        root.textContent = error.message;
      });
    });
    loadLibrary().catch((error) => {
      root.textContent = error.message;
    });
  </script>
  ${add.tail}
</body>
</html>`;
}

export function submissionQueueText(item: Pick<Submission, "status" | "error">): string {
  const label = submissionStatusLabel(item.status);
  if (item.status === "failed" && item.error) return `${label}. ${item.error}`;
  return label;
}

function submissionStatusLabel(status: Submission["status"] | string): string {
  switch (status) {
    case "failed":
      return "Failed";
    case "succeeded":
      return "Succeeded";
    case "processing":
      return "Processing";
    default:
      return "Queued";
  }
}

export function renderArticleHtml(
  story: Story,
  item: LibraryItem,
  identity: { user?: ApplicationUser; isAdmin?: boolean; completedUsers?: ApplicationUser[]; submittedBy?: ApplicationUser; identitySettingsUrl?: string } = {},
): string {
  const blocks = story.contentBlocks?.length
    ? story.contentBlocks
    : story.text.split(/\n{2,}/).filter(Boolean).map((text) => ({ type: "paragraph", text }) as StoryContentBlock);
  const heroSrc = libraryImageSrc(story.heroImageUrl) ?? libraryImageSrc(item.imageUrl);
  const playerItem = playerItemFor(item);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(story.title)} - Pirate Radio</title>
  ${renderWebAppHead()}
  ${renderMediaPlayerAssets()}
  <style>${sharedCss}</style>
</head>
<body>
  ${renderChrome("library", identity.user, identity.identitySettingsUrl)}
  <article class="article-shell">
    <header class="article-hero">
      <div class="kicker">${escapeHtml(item.sourceName ?? "Pirate Radio")}</div>
      <h1>${renderWords(story.title)}</h1>
      ${story.tagline ? `<p class="deck">${escapeHtml(story.tagline)}</p>` : ""}
    </header>
    <div class="article-meta">
      <div>${escapeHtml([item.author ? `By ${item.author}` : "", item.publishedAt || "Generated article"].filter(Boolean).join(" - "))}</div>
      <div>${item.wordCount} words</div>
    </div>
    <div class="article-meta">
      <div>${identity.submittedBy ? `Submitted by ${escapeHtml(identity.submittedBy.username)}` : "Added automatically"}</div>
      <div>${identity.completedUsers?.length ? `Finished by ${identity.completedUsers.map((candidate) => escapeHtml(candidate.username)).join(", ")}` : "No finishes yet"}</div>
    </div>
    ${heroSrc ? `<img class="hero-image" src="${escapeAttribute(heroSrc)}" alt="">` : ""}
    <section class="player-panel">
      <a class="readlink" href="/">Library</a>
      <a class="readlink secondary" href="${escapeAttribute(item.audioUrl)}" download="${escapeAttribute(item.slug)}.mp3">Download MP3</a>
      ${identity.isAdmin ? `<form class="danger-form" method="post" action="${escapeAttribute(`/admin/articles/${encodeURIComponent(item.slug)}/delete`)}" onsubmit="return window.confirm('Delete this article? A recoverable archive will be kept.');"><button class="button danger-button" type="submit">Delete article</button></form>` : ""}
      <div id="article-player" class="media-player"></div>
    </section>
    <section class="body" id="story-body">
      ${blocks.map(renderBlock).join("\n")}
    </section>
    ${item.hasAlignment && item.alignmentUrl ? `<button type="button" id="back-to-audio" hidden>Back to audio</button>` : ""}
  </article>
  <script>
    ${renderMediaPlayerClient(identity.user?.id)}
    const { audio } = mountMediaPlayer(
      document.getElementById("article-player"),
      ${serializeMediaPlayerTrackForScript(mediaPlayerTrack(playerItem))},
      "article",
    );
    ${item.hasAlignment && item.alignmentUrl ? renderAlignmentScript(item.alignmentUrl) : ""}
  </script>
</body>
</html>`;
}

export function renderAdminHtml(user?: ApplicationUser, identitySettingsUrl?: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Admin - Pirate Radio</title>
  ${renderWebAppHead()}
  <style>${sharedCss}</style>
</head>
<body>
  ${renderChrome("admin", user, identitySettingsUrl)}
  <section class="hero wrap">
    <div class="kicker">Service status</div>
    <h1>Admin</h1>
    <p class="deck">Basic runtime checks for the private Pirate Radio service.</p>
  </section>
  <main class="admin-grid wrap">
    <section class="admin-row">
      <div class="admin-label">Health</div>
      <div id="health" class="admin-value">Checking...</div>
    </section>
    <section class="admin-row">
      <div class="admin-label">Library</div>
      <div><a class="readlink secondary" href="/library.json">Open JSON</a></div>
    </section>
    <section class="admin-row">
      <div class="admin-label">Queue</div>
      <div><a class="readlink secondary" href="/queue.json">Open JSON</a></div>
    </section>
    <section class="admin-row">
      <div class="admin-label">Host adapter</div>
      <form id="adapter-form" class="url-queue">
        <input id="adapter-host" class="search" type="text" placeholder="Host or article URL" aria-label="Host or article URL">
        <button id="adapter-submit" class="button" type="submit">Propose adapter PR</button>
        <div id="adapter-status" class="status" role="status"></div>
      </form>
    </section>
  </main>
  <script>
    const health = document.getElementById("health");
    fetch("/health", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("Health check failed")))
      .then((payload) => { health.textContent = payload.ok ? "OK" : "Unexpected response"; })
      .catch((error) => { health.textContent = error.message; });
    const adapterForm = document.getElementById("adapter-form");
    const adapterHost = document.getElementById("adapter-host");
    const adapterSubmit = document.getElementById("adapter-submit");
    const adapterStatus = document.getElementById("adapter-status");
    adapterForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      adapterStatus.className = "status";
      adapterStatus.textContent = "";
      adapterSubmit.disabled = true;
      adapterSubmit.textContent = "Queueing";
      try {
        const response = await fetch("/admin/propose-adapter", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ host: adapterHost.value }),
        });
        const payload = await response.json();
        if (!response.ok || !payload.ok) {
          throw new Error(payload.error || "Could not propose an adapter.");
        }
        adapterStatus.textContent = payload.prUrl
          ? "Opened " + payload.prUrl + ". Review it; do not auto-merge."
          : payload.status === "processing"
            ? "Adapter agent already running for this host."
            : "Adapter agent queued. Review the pull request; do not auto-merge.";
        adapterHost.value = "";
      } catch (error) {
        adapterStatus.className = "status error";
        adapterStatus.textContent = error.message;
      } finally {
        adapterSubmit.disabled = false;
        adapterSubmit.textContent = "Propose adapter PR";
      }
    });
  </script>
</body>
</html>`;
}

type ActivePage = "library" | "admin";

function renderChrome(activePage: ActivePage, user?: ApplicationUser, identitySettingsUrl?: string): string {
  const brandClass = activePage === "library" ? "brandlink active" : "brandlink";
  const items = !user || user.groups.includes("pirate-radio-admins")
    ? [{ page: "admin" as const, href: "/admin", label: "Admin" }]
    : [];
  const account = user ? `<details class="account-menu" id="account-menu">
    <summary aria-label="Account menu for ${escapeAttribute(user.username)}"><span class="account-avatar" aria-hidden="true">${escapeHtml(user.username.slice(0, 1).toUpperCase())}</span><span>${escapeHtml(user.username)}</span><span class="account-chevron" aria-hidden="true"></span></summary>
    <div class="account-popover" role="menu">
      ${identitySettingsUrl ? `<a class="account-action" role="menuitem" href="${escapeAttribute(identitySettingsUrl)}">Edit profile</a>` : ""}
      <form class="account-logout" method="post" action="/auth/logout"><button class="account-action" role="menuitem" type="submit">Log out</button></form>
    </div>
  </details>` : `<span class="chrome-note">AI-generated audio</span>`;
  const accountScript = user ? `<script>
    const accountMenu = document.getElementById("account-menu");
    document.addEventListener("click", (event) => {
      if (accountMenu.open && !accountMenu.contains(event.target)) accountMenu.open = false;
    });
  </script>` : "";
  const links = items
    .map((item) =>
      item.page === activePage
        ? `<a class="navlink active" href="${item.href}" aria-current="page">${item.label}</a>`
        : `<a class="navlink" href="${item.href}">${item.label}</a>`,
    )
    .join("");
  const nav = links ? `<nav class="topbar" aria-label="Primary"><div class="topbar-inner wrap">${links}</div></nav>` : "";
  return `<header class="masthead">
    <div class="masthead-inner wrap"><a class="${brandClass}" href="/" aria-label="Pirate Radio home"><span class="mark">PR</span><span class="wordmark">Pirate Radio</span></a>${account}</div>
  </header>
  ${nav}${accountScript}`;
}

function renderBlock(block: StoryContentBlock): string {
  if (block.type === "heading") {
    return `<h2>${renderWords(block.text)}</h2>`;
  }
  if (block.type === "quote") {
    return `<blockquote>${renderWords(block.text)}</blockquote>`;
  }
  if (block.type === "list") {
    return `<ul><li>${renderWords(block.text)}</li></ul>`;
  }
  return `<p>${renderWords(block.text)}</p>`;
}

function renderWords(text: string): string {
  return text
    .split(/(\s+)/)
    .map((part) => {
      if (/^\s+$/.test(part)) {
        return part;
      }
      return `<span class="word" data-word-index="">${escapeHtml(part)}</span>`;
    })
    .join("");
}

function renderAlignmentScript(alignmentUrl: string): string {
  return `
    ${alignmentMatchBrowserSource}
    const articleShell = document.querySelector(".article-shell");
    const backToAudio = document.getElementById("back-to-audio");
    const playerPanel = document.querySelector(".player-panel");
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let alignmentWords = [];
    let domWords = [];
    let timedToDom = [];
    let frame = 0;
    let followAudio = true;
    let ignoreScroll = false;
    let lastSentence = "";

    function collectDomWords() {
      return Array.from(document.querySelectorAll(".article-hero h1 .word, #story-body .word"));
    }

    function assignSentences(spans) {
      let sentence = 0;
      let lastBlock = null;
      spans.forEach((span) => {
        const block = span.closest("h1, h2, h3, p, blockquote, li");
        if (block !== lastBlock) {
          if (lastBlock) sentence += 1;
          lastBlock = block;
        }
        span.dataset.sentence = String(sentence);
        if (/[.!?]["')\\]]*$/.test((span.textContent || "").trim())) sentence += 1;
      });
    }

    function clearReadAlong() {
      articleShell?.classList.remove("read-along");
      document.querySelectorAll(".word.current, .word.spoken").forEach((node) => {
        node.classList.remove("current", "spoken");
      });
    }

    function activeDomIndexes(time) {
      const timedIndex = findTimedWordIndex(alignmentWords, time);
      if (timedIndex < 0) return [];
      return timedToDom[timedIndex] || [];
    }

    function paint(time) {
      const indexes = activeDomIndexes(time);
      document.querySelectorAll(".word.current, .word.spoken").forEach((node) => {
        node.classList.remove("current", "spoken");
      });
      if (!indexes.length) return;
      const current = indexes.map((index) => domWords[index]).filter(Boolean);
      const sentence = current[0]?.dataset.sentence;
      current.forEach((node) => node.classList.add("current"));
      if (sentence !== undefined) {
        domWords.forEach((node) => {
          if (node.dataset.sentence === sentence) node.classList.add("spoken");
        });
      }
      if (followAudio && sentence !== lastSentence) {
        lastSentence = sentence || "";
        scrollActiveSentence(false);
      } else if (followAudio) {
        keepActiveSentenceInBand();
      }
    }

    function sentenceElement() {
      return document.querySelector(".word.current")?.closest("h1, h2, h3, p, blockquote, li");
    }

    function readingBand() {
      const panelBottom = playerPanel ? playerPanel.getBoundingClientRect().bottom : 0;
      return { top: panelBottom + 12, bottom: window.innerHeight * 0.72 };
    }

    function scrollActiveSentence(force) {
      const sentence = sentenceElement();
      if (!sentence) return;
      const band = readingBand();
      const box = sentence.getBoundingClientRect();
      if (!force && box.top >= band.top && box.bottom <= band.bottom) return;
      const nextTop = Math.max(0, window.scrollY + box.top - band.top);
      if (Math.abs(window.scrollY - nextTop) < 1) return;
      ignoreScroll = true;
      window.scrollTo({ top: nextTop, behavior: reduceMotion.matches ? "auto" : "smooth" });
      window.setTimeout(() => { ignoreScroll = false; }, reduceMotion.matches ? 80 : 800);
    }

    function keepActiveSentenceInBand() {
      const sentence = sentenceElement();
      if (!sentence) return;
      const band = readingBand();
      const box = sentence.getBoundingClientRect();
      if (box.top < band.top || box.bottom > band.bottom) scrollActiveSentence(true);
    }

    function stopTracking() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      clearReadAlong();
    }

    function tick() {
      if (audio.paused || audio.ended) {
        stopTracking();
        return;
      }
      paint(audio.currentTime);
      frame = requestAnimationFrame(tick);
    }

    function startTracking() {
      if (!alignmentWords.length || !domWords.length) return;
      articleShell?.classList.add("read-along");
      followAudio = true;
      if (backToAudio) backToAudio.hidden = true;
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    }

    function pauseFollow() {
      if (audio.paused || audio.ended || !alignmentWords.length) return;
      followAudio = false;
      if (backToAudio) backToAudio.hidden = false;
    }

    fetch(${JSON.stringify(alignmentUrl)}, { cache: "no-store" })
      .then((response) => response.ok ? response.json() : undefined)
      .then((alignment) => {
        alignmentWords = Array.isArray(alignment?.words) ? alignment.words : [];
        domWords = collectDomWords();
        assignSentences(domWords);
        timedToDom = matchTimedWordsToDom(alignmentWords.map((word) => String(word.word || "")), domWords.map((node) => node.textContent || ""));
        if (!audio.paused && !audio.ended) startTracking();
      })
      .catch(() => {});

    audio.addEventListener("play", startTracking);
    audio.addEventListener("pause", stopTracking);
    audio.addEventListener("ended", stopTracking);
    window.addEventListener("wheel", pauseFollow, { passive: true });
    window.addEventListener("touchmove", pauseFollow, { passive: true });
    window.addEventListener("scroll", () => {
      if (!ignoreScroll) pauseFollow();
    }, { passive: true });
    window.addEventListener("scrollend", () => {
      ignoreScroll = false;
    });
    backToAudio?.addEventListener("click", () => {
      followAudio = true;
      if (backToAudio) backToAudio.hidden = true;
      scrollActiveSentence(true);
    });`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function playerItemFor(item: LibraryItem): LibraryItem {
  const cardUrl = item.imageUrl ? libraryCardImageUrl(item.imageUrl) : "";
  if (!cardUrl) return item;
  return { ...item, imageUrl: cardUrl };
}

function libraryImageSrc(url: string | undefined): string | undefined {
  return url?.startsWith("/images/") ? url : undefined;
}

function escapeAttribute(value: string): string {
  return escapeHtml(value);
}
