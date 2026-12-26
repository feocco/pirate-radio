
(() => {
  const E = window.__eb;
  function enhance() {
    if (E.isArticle) return;
    const lib = document.getElementById("library");
    if (!lib) return;
    if (!lib.querySelector(".eb-continue")) {
      // most recently listened unfinished article
      let best = null;
      for (const [s, p] of Object.entries(E.PROG)) {
        const pr = E.progressOf(s);
        if (pr.state !== "going" || !E.LIB[s]) continue;
        if (!best || pr.frac > best.pr.frac && pr.frac < 0.9) best = { s, pr };
      }
      // prefer a meaningful in-progress item near top of library
      const pref = ["anthropic-leaders-walk-back-their", "if-superintelligence-is-the-next"];
      for (const s of pref) { const pr = E.progressOf(s); if (pr.state === "going" && E.LIB[s]) { best = { s, pr }; break; } }
      if (best) {
        const it = E.LIB[best.s];
        const c = document.createElement("div");
        c.className = "eb-continue";
        c.innerHTML = '<img alt="" src="' + (it.imageUrl || "").replace(/\.webp$/, ".card.webp") + '"><div><small>Continue listening</small><b>' + it.title + '</b><div class="eb-cprog"><span class="eb-track"><i style="width:' + Math.round(best.pr.frac * 100) + '%"></i></span><span>' + Math.max(1, Math.round(best.pr.left / 60)) + ' min left</span></div></div><button type="button" aria-label="Resume">' + E.ICON.play + '</button>';
        c.dataset.slug = best.s;
        c.addEventListener("click", () => { location.href = "/article/" + best.s; });
        lib.prepend(c);
      }
    }
    lib.querySelectorAll(".item[data-eb-done]").forEach((item) => {
      if (item.dataset.ebB) return;
      item.dataset.ebB = "1";
      const thumb = item.querySelector(".thumb");
      const pr = E.progressOf(item.dataset.slug);
      if (thumb && pr.state === "going") {
        const bar = document.createElement("div");
        bar.className = "eb-coverbar";
        bar.innerHTML = "<i style='width:" + Math.round(pr.frac * 100) + "%'></i>";
        item.append(bar);
        const place = () => { bar.style.top = (thumb.offsetTop + thumb.offsetHeight - 4) + "px"; };
        place();
        new ResizeObserver(place).observe(thumb);
      }
    });
  }
  window.__ebLibHook = enhance;
  const t = setInterval(() => { if (window.__ebReady) { enhance(); clearInterval(t); } }, 50);
})();
