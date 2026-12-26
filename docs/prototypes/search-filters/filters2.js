(() => {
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
      res.push({ it, score, titleHit: !!t, metaHit: !!m, bodyHit: !!b && !t, bodyMatch: !!b, terms, bodyTerms: b || terms, fuzzy: !(norm(it.title + " " + it.meta + " " + it.tagline + " " + it.text).includes(toks[0])) });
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


  const META = window.__FT_META__ || {};
  const OPT = window.__FT_OPT__;
  const SORT_ICON = '<svg class="ft-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16M7 20l-3-3M7 20l3-3M14 6h7M14 12h5M14 18h3"/></svg>';
  const FILTER_ICON = '<svg class="ft-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>';
  const SORTS = [["generated-desc", "Newest conversion"], ["published-desc", "Article date"], ["title-asc", "Title"], ["relevance", "Best match"]];
  const sortLabel = (s) => SORTS.find((x) => x[0] === s)[1];
  const ts = (v) => { const t = Date.parse(v || ""); return Number.isFinite(t) ? t : 0; };

  const state = { q: "", source: "", unread: false, sort: "generated-desc" };
  const listeners = [];
  const onChange = (fn) => listeners.push(fn);
  let order = 0;
  function decorate() {
    items.forEach((it, i) => {
      const m = META[it.slug] || {};
      it.source = m.source || "Unknown Source";
      it.publishedAt = m.publishedAt;
      it.generatedAt = m.generatedAt;
      it.unread = !!it.card.querySelector(".unread-mark");
      it.order = i;
    });
  }
  const sources = () => {
    const c = new Map();
    for (const it of items) c.set(it.source, (c.get(it.source) || 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };

  // search results for current query, keyed by slug (null when no query)
  function queryHits() {
    if (!state.q.trim()) return null;
    const res = search(state.q, { fuzzy: true });
    return new Map(res.map((r, i) => [r.it.slug, { ...r, rank: i }]));
  }
  function pool(hits, { ignoreSource = false, ignoreUnread = false } = {}) {
    return items.filter((it) =>
      (!hits || hits.has(it.slug)) &&
      (ignoreSource || !state.source || it.source === state.source) &&
      (ignoreUnread || !state.unread || it.unread));
  }
  const unreadCount = (hits) => pool(hits, { ignoreUnread: true }).filter((it) => it.unread).length;
  const sourceCount = (hits, s) => pool(hits, { ignoreSource: true }).filter((it) => !s || it.source === s).length;
  const sourcesFor = (hits) => sources();

  function apply() {
    const lib = document.getElementById("library");
    const hits = queryHits();
    for (const it of items) {
      it.titleEl.innerHTML = it.orig.title;
      if (it.metaEl) it.metaEl.innerHTML = it.orig.meta;
      if (it.taglineEl) it.taglineEl.innerHTML = it.orig.tagline;
      it.body.querySelector(".rs-snippet")?.remove();
    }
    let v = pool(hits);
    const sort = state.sort === "relevance" && !hits ? "generated-desc" : state.sort;
    if (hits && (sort === "relevance" || sort === "generated-desc" && state.sort === "generated-desc" && false)) {
      v = [...v].sort((a, b) => hits.get(a.slug).rank - hits.get(b.slug).rank);
    } else if (hits && sort === "generated-desc") {
      v = [...v].sort((a, b) => hits.get(a.slug).rank - hits.get(b.slug).rank);
    } else if (sort === "published-desc") v = [...v].sort((a, b) => ts(b.publishedAt) - ts(a.publishedAt));
    else if (sort === "title-asc") v = [...v].sort((a, b) => a.title.localeCompare(b.title));
    else v = [...v].sort((a, b) => a.order - b.order);

    const keep = new Set(v.map((it) => it.slug));
    for (const it of items) it.card.hidden = !keep.has(it.slug);
    for (const it of v) {
      lib.append(it.card);
      if (!hits) continue;
      const r = hits.get(it.slug);
      it.titleEl.innerHTML = highlight(it.title, r.terms);
      if (it.metaEl) it.metaEl.innerHTML = highlight(it.meta, r.terms);
      if (it.taglineEl) it.taglineEl.innerHTML = highlight(it.tagline, r.terms);
      if (r.bodyMatch) {
        const s = snippet(it.text, r.bodyTerms);
        if (s) {
          const p = document.createElement("p");
          p.className = "rs-snippet";
          p.innerHTML = '<span class="rs-where">In article</span>' + s;
          (it.taglineEl || it.metaEl).after(p);
        }
      }
    }
    lib.querySelector(".ft-empty")?.remove();
    if (!v.length) {
      const d = document.createElement("div");
      d.className = "empty ft-empty";
      d.innerHTML = hits
        ? '<p class="empty-title">No matches for “' + esc(state.q) + '”' + (state.source || state.unread ? " with these filters" : "") + '.</p><p class="empty-note">Try a shorter word, or clear a filter.</p>'
        : '<p class="empty-title">Nothing matches these filters.</p><p class="empty-note">Clear a filter to see more articles.</p>';
      lib.append(d);
    }
    const ctx = { hits, count: v.length, titleN: hits ? v.filter((it) => hits.get(it.slug).titleHit).length : 0 };
    for (const fn of listeners) fn(ctx);
    return ctx;
  }
  function set(patch) { Object.assign(state, patch); apply(); }
  const activeN = () => (state.source ? 1 : 0) + (state.unread ? 1 : 0) + (state.sort !== "generated-desc" ? 1 : 0);

  // ---------- pinned search field (search option A) shared by all designs ----------
  let toolbar, input, field;
  function buildSearch() {
    toolbar = document.querySelector(".toolbar");
    toolbar.classList.add("ft-host", "ft-sticky");
    field = document.createElement("div");
    field.className = "rs-a-field";
    field.innerHTML = ICON + '<input id="rs-a-input" type="search" placeholder="Search titles, authors, article text" aria-label="Search articles" autocomplete="off" enterkeyhint="search"><span class="rs-kbd" aria-hidden="true">/</span><button class="rs-clear" type="button" aria-label="Clear search">×</button>';
    input = field.querySelector("input");
    input.addEventListener("input", () => { field.classList.toggle("has-text", !!input.value); state.q = input.value; apply(); });
    field.querySelector(".rs-clear").addEventListener("click", () => { input.value = ""; field.classList.remove("has-text"); state.q = ""; apply(); input.focus(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { input.value = ""; field.classList.remove("has-text"); state.q = ""; apply(); input.blur(); }
      if (e.key === "Enter") { const first = items.find((it) => !it.card.hidden); if (first && input.value.trim()) location.href = "/article/" + encodeURIComponent(first.slug); }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); }
    });
    const row = document.createElement("div");
    row.className = "ft-searchrow";
    row.append(field);
    toolbar.append(row);
    return row;
  }
  function statusLine() {
    const s = document.createElement("div");
    s.className = "ft-status";
    s.hidden = true;
    return s;
  }
  function statusText(ctx) {
    if (!ctx.hits) return "";
    return ctx.count + (ctx.count === 1 ? " result" : " results") + " for “" + esc(state.q) + "”" + (ctx.titleN ? " · " + ctx.titleN + " in titles" : "");
  }

  // ---------- menus ----------
  let openMenu = null;
  function closeMenus() { openMenu?.remove(); openMenu = null; document.querySelectorAll(".open").forEach((e) => e.classList.remove("open")); }
  document.addEventListener("click", (e) => { if (openMenu && !openMenu.contains(e.target) && !e.target.closest("[data-menu-anchor]")) closeMenus(); });
  function menu(anchor, html) {
    if (openMenu) { closeMenus(); return null; }
    const m = document.createElement("div");
    m.className = "ft-menu";
    m.innerHTML = html;
    toolbar.append(m);
    const ar = anchor.getBoundingClientRect();
    const pr = toolbar.getBoundingClientRect();
    m.style.top = ar.bottom - pr.top + 6 + "px";
    let left = ar.left - pr.left;
    if (left + m.offsetWidth > toolbar.clientWidth) left = ar.right - pr.left - m.offsetWidth;
    m.style.left = Math.max(0, left) + "px";
    openMenu = m;
    anchor.classList.add("open");
    return m;
  }
  const sourceMenuHtml = (hits) => '<button data-source="" aria-checked="' + (!state.source) + '">All sources<span class="n">' + sourceCount(hits, "") + "</span></button>" +
    sources().map(([s]) => '<button data-source="' + esc(s) + '" aria-checked="' + (state.source === s) + '">' + esc(s) + '<span class="n">' + sourceCount(hits, s) + "</span></button>").join("");
  const sortMenuHtml = (hits) => SORTS.filter(([v]) => v !== "relevance").map(([v, l]) => '<button data-sort="' + v + '" aria-checked="' + (state.sort === v || (v === "generated-desc" && state.sort === "relevance" && !hits)) + '">' + (v === "generated-desc" && hits ? "Best match" : l) + "</button>").join("");
  function wireMenu(m) {
    m?.querySelectorAll("[data-source]").forEach((b) => b.addEventListener("click", () => { closeMenus(); set({ source: b.dataset.source }); }));
    m?.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => { closeMenus(); set({ sort: b.dataset.sort }); }));
    m?.querySelectorAll("[data-unread]").forEach((b) => b.addEventListener("click", () => { closeMenus(); set({ unread: b.dataset.unread === "1" }); }));
  }

  // ---------- A: search + compact single row (segmented All/Unread, source pill, sort icon) ----------
  function setupA() {
    buildSearch();
    const el = document.createElement("div");
    el.className = "ft ft-a";
    toolbar.append(el);
    const render = (ctx) => {
      const hits = ctx.hits;
      el.innerHTML = '<div class="ft-seg" role="group" aria-label="Reading state"><button type="button" data-unread="0" aria-pressed="' + !state.unread + '">All</button><button type="button" data-unread="1" aria-pressed="' + state.unread + '">Unread <span class="n">' + unreadCount(hits) + "</span></button></div>" +
        '<button type="button" class="ft-pill' + (state.source ? " on" : "") + '" data-menu-anchor id="ft-a-source">' + esc(state.source || "All sources") + (state.source ? '<span class="x" data-clear-source>×</span>' : '<span class="chev"></span>') + "</button>" +
        '<span class="spacer"></span><span class="ft-count">' + (hits ? statusText(ctx) : ctx.count + " articles") + "</span>" +
        '<button type="button" class="ft-pill ft-iconpill" data-menu-anchor id="ft-a-sort" aria-label="Sort">' + SORT_ICON + (state.sort !== "generated-desc" ? '<span class="dot"></span>' : "") + "</button>";
      el.querySelectorAll("[data-unread]").forEach((b) => b.addEventListener("click", () => set({ unread: b.dataset.unread === "1" })));
      el.querySelector("#ft-a-source").addEventListener("click", (e) => {
        if (e.target.closest("[data-clear-source]")) { set({ source: "" }); return; }
        wireMenu(menu(e.currentTarget, sourceMenuHtml(hits)));
      });
      el.querySelector("#ft-a-sort").addEventListener("click", (e) => wireMenu(menu(e.currentTarget, sortMenuHtml(hits))));
    };
    onChange(render);
  }

  // ---------- B: search + scrollable source chips with counts, unread switch + sort ----------
  function setupB() {
    buildSearch();
    const el = document.createElement("div");
    el.className = "ft ft-b";
    toolbar.append(el);
    const render = (ctx) => {
      const hits = ctx.hits;
      const prev = el.querySelector(".ft-b-rail")?.scrollLeft || 0;
      el.innerHTML = '<div class="ft-b-rail" role="group" aria-label="Source"><button type="button" class="ft-pill' + (!state.source ? " on" : "") + '" data-source="">All <span class="n">' + sourceCount(hits, "") + "</span></button>" +
        sources().map(([s]) => '<button type="button" class="ft-pill' + (state.source === s ? " on" : "") + '" data-source="' + esc(s) + '">' + esc(s) + ' <span class="n">' + sourceCount(hits, s) + "</span></button>").join("") + "</div>" +
        '<div class="ft-b-row"><button type="button" class="ft-switch" aria-pressed="' + state.unread + '"><span class="track"></span>Unread <span class="ft-count">' + unreadCount(hits) + "</span></button>" +
        '<span class="spacer"></span><span class="ft-count">' + (hits ? statusText(ctx) : ctx.count + " articles") + "</span>" +
        '<button type="button" class="ft-sortlink" data-menu-anchor id="ft-b-sort">' + SORT_ICON + esc(hits && state.sort === "generated-desc" ? "Best match" : sortLabel(state.sort)) + "</button></div>";
      el.querySelector(".ft-b-rail").scrollLeft = prev;
      el.querySelectorAll("[data-source]").forEach((b) => b.addEventListener("click", () => { set({ source: b.dataset.source }); }));
      el.querySelector(".ft-switch").addEventListener("click", () => set({ unread: !state.unread }));
      el.querySelector("#ft-b-sort").addEventListener("click", (e) => wireMenu(menu(e.currentTarget, sortMenuHtml(hits))));
    };
    onChange(render);
  }

  // ---------- C: search field + filter button on one row; active chips below; sheet/popover ----------
  function setupC() {
    const row = buildSearch();
    const fbtn = document.createElement("button");
    fbtn.type = "button";
    fbtn.id = "ft-c-open";
    fbtn.className = "ft-pill ft-filterbtn";
    row.append(fbtn);
    const el = document.createElement("div");
    el.className = "ft ft-c";
    toolbar.append(el);
    let panel = null;
    const render = (ctx) => {
      fbtn.innerHTML = FILTER_ICON + '<span class="ft-filterbtn-label">Filters</span>' + (activeN() ? ' <span class="ft-badge">' + activeN() + "</span>" : "");
      fbtn.classList.toggle("on", activeN() > 0);
      const chips = (state.unread ? '<button type="button" class="ft-active" data-clear="unread">Unread <span class="x">×</span></button>' : "") +
        (state.source ? '<button type="button" class="ft-active" data-clear="source">' + esc(state.source) + ' <span class="x">×</span></button>' : "") +
        (state.sort !== "generated-desc" ? '<button type="button" class="ft-active" data-clear="sort">' + esc(sortLabel(state.sort)) + ' <span class="x">×</span></button>' : "");
      el.innerHTML = chips + (activeN() > 1 ? '<button type="button" class="ft-clear" id="ft-c-clear">Clear all</button>' : "") + '<span class="spacer"></span><span class="ft-count">' + (ctx.hits ? statusText(ctx) : ctx.count + " articles") + "</span>";
      el.hidden = false;
      el.querySelectorAll("[data-clear]").forEach((b) => b.addEventListener("click", () => {
        const k = b.dataset.clear;
        set(k === "unread" ? { unread: false } : k === "source" ? { source: "" } : { sort: "generated-desc" });
      }));
      el.querySelector("#ft-c-clear")?.addEventListener("click", () => set({ unread: false, source: "", sort: "generated-desc" }));
      if (panel) renderPanel(ctx);
    };
    fbtn.addEventListener("click", () => openPanel());
    const closePanel = () => { panel?.remove(); panel = null; };
    function renderPanel(ctx) {
      ctx = ctx || { hits: queryHits(), count: pool(queryHits()).length };
      const hits = ctx.hits;
      const body = panel.querySelector(".ft-panel-body");
      body.innerHTML = '<h3>Filter &amp; sort<button type="button" class="ft-clear" data-close>×</button></h3>' +
        '<h4>Show</h4><div class="ft-seg" role="group"><button type="button" data-unread="0" aria-pressed="' + !state.unread + '">All articles</button><button type="button" data-unread="1" aria-pressed="' + state.unread + '">Unread <span class="n">' + unreadCount(hits) + "</span></button></div>" +
        '<h4>Source</h4><div class="chips"><button type="button" class="ft-pill' + (!state.source ? " on" : "") + '" data-source="">All <span class="n">' + sourceCount(hits, "") + "</span></button>" +
        sources().map(([s]) => '<button type="button" class="ft-pill' + (state.source === s ? " on" : "") + '" data-source="' + esc(s) + '">' + esc(s) + ' <span class="n">' + sourceCount(hits, s) + "</span></button>").join("") + "</div>" +
        '<h4>Sort by</h4><div class="sortlist">' + SORTS.filter(([v]) => v !== "relevance").map(([v, l]) => '<button type="button" data-sort="' + v + '" aria-checked="' + (state.sort === v) + '">' + (v === "generated-desc" && hits ? "Best match" : l) + "</button>").join("") + "</div>" +
        '<div class="ft-sheet-foot"><button type="button" class="secondary" data-reset>Reset</button><button type="button" class="primary" data-close>Show ' + ctx.count + " articles</button></div>";
      body.querySelectorAll("[data-unread]").forEach((b) => b.addEventListener("click", () => set({ unread: b.dataset.unread === "1" })));
      body.querySelectorAll("[data-source]").forEach((b) => b.addEventListener("click", () => set({ source: b.dataset.source })));
      body.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => set({ sort: b.dataset.sort })));
      body.querySelector("[data-reset]").addEventListener("click", () => set({ unread: false, source: "", sort: "generated-desc" }));
      body.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", closePanel));
    }
    function openPanel() {
      if (panel) return closePanel();
      panel = document.createElement("div");
      if (isMobile()) {
        panel.className = "ft ft-sheet-scrim";
        panel.innerHTML = '<div class="ft-sheet"><div class="grab"></div><div class="ft-panel-body"></div></div>';
        panel.addEventListener("click", (e) => { if (e.target === panel) closePanel(); });
        document.body.append(panel);
      } else {
        panel.className = "ft ft-pop";
        panel.innerHTML = '<div class="ft-panel-body"></div>';
        toolbar.append(panel);
      }
      renderPanel();
    }
    onChange(render);
  }

  // ---------- D: search + editorial sentence line ----------
  function setupD() {
    buildSearch();
    const el = document.createElement("div");
    el.className = "ft ft-d";
    toolbar.append(el);
    const sortWord = { "generated-desc": "newest first", "published-desc": "by article date", "title-asc": "A to Z", relevance: "best match" };
    const render = (ctx) => {
      const hits = ctx.hits;
      const sw = hits && state.sort === "generated-desc" ? "best match" : sortWord[state.sort];
      el.innerHTML = '<p class="ft-d-line">' + (hits ? "Found " : "Showing ") + '<button type="button" data-menu-anchor data-w="read">' + (state.unread ? "unread articles" : "all articles") + '</button> from <button type="button" data-menu-anchor data-w="source">' + esc(state.source ? state.source : "all sources") + '</button>, <button type="button" data-menu-anchor data-w="sort">' + sw + "</button>.</p>" +
        '<div class="ft-d-sub"><span class="ft-count">' + (hits ? statusText(ctx) : ctx.count + " of " + items.length + " articles") + "</span>" + ((state.source || state.unread || state.sort !== "generated-desc") ? '<button type="button" class="ft-clear" id="ft-d-reset">Reset</button>' : "") + "</div>" +
        '<div class="ft-d-menu"></div>';
      const holder = el.querySelector(".ft-d-menu");
      const place = (anchor, html) => {
        if (openMenu) { closeMenus(); return null; }
        const m = document.createElement("div");
        m.className = "ft-menu";
        m.innerHTML = html;
        holder.append(m);
        openMenu = m;
        anchor.classList.add("open");
        return m;
      };
      el.querySelector('[data-w="read"]').addEventListener("click", (e) => wireMenu(place(e.currentTarget, '<button data-unread="0" aria-checked="' + !state.unread + '">all articles<span class="n">' + sourceCount(hits, "") + '</span></button><button data-unread="1" aria-checked="' + state.unread + '">unread articles<span class="n">' + unreadCount(hits) + "</span></button>")));
      el.querySelector('[data-w="source"]').addEventListener("click", (e) => wireMenu(place(e.currentTarget, sourceMenuHtml(hits))));
      el.querySelector('[data-w="sort"]').addEventListener("click", (e) => wireMenu(place(e.currentTarget, sortMenuHtml(hits))));
      el.querySelector("#ft-d-reset")?.addEventListener("click", () => set({ unread: false, source: "", sort: "generated-desc" }));
    };
    onChange(render);
  }

  function boot() {
    if (!document.querySelector("#library .item")) return setTimeout(boot, 100);
    indexCards();
    decorate();
    const style = document.createElement("style");
    style.textContent = window.__FT_CSS__;
    document.head.append(style);
    ({ a: setupA, b: setupB, c: setupC, d: setupD })[OPT]();
    apply();
    window.__ftReady = true;
  }
  boot();
})();
