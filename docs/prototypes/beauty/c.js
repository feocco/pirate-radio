
(() => {
  const E = window.__eb;
  const desktop = window.innerWidth >= 761;
  let dock, dp, ra;
  function ensureDock(s) {
    if (dock) return;
    const it = E.LIB[s] || {};
    dock = document.createElement("div");
    dock.className = "eb-dock";
    const pr = E.progressOf(s);
    const start = pr.state === "going" ? E.PROG[s].positionSeconds || 0 : 0;
    const dur = it.durationSeconds || 0;
    const pct = dur ? (start / dur) * 100 : 0;
    dock.innerHTML =
      '<div class="eb-dock-row">' +
        '<img class="eb-dock-cover" alt="" src="' + (it.imageUrl || "").replace(/\.webp$/, ".card.webp") + '">' +
        '<div class="eb-dock-text"><b>' + (it.title || document.title) + '</b><small>' + (it.sourceName || "") + (it.author ? " · " + it.author : "") + '</small></div>' +
        '<div class="eb-seek"><span class="eb-t eb-now">' + E.clock(start) + '</span><span class="eb-bar"><i style="width:' + pct + '%"></i><b style="left:' + pct + '%"></b></span><span class="eb-t eb-dur">-' + E.clock(dur - start) + '</span></div>' +
        '<div class="eb-controls-d" style="display:flex;align-items:center;gap:4px"><button type="button" class="eb-speed">1×</button><button type="button" class="eb-skip" data-skip="-10" aria-label="Back 10 seconds">' + E.ICON.back + '</button><button type="button" class="eb-play" aria-label="Play">' + E.ICON.play + '</button><button type="button" class="eb-skip" data-skip="10" aria-label="Forward 10 seconds">' + E.ICON.fwd + '</button></div>' +
      '</div>';
    if (!desktop) {
      // mobile: cover + title + play on top, transport and seek underneath
      const seek = dock.querySelector(".eb-seek");
      const ctrls = dock.querySelector(".eb-controls-d");
      const under = document.createElement("div");
      under.className = "eb-dock-under";
      dock.querySelector(".eb-dock-row").append(dock.querySelector(".eb-play"));
      under.append(ctrls, seek);
      dock.append(under);
    }
    document.body.append(dock);
    ra = E.isArticle ? E.readAlong() : null;
    dp = E.wirePlayer(dock, s, {
      onPlay(on) {
        if (ra && on) { ra.start(); ra.paint(dp.t / dp.dur); }
        document.querySelectorAll(".eb-cardplay").forEach((b) => { const on2 = on && b.dataset.slug === s; b.classList.toggle("playing", on2); b.querySelector("i").innerHTML = on2 ? E.ICON.pause : E.ICON.play; b.querySelector("span").textContent = on2 ? "Pause" : (b.dataset.label || "Play"); });
        const lb = document.querySelector(".eb-listen span");
        if (lb) { lb.textContent = on ? "Pause" : lb.dataset.label; document.querySelector(".eb-listen i").innerHTML = on ? E.ICON.pause : E.ICON.play; }
      },
      onTime(t) { if (ra && dp.playing) ra.paint(t / dp.dur); },
    });
    window.__ebDock = { dock, get p() { return dp; } };
  }
  function showDock(s) {
    ensureDock(s);
    requestAnimationFrame(() => dock.classList.add("show"));
    document.documentElement.classList.add("eb-dock-on");
  }
  function initArticle() {
    const panel = document.querySelector(".player-panel");
    if (!panel || panel.dataset.ebC) return;
    panel.dataset.ebC = "1";
    const pr = E.progressOf(E.slug);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "eb-listen";
    const label = pr.state === "going" ? "Resume · " + Math.max(1, Math.round(pr.left / 60)) + " min left" : "Listen · " + E.mins((E.LIB[E.slug] || {}).durationSeconds);
    btn.innerHTML = "<i>" + E.ICON.play + "</i><span data-label='" + label + "'>" + label + "</span>";
    btn.querySelector("span").dataset.label = label;
    panel.prepend(btn);
    btn.addEventListener("click", () => {
      showDock(E.slug);
      setTimeout(() => E.setPlaying(dp, !dp.playing), 250);
    });
    // dock appears right away on the article, paused, so controls are always reachable
    showDock(E.slug);
  }
  function initLibrary() {
    document.querySelectorAll("#library .item[data-eb-done]").forEach((item) => {
      if (item.dataset.ebC) return;
      item.dataset.ebC = "1";
      const footer = item.querySelector(".card-player-footer");
      if (!footer) return;
      const s = item.dataset.slug;
      const pr = E.progressOf(s);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "eb-cardplay";
      b.dataset.slug = s;
      const label = pr.state === "going" ? "Resume" : "Play";
      b.dataset.label = label;
      b.innerHTML = "<i>" + E.ICON.play + "</i><span>" + label + "</span>";
      const actions = footer.querySelector(".actions");
      actions.append(b);
      if (pr.state === "going") {
        const cp = document.createElement("div");
        cp.className = "eb-cardprog";
        cp.innerHTML = '<span class="eb-track"><i style="width:' + Math.round(pr.frac * 100) + '%"></i></span><span>' + Math.max(1, Math.round(pr.left / 60)) + " min left</span>";
        footer.append(cp);
      }
      b.addEventListener("click", () => {
        if (dock && dp && dp.slug === s) { showDock(s); E.setPlaying(dp, !dp.playing); return; }
        if (dock) { dock.remove(); dock = null; }
        showDock(s);
        setTimeout(() => E.setPlaying(dp, true), 250);
      });
    });
  }
  window.__ebLibHook = initLibrary;
  const t = setInterval(() => {
    if (!window.__ebReady) return;
    if (E.isArticle) { initArticle(); if (document.querySelector(".player-panel[data-eb-c]")) clearInterval(t); }
    else { initLibrary(); clearInterval(t); }
  }, 50);
})();
