
(() => {
  const OPT = window.__EB_OPT__;
  const LIB = window.__EB_LIB__ || {};
  const PROG = window.__EB_PROG__ || {};
  const path = location.pathname;
  const isArticle = path.startsWith("/article/");
  const slug = isArticle ? decodeURIComponent(path.slice("/article/".length)) : "";
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

  const style = document.createElement("style");
  style.id = "eb-style";
  style.textContent = window.__EB_CSS__ || "";
  document.head.append(style);
  document.documentElement.dataset.eb = OPT;

  function fmtDate(v) {
    const t = Date.parse(v || "");
    if (!Number.isFinite(t)) return "";
    const d = new Date(t);
    return MONTHS[d.getUTCMonth()] + " " + d.getUTCDate();
  }
  function mins(sec) { return sec ? Math.max(1, Math.round(sec / 60)) + " min" : ""; }
  function clock(sec) { sec = Math.max(0, Math.floor(sec || 0)); return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0"); }
  function slugOf(href) { const m = /\/article\/([^?#]+)/.exec(href || ""); return m ? decodeURIComponent(m[1]) : ""; }

  const ICON = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.6v14H7zm6.4 0H17v14h-3.6z" fill="currentColor"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.2 4.6a7.6 7.6 0 1 1-6.5 4.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M4.2 3.6v5.1h5.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><text x="12.2" y="15.6" font-size="6.6" text-anchor="middle" font-weight="700" fill="currentColor" font-family="Inter, sans-serif">10</text></svg>',
    fwd: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.8 4.6a7.6 7.6 0 1 0 6.5 4.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M19.8 3.6v5.1h-5.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><text x="11.8" y="15.6" font-size="6.6" text-anchor="middle" font-weight="700" fill="currentColor" font-family="Inter, sans-serif">10</text></svg>',
    more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></svg>',
    download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10m0 0l-4-4m4 4l4-4M5 19h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  // ---------- library ----------
  function progressOf(s) {
    const p = PROG[s];
    const it = LIB[s];
    const dur = (p && p.durationSeconds) || (it && it.durationSeconds) || 0;
    const pos = p ? p.positionSeconds || 0 : 0;
    if (!dur || pos <= 0) return { state: "new", frac: 0, left: dur };
    if (p.completedAt || pos / dur >= 0.95) return { state: "done", frac: 1, left: 0 };
    return { state: "going", frac: pos / dur, left: dur - pos };
  }

  function decorateLibrary() {
    document.querySelectorAll("#library .item").forEach((item) => {
      if (item.dataset.ebDone) return;
      item.dataset.ebDone = "1";
      const link = item.querySelector(".item-body h2 a");
      const s = slugOf(link && link.getAttribute("href"));
      const it = LIB[s] || {};
      item.dataset.slug = s;
      const meta = item.querySelector(".meta");
      const src = it.sourceName || "";
      const date = fmtDate(it.publishedAt) || fmtDate(it.generatedAt);
      const pr = progressOf(s);
      if (meta) {
        const bits = [src, it.author ? "By " + it.author : "", date].filter(Boolean);
        meta.dataset.orig = meta.textContent;
        meta.innerHTML = '<span class="eb-src" data-src="' + src.replace(/"/g, "") + '">' + src + "</span>" +
          bits.slice(1).map((b) => '<span class="eb-dot">·</span><span>' + b + "</span>").join("") +
          '<span class="eb-dot">·</span><span class="eb-len">' + mins(it.durationSeconds) + "</span>";
      }
      const status = document.createElement("div");
      status.className = "eb-status eb-" + pr.state;
      if (pr.state === "going") status.innerHTML = '<span class="eb-track"><i style="width:' + Math.round(pr.frac * 100) + '%"></i></span><span>' + Math.max(1, Math.round(pr.left / 60)) + " min left</span>";
      else if (pr.state === "done") status.innerHTML = '<span class="eb-done">' + ICON.check + "Finished</span>";
      else status.innerHTML = '<span class="eb-new">Unread</span>';
      const body = item.querySelector(".item-body");
      if (body) body.append(status);
      item.dataset.state = pr.state;
    });
  }

  // ---------- custom players ----------
  function audioOf(container) {
    // Shikwasa keeps its audio element off-DOM; find it through the page's own players if exposed.
    return container.__ebAudio || null;
  }

  function buildPlayer(host, s, kind) {
    const it = LIB[s] || {};
    const dur = it.durationSeconds || 0;
    const pr = progressOf(s);
    const el = document.createElement("div");
    el.className = "eb-player eb-player-" + kind;
    el.dataset.slug = s;
    const start = pr.state === "going" ? (PROG[s].positionSeconds || 0) : 0;
    el.innerHTML =
      '<div class="eb-seek"><span class="eb-t eb-now">' + clock(start) + '</span><span class="eb-bar"><i style="width:' + (dur ? (start / dur) * 100 : 0) + '%"></i><b style="left:' + (dur ? (start / dur) * 100 : 0) + '%"></b></span><span class="eb-t eb-dur">' + (kind === "dock" || kind === "night" ? "-" + clock(dur - start) : clock(dur)) + "</span></div>" +
      '<div class="eb-ctrls">' +
        '<button type="button" class="eb-speed">1×</button>' +
        '<button type="button" class="eb-skip" data-skip="-10" aria-label="Back 10 seconds">' + ICON.back + "</button>" +
        '<button type="button" class="eb-play" aria-label="Play">' + ICON.play + "</button>" +
        '<button type="button" class="eb-skip" data-skip="10" aria-label="Forward 10 seconds">' + ICON.fwd + "</button>" +
        '<button type="button" class="eb-more" aria-label="More">' + ICON.more + "</button>" +
      "</div>" +
      (kind === "dock" || kind === "night" ? '<div class="eb-dock-meta"><img alt="" src="' + (it.imageUrl || "") + '"><span><b>' + (it.title || "") + "</b><small>" + (it.sourceName || "") + (it.author ? " · " + it.author : "") + "</small></span></div>" : "");
    host.append(el);
    return el;
  }

  function decorateArticle() {
    const it = LIB[slug] || {};
    const hero = document.querySelector(".article-hero");
    const metas = document.querySelectorAll(".article-meta");
    if (hero && !document.querySelector(".eb-byline")) {
      const by = document.createElement("div");
      by.className = "eb-byline";
      const date = fmtDate(it.publishedAt);
      by.innerHTML = (it.author ? "<span>By " + it.author + "</span>" : "") + (date ? '<span class="eb-dot">·</span><span>' + date + ", 2026</span>" : "") + '<span class="eb-dot">·</span><span>' + mins(it.durationSeconds) + " listen</span>";
      hero.append(by);
    }
    const panel = document.querySelector(".player-panel");
    if (panel && !panel.querySelector(".eb-player")) {
      const orig = panel.querySelector(".media-player");
      if (orig) orig.classList.add("eb-orig-player");
      buildPlayer(panel, slug, OPT === "d" ? "night" : OPT === "c" ? "dock" : "inline");
    }
  }

  // simulated playback for custom players
  const players = [];
  function tickPlayers() {
    const now = performance.now();
    players.forEach((p) => {
      if (!p.playing) return;
      const dt = (now - p.last) / 1000;
      p.last = now;
      p.t = Math.min(p.dur, p.t + dt);
      paintPlayer(p);
      if (p.onTime) p.onTime(p.t);
    });
    requestAnimationFrame(tickPlayers);
  }
  function paintPlayer(p) {
    const f = p.dur ? p.t / p.dur : 0;
    p.el.querySelector(".eb-bar i").style.width = f * 100 + "%";
    p.el.querySelector(".eb-bar b").style.left = f * 100 + "%";
    p.el.querySelector(".eb-now").textContent = clock(p.t);
    const durEl = p.el.querySelector(".eb-dur");
    if (durEl.textContent.startsWith("-")) durEl.textContent = "-" + clock(p.dur - p.t);
  }
  function setPlaying(p, on) {
    players.forEach((q) => { if (q !== p && q.playing) setPlaying(q, false); });
    p.playing = on;
    p.last = performance.now();
    p.el.classList.toggle("playing", on);
    p.el.querySelector(".eb-play").innerHTML = on ? ICON.pause : ICON.play;
    if (p.onPlay) p.onPlay(on);
  }
  function wirePlayer(el, s, hooks) {
    const it = LIB[s] || {};
    const pr = progressOf(s);
    const p = { el, slug: s, dur: it.durationSeconds || 1, t: pr.state === "going" ? PROG[s].positionSeconds || 0 : 0, playing: false, last: 0, ...(hooks || {}) };
    players.push(p);
    el.querySelector(".eb-play").addEventListener("click", () => setPlaying(p, !p.playing));
    el.querySelectorAll(".eb-skip").forEach((b) => b.addEventListener("click", () => { p.t = Math.max(0, Math.min(p.dur, p.t + Number(b.dataset.skip))); paintPlayer(p); if (p.onTime) p.onTime(p.t); }));
    const bar = el.querySelector(".eb-bar");
    bar.addEventListener("click", (e) => { const r = bar.getBoundingClientRect(); p.t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * p.dur; paintPlayer(p); if (p.onTime) p.onTime(p.t); });
    return p;
  }

  // read-along simulation on the article page
  function readAlong() {
    const words = Array.from(document.querySelectorAll(".article-hero h1 .word, #story-body .word"));
    if (!words.length) return null;
    let sentence = 0, lastBlock = null;
    words.forEach((w) => {
      const block = w.closest("h1, h2, h3, p, blockquote, li");
      if (block !== lastBlock) { if (lastBlock) sentence += 1; lastBlock = block; }
      w.dataset.ebs = String(sentence);
      if (/[.!?]["')\]]*$/.test((w.textContent || "").trim())) sentence += 1;
    });
    const weights = words.map((w) => (w.textContent || "").length + 1.2);
    const total = weights.reduce((a, b) => a + b, 0);
    const cum = [];
    let acc = 0;
    weights.forEach((w) => { acc += w; cum.push(acc / total); });
    const shell = document.querySelector(".article-shell");
    let lastIdx = -1;
    return {
      words,
      paint(frac) {
        let idx = cum.findIndex((c) => frac <= c);
        if (idx < 0) idx = words.length - 1;
        if (idx === lastIdx) return words[idx];
        lastIdx = idx;
        words.forEach((w) => w.classList.remove("current", "spoken", "eb-said"));
        const s = words[idx].dataset.ebs;
        words.forEach((w, i) => {
          if (w.dataset.ebs === s) w.classList.add("spoken");
          if (i < idx && w.dataset.ebs !== s) w.classList.add("eb-said");
        });
        words[idx].classList.add("current");
        return words[idx];
      },
      start() { shell.classList.add("read-along"); },
      index: () => lastIdx,
    };
  }

  function run() {
    if (!isArticle) decorateLibrary(); else decorateArticle();
    window.__ebReady = true;
  }
  const mo = new MutationObserver(() => { if (!isArticle && document.querySelector("#library .item:not([data-eb-done])")) { decorateLibrary(); if (window.__ebLibHook) window.__ebLibHook(); } });
  mo.observe(document, { childList: true, subtree: true });
  window.__eb = { decorateLibrary, decorateArticle, wirePlayer, readAlong, progressOf, ICON, LIB, PROG, clock, mins, fmtDate, slugOf, players, setPlaying, run, isArticle, slug };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(run, 0));
  else setTimeout(run, 0);
  requestAnimationFrame(tickPlayers);
})();
