# Alignment backfill

Library articles that already have audio can gain read-along highlighting without regenerating the MP3. The backfill command writes `alignment/<slug>.json` and sets `hasAlignment` on that item.

## Sub-features

- `alignment-backfill-dry-run` lists articles whose alignment file or `hasAlignment` flag is missing and writes nothing.
- `alignment-backfill-idempotent` skips an article that already has a valid alignment file and `hasAlignment: true`.
- `alignment-backfill-refresh` makes `refreshLibraryArticle` write alignment for a legacy MP3, including when audio is regenerated.
- `alignment-backfill-highlight` opens a seeded article that already has alignment and checks live word highlighting.

## How to get to it (user POV)

- An admin refreshes an existing article, or runs `npm run backfill:alignment`.
- A member opens that article and presses play. Spoken words highlight from the new alignment JSON.

## Driving it with verify-pirate-radio

Preconditions:

- Doctor prints `doctor ok`.
- The scratch library directory is the `libraryDir` in the state file.
- Do not point this step at a deployed host. Do not set `XAI_API_KEY` on the scratch stack.

- **Unit refresh and backfill.** Run `npm test -- tests/refresh-alignment.test.ts tests/backfill-alignment.test.ts tests/alignment.test.ts`. Refresh writes alignment when audio stays in place and when audio is regenerated. Backfill skips ready items, honors `--slug`, `--limit`, and `--dry-run`, and continues after one failure.
- **Dry-run the scratch library.** Copy `libraryDir` to a temp directory. Delete `alignment/notes-on-shipping-audio.json` in the copy and set that item's `hasAlignment` to false in the copy of `index.json`. Run `npm run backfill:alignment -- --dry-run --library-dir <copy>`. The JSON report has `processed` 1 and `failed` []. The copy still has no `alignment/notes-on-shipping-audio.json`.
- **Idempotent dry-run.** Run the same dry-run against the unmodified scratch `libraryDir`. The report has `processed` 0 and `skipped` 3.
- **Live highlighting.** Run `npm run verify:drive -- read-along`. The seeded generalist article still highlights spoken words from its alignment JSON.

## Gotchas

- The scratch stack has no xAI key. Dry-run is the local backfill proof. The write path is proved by the unit tests with a mock transcriber.
- `notes-on-shipping-audio` is a valid dry-run target because a missing alignment file must not break ordinary reading.
- Do not run a live backfill against `output/library` or a deployed host from this skill.
