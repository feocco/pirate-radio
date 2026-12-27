# Reader look

The signed-in library and article pages use Joe's Reader look: rounded article cards, a persistent listen dock as the single resume surface, Inter and Newsreader, and a light or dark theme.

## Sub-features

- `look-continue` shows the most recent in-progress seeded article on the listen dock, with time left. The library does not also render a Continue listening card. Resume from the dock starts that article at the saved position. Before playback, the dock minutes-left matches saved progress on the library and on the article, including after in-app navigation.
- `look-cards` draws rounded corners on library article cards. The Add button keeps its current look.
- `look-dock` keeps one listen dock on the library and the article. Play, pause, and progress work. Opening the dock title opens that article. Library to article to library does not restart the audio. On the article page, with the dock playing, the time readout stays fully inside the dock and uncovered at 412px, 768px, 900px, 1024px, 1280px, and 1440px. At the desktop widths the scrubber track is at least half the dock width.
- `look-dock-clear` leaves the last library card and the article end reachable above the dock, including with an iOS safe-area inset.
- `look-type` uses Inter for UI and Newsreader for article body. Both faces are self-hosted with `font-display: swap`. No third-party font CDN.
- `look-theme` defaults to `prefers-color-scheme`, toggles from the account menu, persists across reload, and meets WCAG AA contrast in both modes. Dark mode uses the warm night palette and a glow on the current read-along word.
- `look-follow` keeps the spoken line centered while the dock is on screen.

## How to get to it (user POV)

- Sign in and open `/`.
- Play from the listen dock to resume the in-progress article.
- Open an article, then return to the library, without expecting the audio to restart.
- Open the account menu labeled `Account menu for demo.reader` and choose the theme control.
- Play an article and watch the spoken word stay near the center of the visible page.

## Driving it with verify-pirate-radio

Preconditions:

- Doctor prints `doctor ok`.
- The scratch library has the three seed slugs. `regulators-discover-the-data-center` is seeded in progress at 42 of 210 seconds. `return-of-the-generalist-engineer` is seeded complete. `notes-on-shipping-audio` has no progress row.
- You are on the `localhost` origin from the state file.

- **Dock resume.** Run `npm run verify:drive -- look`. At 412px and 1280px `#listen-dock` names `Regulators Discover the Data Center` and shows time left. `#continue-listening` is absent. Resume from the dock play control starts `#listen-dock` audio at about 42 seconds.
- **Rounded cards.** Each `.item` has a computed `border-radius` of at least 16px.
- **Dock persist.** Start the dock, open the regulators article, return to the library. `#listen-dock` stays mounted, `audio.paused` stays false, and `currentTime` does not jump back to the start.
- **Dock controls.** Play, pause, and the progress bar change playback. The dock title link opens `/article/regulators-discover-the-data-center`.
- **Article dock layout.** Open `/article/regulators-discover-the-data-center` and play the dock. At 768px, 900px, 1024px, 1280px, 1440px, and 412px the time readout sits inside `#listen-dock`, `scrollHeight` is at most `clientHeight`, and the readout is not covered. At the desktop widths `.shk-bar` is at least half the dock width. `look.json` records `articleDockLayout`. Screenshots are `look-article-dock-768.png`, `look-article-dock-900.png`, `look-article-dock-1024.png`, `look-article-dock-1280.png`, `look-article-dock-1440.png`, and `look-article-dock-412.png`.
- **Dock clearance.** After scrolling to the last `.item` and to the end of `#story-body`, those nodes sit fully above `#listen-dock`. Repeat with `env(safe-area-inset-bottom)` simulated at 34px.
- **Read-along with dock.** On the generalist article, play until `.word.current` exists. The word center stays in the middle band of the viewport above the dock.
- **Theme.** With no stored choice, the page follows `prefers-color-scheme`. The account menu control `#theme-toggle` switches immediately. Reload keeps the choice. Contrast of body text, muted text, and accent-on-paper is at least 4.5:1. `npm test -- tests/theme-contrast.test.ts` is the automated contrast check.
- **Fonts.** Computed `font-family` on `body` includes Inter. `#story-body` includes Newsreader. Font files load from this origin under `/fonts/`. Layout shift from the swap stays at or below 0.1.
- **Proof.** `look.json` records the continue slug, resume position, dock persistence, clearance, article dock layout, theme, contrast, and font families. Screenshots `look-library-412-light.png`, `look-library-412-dark.png`, `look-library-1280-light.png`, `look-library-1280-dark.png`, `look-article-412-light.png`, `look-article-412-dark.png`, `look-article-1280-light.png`, `look-article-1280-dark.png`, and the six `look-article-dock-*.png` files. `drive.log` ends with `ok look`.

`npm test -- tests/reader-look.browser.test.ts` repeats the same checks against the seed articles on a scratch server.

## Gotchas

- Dock resume uses `updatedAt`. Seed writes the generalist completion first and the regulators row second, so regulators is the current in-progress article.
- A completed article is not the dock resume choice, even if it is the most recent progress row.
- Before playback, dock minutes-left come from the shared saved-progress map, not from the audio clock at `currentTime` 0.
- `#article-player` lives inside `#listen-dock`. Existing play, pause, and duration checks still use that id.
- Card compact players stay on the library. Starting a card player pauses the dock, and starting the dock pauses card players. Persistence proof uses the dock.
- Same-origin library and article links swap `#reader-page` and keep `#listen-dock`. A full reload still works.
- Theme storage key is `pirate-radio-theme` with values `light` or `dark`. No stored value means follow the system.
- Do not click `Add to queue`, `Delete article`, or `Propose adapter PR`.
