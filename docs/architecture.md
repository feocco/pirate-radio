# Architecture

Pirate Radio is a local-first reader pipeline for monitored article sources,
pasted article URLs, and custom pasted text.

## Flow

1. Poll the configured RSS feeds. The default set is Pirate Wires and
   Hyperdimensional.

Parse drops a feed item when any enclosure type starts with `audio/`
before the service compares entries or sends a notification. Saved
library cards stay in the library. A pasted article URL skips this
filter.

2. Compare feed entries across sources against durable state.
3. Send a Home Assistant mobile notification through homelab-functions with
   stable Yes/No action IDs.
4. Listen for Home Assistant `mobile_app_notification_action` events over
   WebSocket.
5. On article approval, `extractStoryFromUrl` asks the X API, the public
   Substack fetch, and the Pirate Wires Playwright profile, in that order.
   Each extractor returns the story, declines the URL, or fails. A decline or
   a failure goes to `src/cloudExtract.ts`, which launches a Cursor Cloud Agent
   against `feocco/pirate-radio` without opening a PR, waits for a Story JSON
   artifact, and then uses the same story-to-TTS path. X links are included in
   that fallback. A Pirate Wires login failure stops there, because the
   logged-out page is only a preview.
   Custom text entries skip extraction and create a story object directly from
   title/body.
6. Store a local thumbnail for every article. `src/thumbnails.ts` uses the page image when one exists, and otherwise asks the xAI client for a picture. The article page loads that file from `/images/`. Library cards load `/images/<slug>.card.webp`, a WebP at most 600px on a side. Synthesize MP3 audio through the
   selected TTS provider, and optionally write word-timing alignment JSON.
7. Write story JSON, text, MP3, cached image, and a library manifest.
8. Send a ready notification with a direct link to the generated article page.
9. Authenticate through Authentik OIDC and serve a Tailnet-only reader UI with a library view, article detail pages,
   a recent-article queue, cached images, inline MP3 streaming, and saved
   playback position.

The first service run treats the current feed as a baseline and queues at most
one notification, which avoids a startup flood. Later polls only mark articles
seen when they are queued or decided.

Extraction fails closed when the persistent Playwright profile is not logged
into Pirate Wires. The service sends a failure notification, keeps the article
pending for retry, and avoids generating preview-length audio. When
`PIRATE_RADIO_REAUTH_URL` is configured, auth failures send a dedicated
login-required notification that opens the Tailnet-only reauth browser.

## Components

- `src/feed.ts`: source-aware RSS fetch and parsing.
- `src/server.ts`: service loop, HTTP reader routes, and action simulation.
- `src/auth.ts`: OIDC state/nonce/PKCE, opaque sessions, cookies, and group checks.
- `src/database.ts`: numbered Postgres migrations and app-owned user state.
- `src/backlog.ts`: RSS queue status and async conversion queue helpers.
- `src/cloudExtract.ts`: Cursor Cloud Agent extract for unknown hosts. The
  extract agent attaches `feocco/pirate-radio` so a repository-scoped
  `CURSOR_API_KEY` can create it, and it does not open a PR.
  `Agent.create` receives model id `grok-4.7` unless `PIRATE_RADIO_CLOUD_MODEL`
  sets another id. Host-adapter agents use the same id.
  The SDK client stays behind this module so the Cursor account can change
  without rewriting the queue.
- `src/cloudHosts.ts`: durable `cloud-hosts.json` fingerprints after a
  successful cloud extract. `propose-adapter` and `POST /admin/propose-adapter`
  launch a repo Cloud Agent that opens a declarative parser pull request and
  does not merge it. The agent is not given runtime secrets. That path is
  opt-in and does not block the first listen.
- `src/notifications.ts`: stable mobile action IDs.
- `src/haActions.ts`: Home Assistant WebSocket listener.
- `src/workflow.ts`: article decision handling.
- `src/assets.ts`: article image caching and asset content types.
- `src/alignment.ts`: xAI STT word-timing artifact writer (TTS timestamps preferred).
- `src/alignmentMatch.ts`: maps timed words onto article title, heading, and body spans.
- `src/tts/`: provider interface and xAI implementation.
- `src/library.ts`: durable manifest writer.
- `src/mediaPlayer.ts`: shared Shikwasa media player for library and article
  views, including metadata escaping, playback-progress wiring, and a Cast
  control that uses the audio element's Remote Playback API. Library players
  request no audio or progress until first play, then resume before saving.
  The article player preloads metadata and saved progress. Neither writes
  progress until the listener plays or seeks.
- `src/mediaPlayerCast.ts`: Cast button for Shikwasa's extra-controls menu.
  It stays hidden until Chrome reports a receiver. A failed or canceled Cast
  prompt snapshots and restores local playback position/rate so Chrome cannot
  wipe progress when no device is chosen. Stopping an active Cast session does
  not rewind to that pre-prompt snapshot. Progress writes are suppressed for
  the picker window, including a write already queued before the prompt. The player stays `fixed: static` so library pages do not pin
  every card to the viewport; width is constrained to the container so
  Shikwasa's own 640px layout and resize marquee can shrink on a phone.
- `src/progress.ts`: legacy JSON reader used only for cutover and rollback.
- `src/reader.ts`: library and article-page renderer with server-backed
  playback-position sync. The library page includes the add-article sheet.

## Queue

`GET /queue` and `GET /backlog` redirect to `/`. `/queue.json` marks articles as
converted by comparing feed slugs/source URLs with the library manifest, and
marks in-flight conversions from service memory. Posting to
`/queue/convert/<slug>` records the feed article in pending state and starts the
existing `accept` workflow in the background.

The library sheet accepts pasted Pirate Wires, Hyperdimensional, and Substack
`/p/...` article URLs plus X `/<username>/status/<id>` Article URLs and other
`https` article URLs. `POST /queue/convert-url` validates known article URL
patterns, records a minimal pending article, and starts the same background
conversion workflow. Unknown hosts use `sourceType: "cloud-extract"` and keep
the original URL as `sourceUrl` and `canonicalUrl`. Cloud-extract slugs include
the host so they do not collide with Pirate Wires, Substack, or each other.
The agent wait times out after 10 minutes. Optional first and last sentence
fields are stored on the pending article and passed to the extract agent.
X extraction uses `GET /2/tweets/<id>?tweet.fields=article,author_id` with an
app-only bearer token; the expanded X account display name becomes the author,
with the handle as a fallback. It does not depend on X page markup or a browser
session.
Completion/failure still comes through the normal phone notifications.
`/backlog` routes remain compatibility aliases.

`POST /queue/convert-text` accepts custom title/text entries.
validates the title/body, writes a generated story JSON/text file, synthesizes
audio, appends the item to the library manifest, and sends the normal ready or
failure notification. Custom text does not require Pirate Wires login.

## Identity and application data

Authentik proves identity; Pirate Radio keys users by immutable OIDC
`(issuer, subject)` and refreshes username, display name, email, and group
snapshots on login. Authentik groups grant coarse member/admin access. Internal
application user ids own progress and submissions, so email or username changes
cannot move rows. The user snapshot remains after an IdP account disappears so
historical attribution remains readable.

The header's repo-local account menu shows the current username and links to
Authentik's central profile editor. Logout revokes the Pirate Radio session and
continues through the provider's end-session endpoint; Pirate Radio does not
duplicate identity settings UI.

Postgres owns users, hashed sessions, one-time OIDC transactions, per-user
progress/completion, submissions, and migration receipts. One shared filesystem
library still owns MP3, story JSON/text, images, alignment, `index.json`,
RSS `state.json`, and `cloud-hosts.json`. `progress.json` is retained only as
migration/rollback input.
Story JSON and `index.json` preserve an optional article author. Feed metadata
backs RSS conversions; pasted HTML uses page author metadata; missing authors
remain absent rather than displaying an unknown placeholder.

Administrators can remove an article from the active manifest from its article
page. Deletion first copies the generated files and a pre-delete manifest into
`trash/<timestamp>-<slug>/`; Postgres progress and submission history remain
untouched. This keeps the common action simple while leaving an operator
recovery path.

The browser may fall back to user-keyed `localStorage` if a progress read fails,
but normal cross-device state is `GET/PUT /progress/<slug>` in Postgres.

## Alignment

xAI speech generation can return word timing metadata when
`with_timestamps` is enabled on TTS. Alignment is on unless
`PIRATE_RADIO_ENABLE_ALIGNMENT=false`. Synthesis timestamps are preferred.
When they are unavailable, the generated MP3 is sent to xAI speech-to-text.
The article page matches those timed words to title, heading, and body spans
and highlights the spoken word while audio plays. Articles without alignment
JSON stay ordinary reading pages.
