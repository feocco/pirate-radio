import { playableDurationSeconds, type LibraryItem } from "./library.js";
import { CastPlayback } from "./mediaPlayerCast.js";
import { ACCENT } from "./theme.js";

export interface MediaPlayerTrack {
  slug: string;
  title: string;
  sourceName: string;
  audioUrl: string;
  coverUrl?: string;
  durationSeconds?: number;
}

export function mediaPlayerTrack(item: LibraryItem): MediaPlayerTrack {
  const track: MediaPlayerTrack = {
    slug: item.slug,
    title: item.title,
    sourceName: item.sourceName || "Unknown Source",
    audioUrl: item.audioUrl,
  };
  const durationSeconds = playableDurationSeconds(item.durationSeconds);
  if (durationSeconds !== undefined) track.durationSeconds = durationSeconds;
  if (typeof item.imageUrl === "string" && item.imageUrl.startsWith("/images/")) {
    track.coverUrl = item.imageUrl;
  }
  return track;
}

export function serializeMediaPlayerTrackForScript(track: MediaPlayerTrack): string {
  return JSON.stringify(track).replace(/[<>&\u2028\u2029]/g, (character) => {
    if (character === "<") return "\\u003c";
    if (character === ">") return "\\u003e";
    if (character === "&") return "\\u0026";
    if (character === "\u2028") return "\\u2028";
    return "\\u2029";
  });
}

export function renderMediaPlayerAssets(): string {
  return `<link rel="stylesheet" href="/vendor/shikwasa/style.css">
  <script src="/vendor/shikwasa/shikwasa.iife.js"></script>`;
}

export function renderMediaPlayerClient(userId?: string): string {
  const progressUserId = JSON.stringify(userId ?? "anonymous");
  return `
    const progressUserId = ${progressUserId};
    const progressTimers = new Map();
    const progressCache = new Map();
    const progressInflight = new Map();
    let progressMapReady = false;
    const keyFor = (slug) => "pirate-radio-position:" + progressUserId + ":" + slug;

    function escapePlayerText(value) {
      return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function trustedCoverUrl(url) {
      return typeof url === "string" && url.startsWith("/images/") ? url : undefined;
    }

    function playableDuration(value) {
      return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
    }

    function mediaPlayerTrack(item) {
      const track = {
        slug: item.slug,
        title: item.title,
        sourceName: item.sourceName || "Unknown Source",
        audioUrl: item.audioUrl,
      };
      const coverUrl = trustedCoverUrl(item.imageUrl);
      if (coverUrl) track.coverUrl = coverUrl;
      const durationSeconds = playableDuration(item.durationSeconds);
      if (durationSeconds !== undefined) track.durationSeconds = durationSeconds;
      return track;
    }

    function applySavedProgress(audio, value) {
      const saved = Number(value || 0);
      if (Number.isFinite(saved) && saved > 0 && saved < audio.duration) {
        audio.currentTime = saved;
        return true;
      }
      return false;
    }

    function applyProgressMap(items) {
      const next = items && typeof items === "object" && !Array.isArray(items) ? items : {};
      window.__pirateRadioSavedProgress = next;
      progressCache.clear();
      progressMapReady = true;
      for (const slug of Object.keys(next)) {
        const row = next[slug];
        progressCache.set(slug, row ? row.positionSeconds : undefined);
      }
    }

    function ensureSavedProgressMap() {
      if (window.__pirateRadioSavedProgress) {
        applyProgressMap(window.__pirateRadioSavedProgress);
        return Promise.resolve(window.__pirateRadioSavedProgress);
      }
      if (!window.__pirateRadioSavedProgressRequest) {
        window.__pirateRadioSavedProgressRequest = fetch("/progress", { cache: "no-store" })
          .then((response) => {
            if (!response.ok) throw new Error("Could not load progress");
            return response.json();
          })
          .then((payload) => {
            const items = payload && payload.items && typeof payload.items === "object" && !Array.isArray(payload.items)
              ? payload.items
              : {};
            applyProgressMap(items);
            return window.__pirateRadioSavedProgress;
          })
          .catch((error) => {
            window.__pirateRadioSavedProgressRequest = undefined;
            throw error;
          });
      }
      return window.__pirateRadioSavedProgressRequest.then((items) => {
        applyProgressMap(items || window.__pirateRadioSavedProgress || {});
        return window.__pirateRadioSavedProgress || {};
      });
    }

    function readSavedProgress(slug) {
      if (progressCache.has(slug)) return Promise.resolve(progressCache.get(slug));
      if (progressMapReady) return Promise.resolve(undefined);
      const existing = progressInflight.get(slug);
      if (existing) return existing;
      const pending = fetch("/progress/" + encodeURIComponent(slug), { cache: "no-store" })
        .then((response) => {
          if (response.status === 404) return null;
          if (!response.ok) throw new Error("progress");
          return response.json();
        })
        .then((progress) => {
          const position = progress?.positionSeconds;
          progressCache.set(slug, position);
          return position;
        }, () => undefined)
        .finally(() => progressInflight.delete(slug));
      progressInflight.set(slug, pending);
      return pending;
    }

    let suppressProgressSaves = false;

    function saveProgress(slug, audio, immediate = false, ended = false) {
      if (suppressProgressSaves) return;
      if (!audio || !Number.isFinite(audio.currentTime)) return;
      localStorage.setItem(keyFor(slug), String(audio.currentTime));
      progressCache.set(slug, audio.currentTime);
      clearTimeout(progressTimers.get(slug));
      const write = () => {
        if (suppressProgressSaves) return;
        fetch("/progress/" + encodeURIComponent(slug), {
          method: "PUT",
          headers: { "content-type": "application/json" },
          keepalive: immediate,
          body: JSON.stringify({
            positionSeconds: audio.currentTime,
            durationSeconds: Number.isFinite(audio.duration) ? audio.duration : undefined,
            ended,
          }),
        }).catch(() => {});
      };
      if (immediate) {
        write();
      } else {
        progressTimers.set(slug, setTimeout(write, 2500));
      }
    }

    const livePlayers = [];
    function pauseOtherPlayers(audio) {
      for (const other of livePlayers) {
        if (other !== audio && !other.paused) other.pause();
      }
    }

    function mountMediaPlayer(container, track, mode) {
      if (mode !== "library" && mode !== "article" && mode !== "dock") {
        throw new Error("Unsupported media player mode");
      }
      const { Player } = window.Shikwasa;
      const title = escapePlayerText(track.title);
      const artist = escapePlayerText(track.sourceName);
      const cover = trustedCoverUrl(track.coverUrl) ?? null;
      const eager = mode === "article" || mode === "dock";
      const player = new Player({
        container,
        fixed: { type: "static" },
        themeColor: ${JSON.stringify(ACCENT)},
        download: true,
        preload: eager ? "metadata" : "none",
        speedOptions: [0.75, 1, 1.25, 1.5, 1.75, 2],
        audio: {
          title,
          artist,
          cover,
          src: track.audioUrl,
        },
      });
      // Shikwasa replaces either label on durationchange after the file loads.
      // Duration stays off the audio config so an unstarted card is not seekable.
      // A saved position sets the known duration on the player so the bar paints before the file loads.
      if (track.durationSeconds === undefined) {
        container.querySelector(".shk-time_duration").textContent = "--:--";
      } else {
        player.ui.setTime("duration", track.durationSeconds);
      }
      const audio = player.audio;
      livePlayers.push(audio);
      audio.disableRemotePlayback = false;
      ${CastPlayback.toString()}
      const detachCast = CastPlayback.attach(player, {
        onPromptStart() {
          suppressProgressSaves = true;
          clearTimeout(progressTimers.get(track.slug));
          progressTimers.delete(track.slug);
        },
        onPromptEnd() { suppressProgressSaves = false; },
      });
      let state = "idle";
      let userAdjusted = false;
      let ignoreSeeked = 0;
      let saveAfterRestore = false;
      const listeners = [];
      const listen = (target, type, handler, options) => {
        target.addEventListener(type, handler, options);
        listeners.push(() => target.removeEventListener(type, handler, options));
      };
      const next = (type) => new Promise((resolve) => listen(audio, type, resolve, { once: true }));
      const save = (immediate = false, ended = false) => {
        if (state === "listening") saveProgress(track.slug, audio, immediate, ended);
      };
      const finitePosition = (value) => {
        const saved = Number(value || 0);
        return Number.isFinite(saved) && saved > 0 ? saved : undefined;
      };
      function paintSaved(value) {
        const saved = finitePosition(value);
        const duration = playableDuration(track.durationSeconds);
        if (saved === undefined || !duration || saved >= duration) return false;
        if (player._canplay) ignoreSeeked += 1;
        player._audio.duration = duration;
        player.seekable = true;
        player.seek(saved);
        return true;
      }
      function showSaved() {
        if (state === "idle" && !userAdjusted) paintSaved(localStorage.getItem(keyFor(track.slug)));
        readSavedProgress(track.slug).then((position) => {
          if (state !== "idle" || userAdjusted) return;
          paintSaved(position);
        });
      }
      function noteSeek() {
        if (state === "idle" && player.seekable) userAdjusted = true;
      }
      // Shikwasa starts a seek on touchstart and maps the finger's x position.
      // The listen dock is translucent, so article words sit under the bar and
      // a vertical pan that begins on those words seeks. Keep tap and
      // horizontal drag. Let a vertical pan scroll the page.
      function guardVerticalScrubberScroll() {
        const bar = player.ui.barWrap;
        if (!bar) return;
        bar.style.touchAction = "pan-y";
        let gesture = null;
        const touchPoint = (event) => {
          const touch = (event.changedTouches && event.changedTouches[0]) || (event.touches && event.touches[0]);
          return touch ? { x: touch.clientX, y: touch.clientY } : null;
        };
        const seekToTouch = (point) => {
          if (!player.seekable || !point) return;
          const percent = player.ui.getPercentByPos({ clientX: point.x });
          player.seek(percent * player.duration);
        };
        bar.addEventListener("touchstart", (event) => {
          const start = touchPoint(event);
          if (!start) return;
          gesture = { x: start.x, y: start.y, mode: "pending" };
          event.stopImmediatePropagation();
        }, { capture: true, passive: true });
        bar.addEventListener("touchmove", (event) => {
          if (!gesture) return;
          const next = touchPoint(event);
          if (!next) return;
          const dx = next.x - gesture.x;
          const dy = next.y - gesture.y;
          if (gesture.mode === "pending" && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
            gesture.mode = Math.abs(dx) > Math.abs(dy) ? "seek" : "scroll";
          }
          if (gesture.mode === "seek") {
            event.preventDefault();
            event.stopImmediatePropagation();
            player._dragging = true;
            player.ui.setProgress(null, player.ui.getPercentByPos({ clientX: next.x }), player.duration);
          }
        }, { capture: true, passive: false });
        const endGesture = (event) => {
          if (!gesture) return;
          const mode = gesture.mode;
          const end = touchPoint(event);
          gesture = null;
          event.stopImmediatePropagation();
          player._dragging = false;
          if (mode === "scroll") return;
          noteSeek();
          seekToTouch(end);
        };
        bar.addEventListener("touchend", endGesture, { capture: true });
        bar.addEventListener("touchcancel", () => {
          gesture = null;
          player._dragging = false;
        }, { capture: true });
      }
      guardVerticalScrubberScroll();
      listen(player.ui.barWrap, "pointerdown", noteSeek);
      listen(player.ui.fwdBtn, "click", noteSeek);
      listen(player.ui.bwdBtn, "click", noteSeek);
      listen(player.ui.handle, "keydown", noteSeek);
      async function restore() {
        state = "restoring";
        const saved = readSavedProgress(track.slug);
        const serverPosition = finitePosition(await saved);
        if (audio.readyState < 1) await next("loadedmetadata");
        const position = userAdjusted ? Number(player._initSeek) : (serverPosition ?? finitePosition(localStorage.getItem(keyFor(track.slug))));
        if (state !== "restoring") return;
        const before = audio.currentTime;
        if (applySavedProgress(audio, position)) {
          if (audio.currentTime !== before) {
            ignoreSeeked += 1;
            await next("seeked");
          }
        }
        if (state !== "restoring") return;
        const pausedDuringRestore = saveAfterRestore;
        saveAfterRestore = false;
        state = audio.paused ? "ready" : "listening";
        if (pausedDuringRestore && audio.paused && audio.currentTime > 0) saveProgress(track.slug, audio, true);
      }
      listen(audio, "play", () => {
        pauseOtherPlayers(audio);
        if (state === "idle") {
          const muted = audio.muted;
          audio.muted = true;
          Promise.race([restore(), new Promise((resolve) => setTimeout(resolve, 3000))]).finally(() => { audio.muted = muted; });
        } else if (state === "ready") {
          state = "listening";
        }
        if (typeof player.initMediaSession === "function") player.initMediaSession();
      });
      listen(audio, "seeked", () => {
        if (ignoreSeeked > 0) {
          ignoreSeeked -= 1;
          return;
        }
        if (state === "ready") state = "listening";
        save(true);
      });
      listen(audio, "timeupdate", () => save());
      listen(audio, "pause", () => {
        if (state === "restoring") saveAfterRestore = true;
        else save(true);
      });
      listen(audio, "ended", () => save(true, true));
      listen(window, "pagehide", () => save(true));
      showSaved();
      if (eager) restore();
      requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
      function destroy() {
        save(true);
        state = "closed";
        clearTimeout(progressTimers.get(track.slug));
        progressTimers.delete(track.slug);
        const liveIndex = livePlayers.indexOf(audio);
        if (liveIndex >= 0) livePlayers.splice(liveIndex, 1);
        // Shikwasa's teardown fires pause and timeupdate at 0, so listeners come off first.
        for (const remove of listeners) remove();
        player.destroy();
        detachCast();
      }
      return { player, audio, destroy };
    }
`;
}
