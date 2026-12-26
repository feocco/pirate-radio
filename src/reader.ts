import { alignmentMatchBrowserSource } from "./alignmentMatch.js";
import { readAlongScrollBrowserSource } from "./readAlongScroll.js";
import { addArticleParts } from "./addArticle.js";
import { libraryCardImageUrl } from "./cardImage.js";
import { librarySearchClientSource } from "./librarySearch.js";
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
  .account-trigger { display: flex; align-items: center; gap: var(--space-1); padding: 5px 10px 5px 6px; border: 1px solid var(--rule-soft); border-radius: 999px; background: var(--paper-raised); color: inherit; cursor: pointer; font: inherit; font-weight: 600; font-size: var(--text-sm); }
  .account-trigger:hover { border-color: var(--rule); }
  .account-avatar { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--ink); color: var(--paper); font-size: var(--text-xs); font-weight: 700; }
  .account-chevron { width: 7px; height: 7px; margin: -3px 2px 0 2px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); transition: transform .15s ease; }
  .account-trigger[aria-expanded="true"] .account-chevron { margin-top: 3px; transform: rotate(225deg); }
  .account-popover { position: absolute; z-index: 10; top: calc(100% + 8px); right: 0; min-width: 190px; padding: 5px; border: 1px solid var(--rule); background: var(--paper-raised); box-shadow: 3px 3px 0 rgba(0, 0, 0, .16); }
  .account-popover[hidden] { display: none; }
  .account-action { display: block; width: 100%; padding: 9px 11px; border: 0; background: transparent; color: var(--ink); text-align: left; text-decoration: none; font: inherit; font-size: var(--text-sm); font-weight: 600; cursor: pointer; }
  .account-action:hover { background: var(--paper-sunken); }
  .account-logout { margin: 0; }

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

  .toolbar { display: block; position: sticky; top: 0; z-index: 20; margin: var(--space-4) auto 0; padding: 10px 0 0; background: var(--paper); }
  .library-searchrow { display: flex; align-items: stretch; gap: 8px; }
  .library-searchfield { position: relative; display: flex; align-items: center; flex: 1 1 auto; min-width: 0; }
  .library-searchfield .library-ico { position: absolute; left: 11px; width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; color: var(--ink-faint); pointer-events: none; }
  .library-searchfield input { width: 100%; min-width: 0; height: 44px; padding: 9px 64px 9px 37px; border: 1px solid var(--rule-soft); background: var(--paper-raised); color: var(--ink); font: inherit; font-size: var(--text-sm); }
  .library-searchfield input:hover { border-color: var(--rule); }
  .library-searchfield input:focus { outline: 2px solid var(--accent); outline-offset: -1px; border-color: var(--accent); }
  .library-searchfield input::-webkit-search-cancel-button { display: none; }
  .library-kbd { position: absolute; right: 9px; display: inline-grid; place-items: center; min-width: 20px; height: 20px; padding: 0 5px; border: 1px solid var(--rule-soft); border-bottom-width: 2px; background: var(--paper); color: var(--ink-muted); font: 600 11px var(--sans); pointer-events: none; }
  .library-clear { position: absolute; right: 6px; display: none; place-items: center; width: 28px; height: 28px; border: 0; background: transparent; color: var(--ink-muted); font-size: 20px; cursor: pointer; }
  .library-searchfield.has-text .library-clear { display: grid; }
  .library-searchfield.has-text .library-kbd { display: none; }
  .library-filterbtn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 44px; padding: 0 12px; border: 1px solid var(--rule-soft); background: var(--paper-raised); color: var(--ink); font: inherit; font-size: var(--text-sm); font-weight: 700; cursor: pointer; }
  .library-filterbtn:hover { border-color: var(--rule); }
  .library-filterbtn.on { background: var(--ink); color: var(--paper); border-color: var(--ink); }
  .library-filterbtn .library-ico { width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .library-badge { display: inline-grid; place-items: center; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; background: var(--accent); color: var(--on-accent); font-size: 11px; font-weight: 800; }
  .library-filterbar { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--rule-soft); flex-wrap: wrap; }
  .library-filterbar .spacer { flex: 1; }
  .library-chip { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px 0 12px; border: 1px solid var(--rule); background: var(--paper-raised); color: var(--ink); font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
  .library-chip .x { color: var(--ink-muted); font-size: 16px; }
  .library-clearall { border: 0; background: transparent; color: var(--accent); font: inherit; font-size: 13px; font-weight: 700; padding: 4px; cursor: pointer; }
  .library-status { color: var(--ink-muted); font-size: var(--text-sm); font-weight: 600; white-space: nowrap; }
  .library-mark { background: color-mix(in srgb, var(--accent) 24%, transparent); color: inherit; padding: 0 1px; box-shadow: inset 0 -2px 0 var(--accent); }
  .library-snippet { margin: var(--space-2) 0 0; padding-left: 10px; border-left: 2px solid var(--accent); color: var(--ink-muted); font-family: var(--serif); font-size: var(--text-sm); line-height: 1.5; }
  .library-snippet .library-where { font-family: var(--sans); font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--ink-faint); margin-right: 6px; }
  .library-filter-scrim { position: fixed; inset: 0; z-index: 60; background: rgba(22,21,15,.45); display: flex; align-items: flex-end; justify-content: center; }
  .library-filter-sheet { width: 100%; background: var(--paper-raised); border-top: 2px solid var(--rule); padding: 8px 16px max(16px, env(safe-area-inset-bottom)); max-height: 88vh; overflow: auto; }
  .library-filter-sheet .grab { width: 40px; height: 4px; background: var(--rule-soft); border-radius: 2px; margin: 4px auto 10px; }
  .library-filter-panel { font-family: var(--sans); }
  .library-filter-panel h3 { margin: 0 0 6px; font-size: var(--text-lg); font-weight: 800; display: flex; justify-content: space-between; align-items: center; }
  .library-filter-panel h4 { margin: 16px 0 8px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--ink-faint); }
  .library-filter-close { border: 0; background: transparent; color: var(--ink); font-size: 22px; cursor: pointer; }
  .library-seg { display: flex; padding: 3px; border: 1px solid var(--rule-soft); background: var(--paper-sunken); border-radius: 999px; }
  .library-seg button { flex: 1; border: 0; background: transparent; padding: 6px 14px; border-radius: 999px; font: inherit; font-size: var(--text-sm); font-weight: 700; color: var(--ink-muted); display: inline-flex; gap: 6px; align-items: center; justify-content: center; cursor: pointer; }
  .library-seg button[aria-pressed="true"] { background: var(--paper-raised); color: var(--ink); box-shadow: 0 1px 0 rgba(0,0,0,.08), 0 0 0 1px var(--rule-soft); }
  .library-seg .n, .library-sourcepill .n { font-weight: 600; color: var(--ink-faint); font-variant-numeric: tabular-nums; }
  .library-sources { display: flex; flex-wrap: wrap; gap: 8px; }
  .library-sourcepill { display: inline-flex; align-items: center; gap: 6px; height: 38px; padding: 0 14px; border: 1px solid var(--rule-soft); background: var(--paper-raised); border-radius: 999px; font: inherit; font-size: var(--text-sm); font-weight: 700; cursor: pointer; }
  .library-sourcepill.on { background: var(--ink); color: var(--paper); border-color: var(--ink); }
  .library-sourcepill.on .n { color: var(--paper); opacity: .75; }
  .library-sortlist { border-top: 1px solid var(--rule-soft); }
  .library-sortlist button { display: flex; width: 100%; justify-content: space-between; border: 0; border-bottom: 1px solid var(--rule-soft); background: transparent; padding: 12px 2px; font: inherit; font-size: var(--text-md); font-weight: 600; cursor: pointer; color: var(--ink); }
  .library-sortlist button[aria-checked="true"] { font-weight: 800; }
  .library-sortlist button[aria-checked="true"]::after { content: "✓"; color: var(--accent); }
  .library-filter-foot { display: flex; gap: 10px; margin-top: 18px; }
  .library-filter-foot button { flex: 1; padding: 12px; font: inherit; font-weight: 800; font-size: var(--text-sm); border: 1px solid var(--ink); cursor: pointer; }
  .library-filter-foot .primary { background: var(--ink); color: var(--paper); }
  .library-filter-foot .secondary { background: transparent; color: var(--ink); }
  .library-filter-pop { position: absolute; right: 0; top: calc(100% + 4px); z-index: 50; width: min(380px, 100%); background: var(--paper-raised); border: 1px solid var(--rule); box-shadow: 3px 3px 0 rgba(0,0,0,.14); padding: 4px 16px 16px; }
  .library-filter-pop .grab { display: none; }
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
  #resume-following {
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
  #resume-following[hidden] { display: none; }

  .empty { padding: var(--space-5) 0; color: var(--ink-muted); font-size: var(--text-lg); }
  .empty-title { margin: 0; color: var(--ink); font-size: var(--text-xl); font-weight: 800; letter-spacing: -.02em; }
  .empty-note { margin: var(--space-2) 0 0; }
  .admin-grid { display: grid; gap: 0; margin: var(--space-4) auto var(--space-6); border-top: 2px solid var(--rule); }
  .admin-row { display: grid; grid-template-columns: 190px 1fr; gap: var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--rule-soft); align-items: center; }
  .admin-label { font-size: var(--text-sm); font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--ink-muted); }
  .admin-value { font-weight: 600; }

  @media (max-width: 760px) {
    .item { grid-template-columns: 1fr; }
    .item > .thumb { grid-column: 1; grid-row: 1; height: auto; min-height: 0; aspect-ratio: 16 / 10; }
    .item-body { grid-column: 1; grid-row: 2; padding: var(--space-3); }
    .card-player-footer { grid-column: 1; grid-row: 3; grid-template-columns: 1fr; gap: var(--space-3); padding: var(--space-3); }
    .toolbar { align-items: stretch; }
    .select, .search { width: 100%; }
    .library-filterbtn-label { display: none; }
    .library-filterbtn { width: 44px; padding: 0; }
    .library-searchfield input { font-size: 16px; }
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

export function renderReaderHtml(user?: ApplicationUser, identitySettingsUrl?: string, isAdmin = Boolean(user?.groups.includes("pirate-radio-admins"))): string {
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
  ${renderChrome("library", user, identitySettingsUrl, isAdmin)}
  <section class="toolbar wrap" aria-label="Library controls">
    <div class="library-searchrow">
      <div class="library-searchfield" id="library-searchfield">
        <svg class="library-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/></svg>
        <input id="library-search" type="search" placeholder="Search titles, authors, article text" aria-label="Search articles" autocomplete="off" enterkeyhint="search">
        <span class="library-kbd" aria-hidden="true">/</span>
        <button class="library-clear" type="button" aria-label="Clear search">×</button>
      </div>
      <button type="button" id="library-filter-open" class="library-filterbtn" aria-haspopup="dialog" aria-expanded="false" aria-controls="library-filter-panel">
        <svg class="library-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>
        <span class="library-filterbtn-label">Filters</span>
      </button>
    </div>
    <div class="library-filterbar" id="library-filterbar"></div>
  </section>
  ${add.activity}
  <main id="library" class="library wrap">Loading...</main>
  <script>
    const root = document.getElementById("library");
    const searchInput = document.getElementById("library-search");
    const searchField = document.getElementById("library-searchfield");
    const filterOpen = document.getElementById("library-filter-open");
    const filterBar = document.getElementById("library-filterbar");
    const toolbar = document.querySelector(".toolbar");
    let libraryItems = [];
    let libraryPlayers = [];
    let progressBySlug = {};
    let libraryTexts = {};
    let libraryTextRequest = null;
    let filterPanel = null;
    let filterReturnFocus = null;

    function text(value) {
      return value == null ? "" : String(value);
    }

    ${renderMediaPlayerClient(user?.id)}
    ${librarySearchClientSource()}
    let filterState = parseLibraryFilterUrl(window.location.search);

    function sourceName(item) {
      return librarySourceName(item);
    }

    function localImageUrl(value) {
      return typeof value === "string" && value.indexOf("/images/") === 0 ? value : "";
    }

    ${libraryCardImageUrl.toString()}

    function rememberFilterState() {
      const url = new URL(window.location.href);
      url.search = libraryFilterSearchParams(filterState).toString();
      history.replaceState(null, "", url);
    }

    function setFilterState(patch) {
      filterState = Object.assign({}, filterState, patch);
      rememberFilterState();
      renderLibrary();
      if (filterPanel) renderFilterPanel();
    }

    function currentHits() {
      if (!filterState.q.trim()) return null;
      return rankLibrarySearch(libraryItems, filterState.q, libraryTexts);
    }

    function visibleLibraryItems() {
      const hits = currentHits();
      const filtered = filterLibraryItems(libraryItems, filterState, progressBySlug);
      const matched = hits ? filtered.filter((item) => hits.some((hit) => hit.slug === item.slug)) : filtered;
      return { hits, items: sortLibraryItems(matched, filterState.sort, hits) };
    }

    function destroyLibraryPlayers() {
      for (const mounted of libraryPlayers) {
        mounted.destroy();
      }
      libraryPlayers = [];
    }

    function sortLabel(sort, hits) {
      if (sort === "published-desc") return "Article date";
      if (sort === "title-asc") return "Title";
      return hits ? "Best match" : "Newest conversion";
    }

    function renderFilterBar(hits, count) {
      const active = libraryFilterActiveCount(filterState);
      filterOpen.classList.toggle("on", active > 0);
      filterOpen.innerHTML = '<svg class="library-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg><span class="library-filterbtn-label">Filters</span>' + (active ? ' <span class="library-badge">' + active + "</span>" : "");
      const chips = [];
      if (filterState.unread) chips.push('<button type="button" class="library-chip" data-clear="unread">Unread <span class="x">×</span></button>');
      if (filterState.source) chips.push('<button type="button" class="library-chip" data-clear="source">' + escapeLibraryHtml(filterState.source) + ' <span class="x">×</span></button>');
      if (filterState.sort !== "generated-desc") chips.push('<button type="button" class="library-chip" data-clear="sort">' + escapeLibraryHtml(sortLabel(filterState.sort, hits)) + ' <span class="x">×</span></button>');
      const status = hits
        ? count + (count === 1 ? " result" : " results") + ' for "' + escapeLibraryHtml(filterState.q) + '"'
        : count + (count === 1 ? " article" : " articles");
      filterBar.innerHTML = chips.join("") + (active > 1 ? '<button type="button" class="library-clearall" id="library-clear-all">Clear all</button>' : "") + '<span class="spacer"></span><span class="library-status">' + status + "</span>";
      filterBar.querySelectorAll("[data-clear]").forEach((button) => {
        button.addEventListener("click", () => {
          const key = button.getAttribute("data-clear");
          if (key === "unread") setFilterState({ unread: false });
          else if (key === "source") setFilterState({ source: "" });
          else setFilterState({ sort: "generated-desc" });
        });
      });
      const clearAll = document.getElementById("library-clear-all");
      if (clearAll) clearAll.addEventListener("click", () => setFilterState({ unread: false, source: "", sort: "generated-desc" }));
    }

    function renderLibrary() {
      destroyLibraryPlayers();
      root.textContent = "";
      searchField.classList.toggle("has-text", Boolean(searchInput.value));
      const visible = visibleLibraryItems();
      renderFilterBar(visible.hits, visible.items.length);
      if (visible.items.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty";
        if (libraryItems.length === 0) {
          empty.textContent = "No audio yet.";
        } else if (visible.hits) {
          const title = document.createElement("p");
          title.className = "empty-title";
          title.textContent = 'No matches for "' + filterState.q + '"' + (filterState.source || filterState.unread ? " with these filters" : "") + ".";
          const note = document.createElement("p");
          note.className = "empty-note";
          note.textContent = "Try a shorter word, or clear a filter.";
          empty.append(title, note);
        } else if (filterState.unread && filterState.source) {
          empty.textContent = "No unread articles for this source.";
        } else if (filterState.unread) {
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
      const hitBySlug = visible.hits ? new Map(visible.hits.map((hit) => [hit.slug, hit])) : null;
      for (const item of visible.items) {
        renderLibraryItem(item, hitBySlug ? hitBySlug.get(item.slug) : null);
      }
    }

    function renderLibraryItem(item, hit) {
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
      if (hit) headingLink.innerHTML = highlightLibraryHtml(item.title, hit.terms);
      else headingLink.textContent = item.title;
      if (isLibraryUnread(item.slug, progressBySlug)) {
        const mark = document.createElement("span");
        mark.className = "unread-mark";
        mark.setAttribute("aria-hidden", "true");
        heading.append(mark);
        headingLink.setAttribute("aria-label", "Unread " + item.title);
      }
      heading.append(headingLink);
      const meta = document.createElement("div");
      meta.className = "meta";
      const metaText = [sourceName(item), item.author ? "By " + item.author : "", item.publishedAt, item.wordCount ? item.wordCount + " words" : ""].filter(Boolean).join(" - ");
      if (hit) meta.innerHTML = highlightLibraryHtml(metaText, hit.terms);
      else meta.textContent = metaText;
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
      if (hit && hit.bodyMatch) {
        const snippet = librarySearchSnippet(libraryTexts[item.slug] || "", hit.terms);
        if (snippet) {
          const note = document.createElement("p");
          note.className = "library-snippet";
          note.innerHTML = '<span class="library-where">In article</span>' + snippet;
          content.append(note);
        }
      }
      if (image) section.append(image, content, footer);
      else section.append(content, footer);
      root.append(section);
    }

    function poolForCounts(ignore) {
      const hits = currentHits();
      return libraryItems.filter((item) => {
        if (hits && !hits.some((hit) => hit.slug === item.slug)) return false;
        if (!ignore.source && filterState.source && sourceName(item) !== filterState.source) return false;
        if (!ignore.unread && filterState.unread && !isLibraryUnread(item.slug, progressBySlug)) return false;
        return true;
      });
    }

    function renderFilterPanel() {
      if (!filterPanel) return;
      const body = filterPanel.querySelector(".library-filter-body");
      const hits = currentHits();
      const unreadCount = poolForCounts({ unread: true }).filter((item) => isLibraryUnread(item.slug, progressBySlug)).length;
      const sourcePool = poolForCounts({ source: true });
      const sources = Array.from(new Set(libraryItems.map(sourceName))).sort((left, right) => left.localeCompare(right));
      const count = visibleLibraryItems().items.length;
      const sorts = [
        ["generated-desc", hits ? "Best match" : "Newest conversion"],
        ["published-desc", "Article date"],
        ["title-asc", "Title"],
      ];
      body.innerHTML = '<h3>Filter &amp; sort<button type="button" class="library-filter-close" data-close aria-label="Close">×</button></h3>' +
        '<h4>Show</h4><div class="library-seg" role="group" aria-label="Reading state"><button type="button" data-unread="0" aria-pressed="' + (!filterState.unread) + '">All articles</button><button type="button" data-unread="1" aria-pressed="' + filterState.unread + '">Unread <span class="n">' + unreadCount + "</span></button></div>" +
        '<h4>Source</h4><div class="library-sources"><button type="button" class="library-sourcepill' + (!filterState.source ? " on" : "") + '" data-source="">All <span class="n">' + sourcePool.length + "</span></button>" +
        sources.map((source) => '<button type="button" class="library-sourcepill' + (filterState.source === source ? " on" : "") + '" data-source="' + escapeLibraryHtml(source) + '">' + escapeLibraryHtml(source) + ' <span class="n">' + sourcePool.filter((item) => sourceName(item) === source).length + "</span></button>").join("") +
        '</div><h4>Sort by</h4><div class="library-sortlist">' + sorts.map(([value, label]) => '<button type="button" data-sort="' + value + '" aria-checked="' + (filterState.sort === value) + '">' + label + "</button>").join("") +
        '</div><div class="library-filter-foot"><button type="button" class="secondary" data-reset>Reset</button><button type="button" class="primary" data-close>Show ' + count + (count === 1 ? " article" : " articles") + "</button></div>";
      body.querySelectorAll("[data-unread]").forEach((button) => button.addEventListener("click", () => setFilterState({ unread: button.getAttribute("data-unread") === "1" })));
      body.querySelectorAll("[data-source]").forEach((button) => button.addEventListener("click", () => setFilterState({ source: button.getAttribute("data-source") || "" })));
      body.querySelectorAll("[data-sort]").forEach((button) => button.addEventListener("click", () => setFilterState({ sort: button.getAttribute("data-sort") })));
      body.querySelector("[data-reset]").addEventListener("click", () => setFilterState({ unread: false, source: "", sort: "generated-desc" }));
      body.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", closeFilterPanel));
    }

    function filterFocusable() {
      if (!filterPanel) return [];
      return Array.from(filterPanel.querySelectorAll("button")).filter((button) => !button.disabled);
    }

    function closeFilterPanel() {
      if (!filterPanel) return;
      filterPanel.remove();
      filterPanel = null;
      filterOpen.setAttribute("aria-expanded", "false");
      if (filterReturnFocus && typeof filterReturnFocus.focus === "function") filterReturnFocus.focus();
      filterReturnFocus = null;
    }

    function openFilterPanel() {
      if (filterPanel) {
        closeFilterPanel();
        return;
      }
      filterReturnFocus = document.activeElement;
      const mobile = window.matchMedia("(max-width: 760px)").matches;
      filterPanel = document.createElement("div");
      if (mobile) {
        filterPanel.className = "library-filter-scrim";
        filterPanel.innerHTML = '<div class="library-filter-sheet library-filter-panel" id="library-filter-panel" role="dialog" aria-modal="true" aria-labelledby="library-filter-title"><div class="grab"></div><div class="library-filter-body"></div></div>';
        filterPanel.addEventListener("click", (event) => { if (event.target === filterPanel) closeFilterPanel(); });
        document.body.append(filterPanel);
      } else {
        filterPanel.className = "library-filter-pop library-filter-panel";
        filterPanel.id = "library-filter-panel";
        filterPanel.setAttribute("role", "dialog");
        filterPanel.setAttribute("aria-modal", "true");
        filterPanel.innerHTML = '<div class="library-filter-body"></div>';
        toolbar.append(filterPanel);
      }
      const dialog = document.getElementById("library-filter-panel");
      if (dialog) dialog.setAttribute("aria-labelledby", "library-filter-title");
      filterOpen.setAttribute("aria-expanded", "true");
      renderFilterPanel();
      const heading = filterPanel.querySelector("h3");
      if (heading) heading.id = "library-filter-title";
      const first = filterFocusable()[0];
      if (first) first.focus();
    }

    async function ensureLibraryTexts() {
      if (libraryTextRequest) return libraryTextRequest;
      libraryTextRequest = fetch("/library-text.json").then(async (response) => {
        if (!response.ok) throw new Error("Could not load article text");
        const document = await response.json();
        libraryTexts = document && document.items && typeof document.items === "object" ? document.items : {};
        if (filterState.q.trim()) renderLibrary();
      }).catch(() => {
        libraryTextRequest = null;
      });
      return libraryTextRequest;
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
      searchInput.value = filterState.q;
      renderLibrary();
      if (filterState.q.trim()) ensureLibraryTexts();
    }

    searchInput.addEventListener("focus", () => { ensureLibraryTexts(); });
    searchInput.addEventListener("input", () => {
      setFilterState({ q: searchInput.value });
    });
    searchField.querySelector(".library-clear").addEventListener("click", () => {
      searchInput.value = "";
      setFilterState({ q: "" });
      searchInput.focus();
    });
    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        searchInput.value = "";
        setFilterState({ q: "" });
        searchInput.blur();
      }
    });
    filterOpen.addEventListener("click", openFilterPanel);
    document.addEventListener("keydown", (event) => {
      if (filterPanel) {
        if (event.key === "Escape") {
          event.preventDefault();
          closeFilterPanel();
          return;
        }
        if (event.key === "Tab") {
          const nodes = filterFocusable();
          if (!nodes.length) return;
          const first = nodes[0];
          const last = nodes[nodes.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
        return;
      }
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchInput.focus();
      }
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
  ${renderChrome("library", identity.user, identity.identitySettingsUrl, Boolean(identity.isAdmin))}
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
    ${item.hasAlignment && item.alignmentUrl ? `<button type="button" id="resume-following" hidden>Resume following</button>` : ""}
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

export function renderAdminHtml(user?: ApplicationUser, identitySettingsUrl?: string, isAdmin = Boolean(user?.groups.includes("pirate-radio-admins"))): string {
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
  ${renderChrome("admin", user, identitySettingsUrl, isAdmin)}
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

function renderChrome(activePage: ActivePage, user?: ApplicationUser, identitySettingsUrl?: string, isAdmin = false): string {
  const brandClass = activePage === "library" ? "brandlink active" : "brandlink";
  const adminItem = user && isAdmin
    ? `<a class="account-action" role="menuitem" href="/admin"${activePage === "admin" ? ` aria-current="page"` : ""}>Admin</a>`
    : "";
  const account = user ? `<div class="account-menu" id="account-menu">
    <button type="button" class="account-trigger" id="account-trigger" aria-haspopup="menu" aria-expanded="false" aria-controls="account-menu-list" aria-label="Account menu for ${escapeAttribute(user.username)}"><span class="account-avatar" aria-hidden="true">${escapeHtml(user.username.slice(0, 1).toUpperCase())}</span><span>${escapeHtml(user.username)}</span><span class="account-chevron" aria-hidden="true"></span></button>
    <div class="account-popover" id="account-menu-list" role="menu" hidden>
      ${adminItem}
      ${identitySettingsUrl ? `<a class="account-action" role="menuitem" href="${escapeAttribute(identitySettingsUrl)}">Edit profile</a>` : ""}
      <form class="account-logout" method="post" action="/auth/logout"><button class="account-action" role="menuitem" type="submit">Log out</button></form>
    </div>
  </div>` : `<span class="chrome-note">AI-generated audio</span>`;
  const accountScript = user ? `<script>
    const accountMenu = document.getElementById("account-menu");
    const accountTrigger = document.getElementById("account-trigger");
    const accountList = document.getElementById("account-menu-list");
    function setAccountMenu(open) {
      accountList.hidden = !open;
      accountTrigger.setAttribute("aria-expanded", open ? "true" : "false");
    }
    accountTrigger.addEventListener("click", () => {
      setAccountMenu(accountList.hidden);
    });
    document.addEventListener("click", (event) => {
      if (!accountList.hidden && !accountMenu.contains(event.target)) setAccountMenu(false);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !accountList.hidden) {
        setAccountMenu(false);
        accountTrigger.focus();
      }
    });
  </script>` : "";
  return `<header class="masthead">
    <div class="masthead-inner wrap"><a class="${brandClass}" href="/" aria-label="Pirate Radio home"><span class="mark">PR</span><span class="wordmark">Pirate Radio</span></a>${account}</div>
  </header>${accountScript}`;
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
    ${readAlongScrollBrowserSource}
    const articleShell = document.querySelector(".article-shell");
    const resumeFollowing = document.getElementById("resume-following");
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let alignmentWords = [];
    let domWords = [];
    let timedToDom = [];
    let frame = 0;
    let followAudio = true;
    let programmaticScroll = false;
    let programmaticTimer = 0;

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
      if (followAudio) followActiveWord(current[0]);
    }

    function viewportMetrics() {
      const view = window.visualViewport;
      return {
        height: view?.height ?? window.innerHeight,
        offsetTop: view?.offsetTop ?? 0,
      };
    }

    function maxScrollY() {
      const height = viewportMetrics().height;
      return Math.max(0, document.documentElement.scrollHeight - height);
    }

    function markProgrammaticScroll() {
      programmaticScroll = true;
      window.clearTimeout(programmaticTimer);
      programmaticTimer = window.setTimeout(() => {
        programmaticScroll = false;
      }, reduceMotion.matches ? 80 : 900);
    }

    function followActiveWord(word, force) {
      if (!word) return;
      if (programmaticScroll && !force) return;
      const view = viewportMetrics();
      const box = word.getBoundingClientRect();
      const elementCenter = (box.top + box.bottom) / 2 - view.offsetTop;
      const nextTop = followScrollTarget({
        elementCenter,
        viewportHeight: view.height,
        scrollY: window.scrollY,
        maxScrollY: maxScrollY(),
      });
      if (nextTop === null && !force) return;
      const target = nextTop === null
        ? Math.max(0, Math.min(maxScrollY(), window.scrollY + elementCenter - view.height * FOLLOW_TARGET_RATIO))
        : nextTop;
      if (Math.abs(window.scrollY - target) < 1) return;
      markProgrammaticScroll();
      window.scrollTo({ top: target, behavior: reduceMotion.matches ? "auto" : "smooth" });
    }

    function stopTracking() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      clearReadAlong();
      if (resumeFollowing) resumeFollowing.hidden = true;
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
      if (resumeFollowing) resumeFollowing.hidden = true;
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    }

    function pauseFollow() {
      if (audio.paused || audio.ended || !alignmentWords.length) return;
      followAudio = false;
      if (resumeFollowing) resumeFollowing.hidden = false;
    }

    function activatesFocusedControl(target) {
      if (!target || typeof target.closest !== "function") return false;
      return Boolean(target.closest("button, a[href], input, select, textarea, summary, [role='button'], [role='menuitem'], [role='link'], [contenteditable=''], [contenteditable='true']"));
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
      if (!programmaticScroll) pauseFollow();
    }, { passive: true });
    window.addEventListener("keydown", (event) => {
      if (event.key === " " && activatesFocusedControl(event.target)) return;
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) pauseFollow();
    });
    window.addEventListener("scrollend", () => {
      programmaticScroll = false;
    });
    window.visualViewport?.addEventListener("resize", () => {
      if (followAudio) followActiveWord(document.querySelector(".word.current"), false);
    });
    resumeFollowing?.addEventListener("click", () => {
      followAudio = true;
      if (resumeFollowing) resumeFollowing.hidden = true;
      followActiveWord(document.querySelector(".word.current"), true);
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
