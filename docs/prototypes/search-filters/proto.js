
(() => {
  const OPT = window.__RS_OPT__;
  const TEXTS = window.__RS_TEXTS__ || {};
  const ICON = '<svg class="rs-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/></svg>';
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'");
  const tokens = (q) => norm(q).split(/\s+/).filter(Boolean);
  const isMobile = () => matchMedia("(max-width: 760px)").matches;

  function lev1(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  }
  const wordCache = new Map();
  function words(s) {
    let w = wordCache.get(s);
    if (!w) { w = norm(s).split(/[^a-z0-9']+/).filter(Boolean); wordCache.set(s, w); }
    return w;
  }
  // returns matched terms (possibly fuzzy-corrected) or null
  function prefixHit(hay, t) {
    const h = norm(hay);
    let k = h.indexOf(t);
    while (k !== -1) {
      if (k === 0 || !/[a-z0-9]/.test(h[k - 1])) return true;
      k = h.indexOf(t, k + 1);
    }
    return false;
  }
  let optsTypo = false;
  function matchField(hay, toks, fuzzy) {
    const out = [];
    for (const t of toks) {
      if (prefixHit(hay, t)) { out.push(t); continue; }
      if (optsTypo && t.length >= 4) {
        const hit = words(hay).find((w) => w.length >= 3 && (lev1(w, t) || (w.length > t.length && lev1(w.slice(0, t.length), t))));
        if (hit) { out.push(hit); continue; }
      }
      return null;
    }
    return out;
  }
  function highlight(text, terms) {
    const src = String(text ?? "");
    if (!terms || !terms.length) return esc(src);
    const n = norm(src);
    const ranges = [];
    for (const t of terms) {
      let from = 0, k;
      while (t && (k = n.indexOf(t, from)) !== -1) { ranges.push([k, k + t.length]); from = k + t.length; }
    }
    if (!ranges.length) return esc(src);
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([...r]);
    }
    let html = "", pos = 0;
    for (const [a, b] of merged) { html += esc(src.slice(pos, a)) + '<mark class="rs-mark">' + esc(src.slice(a, b)) + "</mark>"; pos = b; }
    return html + esc(src.slice(pos));
  }
  function snippet(text, terms) {
    const flat = String(text ?? "").replace(/\s+/g, " ");
    const n = norm(flat);
    let at = -1;
    for (const t of terms) { const k = n.indexOf(t); if (k !== -1 && (at === -1 || k < at)) at = k; }
    if (at === -1) return "";
    let start = Math.max(0, at - 60);
    if (start > 0) { const sp = flat.indexOf(" ", start); if (sp !== -1 && sp < at) start = sp + 1; }
    let end = Math.min(flat.length, at + 130);
    if (end < flat.length) { const sp = flat.lastIndexOf(" ", end); if (sp > at) end = sp; }
    return (start > 0 ? "…" : "") + highlight(flat.slice(start, end), terms) + (end < flat.length ? "…" : "");
  }

  let items = [];
  const bySlug = new Map();
  function indexCards() {
    items = [];
    for (const card of document.querySelectorAll("#library .item")) {
      const a = card.querySelector("h2 a");
      if (!a) continue;
      const slug = decodeURIComponent(a.getAttribute("href").replace(/^\/article\//, ""));
      const meta = card.querySelector(".meta")?.textContent || "";
      const tagline = card.querySelector(".tagline")?.textContent || "";
      const rec = { slug, card, link: a, titleEl: a, title: a.textContent, metaEl: card.querySelector(".meta"), meta, taglineEl: card.querySelector(".tagline"), tagline, body: card.querySelector(".item-body"), text: TEXTS[slug] || "", img: card.querySelector("img.thumb")?.getAttribute("src") || "" };
      rec.orig = { title: a.innerHTML, meta: rec.metaEl?.innerHTML, tagline: rec.taglineEl?.innerHTML };
      items.push(rec);
      bySlug.set(slug, rec);
    }
  }

  function search(q, opts = {}) {
    const toks = tokens(q);
    if (!toks.length) return [];
    optsTypo = !!opts.typo;
    const res = [];
    items.forEach((it, order) => {
      const t = matchField(it.title, toks, opts.fuzzy);
      const m = matchField(it.meta + " " + it.tagline + " " + (it.sections || ""), toks, opts.fuzzy);
      const b = opts.body === false ? null : matchField(it.text, toks, false);
      const all = matchField(it.title + " " + it.meta + " " + it.tagline + " " + (opts.body === false ? "" : " " + it.text), toks, opts.fuzzy);
      if (!all) return;
      const score = (t ? 100 : 0) + (m ? 30 : 0) + (b ? 10 : 0) - order * 0.01;
      const terms = [...new Set([...(t || []), ...(m || []), ...(b || []), ...all])];
      res.push({ it, score, titleHit: !!t, metaHit: !!m, bodyHit: !!b && !t, terms, bodyTerms: b || terms, fuzzy: !(norm(it.title + " " + it.meta + " " + it.tagline + " " + it.text).includes(toks[0])) });
    });
    if (!res.length && opts.fuzzy) return search(q, { ...opts, fuzzy: false, typo: true });
    res.sort((a, b) => b.score - a.score);
    return res;
  }

  const href = (slug) => "/article/" + encodeURIComponent(slug);
  const thumb = (it) => it.img ? '<img src="' + esc(it.img) + '" alt="" loading="lazy">' : "<img alt=''>";
  function rowHtml(r, cls, titleCls, metaCls) {
    const it = r.it;
    const snip = r.bodyHit || (!r.titleHit && r.bodyTerms) ? snippet(it.text, r.bodyTerms) : "";
    return '<a class="' + cls + '" href="' + href(it.slug) + '" data-slug="' + esc(it.slug) + '">' + thumb(it) +
      '<div><div class="' + titleCls + '">' + highlight(it.title, r.terms) + '</div><div class="' + metaCls + '">' + esc(it.meta) + "</div>" +
      (snip ? '<p class="rs-snippet"><span class="rs-where">In article</span>' + snip + "</p>" : "") + "</div></a>";
  }
  function emptyHtml(q) {
    return '<div class="rs-empty"><p class="empty-title">No matches for “' + esc(q) + '”.</p><p>Try a shorter word, an author, or a source like Pirate Wires.</p></div>';
  }

  // ---------- Option A: inline sticky filter ----------
  function setupA() {
    const tb = document.querySelector(".toolbar");
    const field = document.createElement("div");
    field.className = "rs-a-field";
    field.innerHTML = ICON + '<input id="rs-a-input" type="search" placeholder="Search articles" aria-label="Search articles" autocomplete="off" enterkeyhint="search"><span class="rs-kbd" aria-hidden="true">/</span><button class="rs-clear" type="button" aria-label="Clear search">×</button>';
    tb.prepend(field);
    const status = document.createElement("div");
    status.className = "rs-a-status";
    status.hidden = true;
    tb.append(status);
    tb.classList.add("rs-a-stuck");
    const input = field.querySelector("input");
    const apply = () => {
      const q = input.value;
      field.classList.toggle("has-text", !!q);
      for (const it of items) {
        it.card.hidden = false;
        it.titleEl.innerHTML = it.orig.title;
        if (it.metaEl) it.metaEl.innerHTML = it.orig.meta;
        if (it.taglineEl) it.taglineEl.innerHTML = it.orig.tagline;
        it.body.querySelector(".rs-snippet")?.remove();
      }
      if (!q.trim()) { status.hidden = true; document.querySelector(".rs-empty-a")?.remove(); return; }
      const res = search(q, { fuzzy: true });
      const keep = new Set(res.map((r) => r.it.slug));
      for (const it of items) it.card.hidden = !keep.has(it.slug);
      const lib = document.getElementById("library");
      // reorder cards by relevance
      for (const r of res) {
        const it = r.it;
        lib.append(it.card);
        it.titleEl.innerHTML = highlight(it.title, r.terms);
        if (it.metaEl) it.metaEl.innerHTML = highlight(it.meta, r.terms);
        if (it.taglineEl) it.taglineEl.innerHTML = highlight(it.tagline, r.terms);
        if (!r.titleHit) {
          const s = snippet(it.text, r.bodyTerms);
          if (s) { const p = document.createElement("p"); p.className = "rs-snippet"; p.innerHTML = '<span class="rs-where">In article</span>' + s; (it.taglineEl || it.metaEl).after(p); }
        }
      }
      document.querySelector(".rs-empty-a")?.remove();
      status.hidden = false;
      const corrected = res.length && res.every((r) => r.fuzzy);
      const titleN = res.filter((r) => r.titleHit).length;
      status.innerHTML = '<span class="rs-count">' + res.length + (res.length === 1 ? " result" : " results") + " for “" + esc(q) + "”" + (titleN ? " · " + titleN + " in titles" : "") + "</span>" + (corrected ? '<span class="rs-count">· showing close spellings</span>' : "");
      if (!res.length) { const d = document.createElement("div"); d.className = "rs-empty-a"; d.innerHTML = emptyHtml(q); lib.prepend(d); }
    };
    input.addEventListener("input", apply);
    field.querySelector(".rs-clear").addEventListener("click", () => { input.value = ""; apply(); input.focus(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { input.value = ""; apply(); input.blur(); }
      if (e.key === "Enter") { const first = items.find((it) => !it.card.hidden); if (first && input.value.trim()) location.href = href(first.slug); }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); input.scrollIntoView({ block: "nearest" }); }
    });
    window.__rsOpen = () => input.focus();
  }

  function headerButton(id, label) {
    const menu = document.querySelector(".masthead .account-menu") || document.querySelector(".masthead-inner").lastElementChild;
    const wrap = document.createElement("div");
    wrap.className = "rs-head-actions";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = id;
    btn.className = "rs-iconbtn";
    btn.setAttribute("aria-label", label);
    btn.innerHTML = ICON;
    menu.parentNode.insertBefore(wrap, menu);
    wrap.append(btn, menu);
    return btn;
  }

  // ---------- Option B: command palette ----------
  function setupB() {
    const btn = headerButton("rs-b-open", "Search (Ctrl+K)");
    let scrim = null, sel = 0, rows = [];
    const recent = ["data centers", "evals"];
    const close = () => { scrim?.remove(); scrim = null; };
    const open = () => {
      if (scrim) return;
      scrim = document.createElement("div");
      scrim.className = "rs-scrim";
      scrim.innerHTML = '<div class="rs-palette" role="dialog" aria-modal="true" aria-label="Search library"><div class="rs-p-head">' + ICON +
        '<input type="search" placeholder="Search titles, authors, article text…" aria-label="Search library" autocomplete="off" enterkeyhint="go">' +
        (isMobile() ? '<button class="rs-c-cancel" type="button">Cancel</button>' : '<span class="rs-kbd">esc</span>') +
        '</div><div class="rs-p-list"></div><div class="rs-p-foot"><span><span class="rs-kbd">↑</span><span class="rs-kbd">↓</span> move</span><span><span class="rs-kbd">↵</span> open</span><span><span class="rs-kbd">esc</span> close</span></div></div>';
      document.body.append(scrim);
      const input = scrim.querySelector("input");
      const list = scrim.querySelector(".rs-p-list");
      const render = () => {
        const q = input.value;
        sel = 0;
        if (!q.trim()) {
          list.innerHTML = '<div class="rs-p-group">Recent searches</div><div class="rs-chips">' + recent.map((r) => '<button class="rs-chip" type="button">' + esc(r) + "</button>").join("") +
            '</div><div class="rs-p-group">Recently added</div>' + items.slice(0, 5).map((it) => rowHtml({ it, terms: [], bodyTerms: [] }, "rs-p-row", "rs-p-title", "rs-p-meta")).join("");
        } else {
          const res = search(q, { fuzzy: true });
          list.innerHTML = res.length ? '<div class="rs-p-group">' + res.length + (res.length === 1 ? " result" : " results") + "</div>" + res.slice(0, 20).map((r) => rowHtml(r, "rs-p-row", "rs-p-title", "rs-p-meta")).join("") : emptyHtml(q);
        }
        rows = [...list.querySelectorAll(".rs-p-row")];
        rows[sel]?.classList.add("sel");
        list.querySelectorAll(".rs-chip").forEach((c) => c.addEventListener("click", () => { input.value = c.textContent; render(); input.focus(); }));
      };
      const move = (d) => { if (!rows.length) return; rows[sel]?.classList.remove("sel"); sel = (sel + d + rows.length) % rows.length; rows[sel].classList.add("sel"); rows[sel].scrollIntoView({ block: "nearest" }); };
      input.addEventListener("input", render);
      scrim.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
        else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
        else if (e.key === "Enter") { e.preventDefault(); rows[sel]?.click(); }
        else if (e.key === "Escape") { e.preventDefault(); close(); }
      });
      scrim.addEventListener("click", (e) => { if (e.target === scrim) close(); });
      scrim.querySelector(".rs-c-cancel")?.addEventListener("click", close);
      render();
      input.focus();
    };
    btn.addEventListener("click", open);
    document.addEventListener("keydown", (e) => {
      const typing = /input|textarea|select/i.test(document.activeElement.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); e.stopImmediatePropagation(); scrim ? close() : open(); }
      else if (e.key === "/" && !typing) { e.preventDefault(); open(); }
    }, true);
    window.__rsOpen = open;
  }

  // ---------- Option C: expanding header search with dropdown ----------
  function setupC() {
    const btn = headerButton("rs-c-open", "Search");
    const mast = document.querySelector(".masthead");
    const bar = document.createElement("div");
    bar.className = "rs-c-expand";
    bar.hidden = true;
    bar.innerHTML = '<div class="wrap">' + ICON + '<input type="search" placeholder="Search Pirate Radio" aria-label="Search Pirate Radio" autocomplete="off" enterkeyhint="search"><button class="rs-c-cancel" type="button">Cancel</button></div>';
    mast.append(bar);
    const panel = document.createElement("div");
    panel.className = "rs-c-panel";
    panel.hidden = true;
    panel.innerHTML = '<div class="wrap"></div>';
    mast.append(panel);
    const input = bar.querySelector("input");
    const inner = panel.firstElementChild;
    let sel = -1;
    const open = () => { bar.hidden = false; input.focus(); render(); };
    const close = () => { bar.hidden = true; panel.hidden = true; input.value = ""; };
    function render() {
      const q = input.value;
      sel = -1;
      if (!q.trim()) {
        panel.hidden = false;
        inner.innerHTML = '<div class="rs-c-head"><span class="rs-count">Recent searches</span></div><div class="rs-chips" style="padding-left:0">' + ["data centers", "anthropic", "evals"].map((r) => '<button class="rs-chip" type="button">' + r + "</button>").join("") + "</div>";
        inner.querySelectorAll(".rs-chip").forEach((c) => c.addEventListener("click", () => { input.value = c.textContent; render(); input.focus(); }));
        return;
      }
      const res = search(q, { fuzzy: true });
      panel.hidden = false;
      inner.innerHTML = res.length ? '<div class="rs-c-head"><span class="rs-count">' + res.length + (res.length === 1 ? " result" : " results") + "</span>" + (res.length > 5 ? '<button class="rs-c-all" type="button">See all in library</button>' : "") + "</div>" + res.slice(0, 5).map((r) => rowHtml(r, "rs-c-row", "rs-c-title", "rs-c-meta")).join("") : emptyHtml(q);
    }
    input.addEventListener("input", render);
    btn.addEventListener("click", open);
    bar.querySelector(".rs-c-cancel").addEventListener("click", close);
    input.addEventListener("keydown", (e) => {
      const rows = [...inner.querySelectorAll(".rs-c-row")];
      if (e.key === "Escape") close();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        rows[sel]?.classList.remove("sel");
        sel = Math.max(0, Math.min(rows.length - 1, sel + (e.key === "ArrowDown" ? 1 : -1)));
        rows[sel]?.classList.add("sel");
      }
      if (e.key === "Enter") { const r = rows[Math.max(sel, 0)]; if (r) location.href = r.getAttribute("href"); }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); open(); }
    });
    window.__rsOpen = open;
  }

  // ---------- Option D: full-screen search sheet ----------
  function setupD() {
    const btn = headerButton("rs-d-open", "Search");
    let sheet = null, scope = "all";
    const recent = ["data centers", "anthropic", "evals"];
    const close = () => { sheet?.remove(); sheet = null; };
    const open = () => {
      if (sheet) return;
      sheet = document.createElement("div");
      sheet.className = "rs-sheet";
      sheet.setAttribute("role", "dialog");
      sheet.innerHTML = '<div class="rs-sheet-head"><div class="wrap"><div class="rs-sheet-field">' + ICON + '<input type="search" placeholder="Search your library" aria-label="Search your library" autocomplete="off" enterkeyhint="search"></div><button class="rs-c-cancel" type="button">Cancel</button></div></div><div class="rs-sheet-body"><div class="wrap"></div></div>';
      document.body.append(sheet);
      const input = sheet.querySelector("input");
      const body = sheet.querySelector(".rs-sheet-body .wrap");
      const render = () => {
        const q = input.value;
        if (!q.trim()) {
          body.innerHTML = '<div class="rs-p-group" style="padding-left:0">Recent searches</div>' + recent.map((r) => '<div class="rs-recent" data-q="' + r + '"><span>' + r + '</span><span aria-hidden="true" style="color:var(--ink-faint)">×</span></div>').join("") +
            '<div class="rs-p-group" style="padding-left:0;margin-top:14px">Browse by source</div><div class="rs-chips" style="padding-left:0">' + [...new Set(items.map((it) => it.meta.split(" - ")[0]))].slice(0, 6).map((s) => '<button class="rs-chip" type="button">' + esc(s) + "</button>").join("") + "</div>";
          body.querySelectorAll(".rs-recent").forEach((r) => r.addEventListener("click", () => { input.value = r.dataset.q; render(); }));
          body.querySelectorAll(".rs-chip").forEach((c) => c.addEventListener("click", () => { input.value = c.textContent; render(); }));
          return;
        }
        let res = search(q, { fuzzy: true });
        const titleN = res.filter((r) => r.titleHit || r.metaHit).length;
        if (scope === "titles") res = res.filter((r) => r.titleHit || r.metaHit);
        body.innerHTML = '<div class="rs-scope"><button type="button" data-s="all" aria-pressed="' + (scope === "all") + '">Everything ' + (scope === "all" ? res.length : "") + '</button><button type="button" data-s="titles" aria-pressed="' + (scope === "titles") + '">Titles & authors ' + titleN + '</button></div>' +
          (res.length ? res.map((r) => {
            const it = r.it;
            const snip = scope === "all" && !r.titleHit ? snippet(it.text, r.bodyTerms) : (scope === "all" && r.bodyTerms && matchField(it.text, tokens(q), false) && !r.titleHit ? "" : "");
            const bodySnip = scope === "all" && matchField(it.text, tokens(q), false) ? snippet(it.text, r.bodyTerms) : "";
            return '<a class="rs-d-row" href="' + href(it.slug) + '">' + thumb(it) + '<div><div class="rs-d-title">' + highlight(it.title, r.terms) + '</div><div class="rs-d-meta">' + highlight(it.meta, r.terms) + "</div>" + (bodySnip ? '<p class="rs-snippet">' + bodySnip + "</p>" : "") + "</div></a>";
          }).join("") : emptyHtml(q));
        body.querySelectorAll(".rs-scope button").forEach((b) => b.addEventListener("click", () => { scope = b.dataset.s; render(); }));
      };
      input.addEventListener("input", render);
      sheet.querySelector(".rs-c-cancel").addEventListener("click", close);
      sheet.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); if (e.key === "Enter") { const f = body.querySelector(".rs-d-row"); if (f) location.href = f.getAttribute("href"); } });
      render();
      input.focus();
    };
    btn.addEventListener("click", open);
    document.addEventListener("keydown", (e) => {
      const typing = /input|textarea|select/i.test(document.activeElement.tagName);
      if (e.key === "/" && !typing) { e.preventDefault(); open(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); e.stopImmediatePropagation(); sheet ? close() : open(); }
    }, true);
    window.__rsOpen = open;
  }

  function boot() {
    if (!document.querySelector("#library .item")) return setTimeout(boot, 100);
    indexCards();
    const style = document.createElement("style");
    style.textContent = window.__RS_CSS__;
    document.head.append(style);
    ({ a: setupA, b: setupB, c: setupC, d: setupD })[OPT]();
    const label = document.createElement("div");
    label.id = "rs-label";
    label.textContent = window.__RS_LABEL__ || "";
    document.body.append(label);
    window.__rsReady = true;
  }
  boot();
})();
