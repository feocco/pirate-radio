
(() => {
  const E = window.__eb;
  function init() {
    if (E.isArticle) {
      const el = document.querySelector(".player-panel .eb-player");
      if (!el || el.dataset.wired) return;
      el.dataset.wired = "1";
      const ra = E.readAlong();
      const p = E.wirePlayer(el, E.slug, {
        onPlay(on) { if (on && ra) { ra.start(); ra.paint(p.t / p.dur); } },
        onTime(t) { if (ra && p.playing) ra.paint(t / p.dur); },
      });
    }
  }
  const t = setInterval(() => { if (window.__ebReady) { init(); if (!E.isArticle || document.querySelector(".eb-player[data-wired]")) clearInterval(t); } }, 50);
})();
