# Read-along

The article page highlights the spoken word while audio plays, using the library alignment JSON. Idle reading stays unchanged.

## Sub-features

- `read-along-idle` keeps every title, heading, and body word at full opacity before play, while paused, and after ended.
- `read-along-spotlight` dims non-active words, keeps the active sentence crisp, and marks the active word with no layout shift. Light mode uses an inset underline. Dark mode uses a glow.
- `read-along-sync` highlights title, heading, and body words from the alignment timestamps, including the spoken title.
- `read-along-select` leaves text selection and link clicks alone. A click on a word does not seek.
- `read-along-scroll` keeps the active word near the viewport center above `#listen-dock`. Follow scrolls only when the word leaves the middle 40% band, then eases it back to about 42% from the top. A manual scroll pauses follow and shows `Resume following`. That button returns to the word, resumes follow, and hides.
- `read-along-theme` keeps the spotlight readable in light mode and dark mode. Dark mode uses a glow on `.word.current`.
- `read-along-match` maps timed words to DOM words by normalized text, including numbers, abbreviations, punctuation, and split or merged tokens.

## How to get to it (user POV)

- Sign in, open `The Quiet Return of the Generalist Engineer`, and press play on the listen dock.
- Pause, seek, or let the track end.
- Scroll away while listening, then choose `Resume following`.
- Select a sentence, or click a word, without expecting the audio to jump.

## Driving it with verify-pirate-radio

Preconditions:

- Doctor prints `doctor ok`.
- The scratch library has `alignment/return-of-the-generalist-engineer.json` with a non-empty `words` array.
- The generalist story JSON has a heading block `The tide turns`.
- You are on the `localhost` origin from the state file.

- **Unit match.** Run `npm test -- tests/alignment-match.test.ts tests/reader.test.ts tests/alignment.test.ts tests/tts.test.ts`. The match tests cover title offset, headings, numbers, abbreviations, punctuation, multi-chunk offsets, and STT fallback writes.
- **Open and idle.** Run `npm run verify:drive -- read-along`. The script signs in, opens `/article/return-of-the-generalist-engineer`, waits for `GET /alignment/return-of-the-generalist-engineer.json` `200`, and checks that title, heading, and body words exist. Before play, computed opacity of those words is `1`. There is no `Resume following` button.
- **Play and spotlight.** Click `#article-player .shk-btn_toggle` in `#listen-dock`. Wait until the player is playing. Non-active words have opacity near `0.34`. The active sentence stays at opacity `1`. In light mode the active `.word.current` has an inset accent underline. In dark mode it has a glow. The bounding box of a nearby word does not move.
- **Sync.** Pause. Seek the article audio to the start of the first title word, then the heading word `tide`, then the body word `specialization`. After each seek and a short play, `.word.current` is that word. The first body word is not highlighted while the title is speaking.
- **Pause restores reading.** Pause. Every `.word` returns to opacity `1`.
- **Selection.** Drag-select a body sentence. `window.getSelection()` is non-empty. Click a word. `audio.currentTime` does not jump to that word.
- **Follow and override.** Use a short viewport so later sentences sit below the fold. Play from a late body word. The active word sits in the middle 40% band of the viewport above `#listen-dock`. Dispatch a wheel or touch scroll away. Follow stops and `Resume following` appears. Click it. The active word returns to the middle band, follow resumes, and the button hides.
- **Themes.** Repeat the playing spotlight check with `prefers-color-scheme: light` and `dark`. Save `read-along-light.png` and `read-along-dark.png`.
- **Proof.** `read-along.json` records the alignment word count, the three synced words, the idle and playing opacities, the selection result, and the resume-following result. `drive.log` ends with `ok read-along`.

`npm run verify:drive -- all` runs this step after `article`.

## Gotchas

- Seed audio is the committed MP3. The scratch stack has no xAI key. Alignment JSON is a fixture timed against that file's duration, not a live TTS call.
- An article ingested before alignment was enabled has no highlight until refresh or `backfill-alignment` writes `alignment/<slug>.json`. That path is in [alignment-backfill.md](./alignment-backfill.md).
- Shikwasa does not put an `<audio>` node in the article DOM. Drive play and pause with `#article-player .shk-btn_toggle`, read time from `.shk-time_now`, and seek with `.shk-bar`.
- A short desktop viewport can keep the whole seed article on screen. Use a short viewport for the scroll checks.
- `notes-on-shipping-audio` may have no alignment file. That article must stay fully opaque and must not load a missing highlight script as a page error.
- Do not click `Delete article`. Do not point this step at a deployed host.
