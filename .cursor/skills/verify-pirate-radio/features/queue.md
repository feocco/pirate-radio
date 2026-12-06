# Queue

The library adds an article from a bottom sheet. `GET /queue` and `GET /backlog` redirect to `/`. Conversion of a pasted URL is proved on the hermetic QA stack, not by submitting the scratch stack.

## Sub-features

- `add-sheet` shows the Add button, an empty link field, and `Paste link from clipboard?`.
- `queue-redirect` sends `/queue` to the library.
- `queue-feed` is `GET /queue.json`. It lists `Inside Micron's Attempts` and omits the filtered morning-takes row.
- `queue-submissions` is `GET /submissions.json`. It lists the seeded articles as `succeeded` by `demo.reader`.
- `queue-convert` submits the Harbor Lights fixture from the sheet and opens the finished article. This sub-feature uses `npm run qa` only.

## How to get to it (user POV)

- On the library, choose `Add`, or press Ctrl K or Cmd K. The path stays `/`.
- The field is empty when the sheet opens. Choose `Paste link from clipboard?` or paste into the field. Do not expect the page to read the clipboard on open.
- A bookmark to `/queue` lands on `/`.

## Driving it with verify-pirate-radio

Preconditions:

- For the scratch page, doctor prints `doctor ok` and the issuer feed is the only configured feed.
- For conversion, Postgres has `pirate_radio_qa` from `bash scripts/dev/start.sh`. Stop if a QA run is already using that database.

- **Open the sheet.** Run `npm run verify:drive -- queue`. The script signs in, opens `/queue`, and waits until the path is `/`.
- **See the sheet.** `#add-url` is empty. `#add-clipboard` reads `Paste link from clipboard?`. `#add-submit` is disabled. The script does not submit.
- **See the feed snapshot.** `GET /queue.json` lists `Inside Micron's Attempts` with `converted` false and omits `Monday: Three Morning Takes`.
- **See seeded history.** `GET /submissions.json` lists `The Quiet Return of the Generalist Engineer` with status `succeeded` and `submittedByUsername` `demo.reader`.
- **Proof of the sheet.** `queue.png` shows the open sheet. `Add to queue` has not been activated.
- **Convert a fixture URL.** From the repo root, run `npm run qa`. Playwright signs in to `/` as `qa.reader`, opens the sheet on a 390px viewport, then on a 1280px viewport uses the clipboard chip, waits until `#add-preview-title` is `Harbor Lights After Midnight`, chooses `#add-submit`, and waits until `#add-status` starts with `Queued.`. The article URL becomes `/article/<slug>`, `h1` is `Harbor Lights After Midnight`, `#story-body` contains the pier sentence and the ferry sentence, and `#article-player .shk-time_duration` is not `00:00`. A second test opens `/queue` and `/backlog` and lands on `/`.
- **QA proof.** The run writes `output/qa/test-results/**/reader-article.png`. The log line starts with `[qa] PASS`.

## Gotchas

- Choosing `Add to queue` on the scratch stack starts real extraction. Launch removed the xAI key, so TTS fails or hangs, and a public URL may still be fetched. Treat a clicked button as a failed run.
- `npm run qa` is the conversion proof because `tests/qa/network-stub.mjs` answers the fixture host and `https://api.x.ai` on loopback. The scratch stack does not load that stub.
- QA uses free ports and `pirate_radio_qa`. It does not read `output/qa/verify/state.json`. Do not point QA `DATABASE_URL` at the scratch `databaseName`.
- The second QA test rejects bearer and `X-API-Key` calls. Do not change that test to make a token pass.
- `PIRATE_RADIO_QA_EVIDENCE=1` adds a trace and a video. The teardown redacts cookies. Do not commit `output/`.
