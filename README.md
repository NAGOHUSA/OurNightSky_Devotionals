# Daily Word: scripture.ournightsky.us

GitHub Pages, branch main. One devotional a day, also read by the Our Night Sky apps.

- `devotionals/YYYY-MM-DD.json`: one file per day. The apps and the page read `content_markdown` (`# Title`, `## Scripture`, `## Reflection`, `## Prayer`). Never rename or move these files.
- `.github/workflows/generate-our-night-sky.yml`: runs twice a day and writes today's devotional if it is missing, plus tomorrow's, because GitHub can start scheduled runs many hours late.
- `generate-our-night-sky.js`: writes one devotional (`TARGET_DATE`).
- `build-archive.js`: writes `archive.json`, the list of dates and titles for the page.
- `index.html`: the page. Its colors, menu and buttons are copied from live.ournightsky.us (repo ONSLIVE, `src/page.html`). When the menu changes there, copy it here too. Photos are Greg's own, from OurNightSky_IMAGES, branch `live-stream`.

## How a devotional is checked (2026-12-28)

- `checks.js` looks up the verse in `bible/bsb.txt` (Berean Standard Bible, public domain, bereanbible.com). The AI never quotes Scripture from memory. ESV and NIV are not used here: their free terms don't cover an app with ads.
- It also calculates the evening sky for the date (Moon, planets, bright stars, showers, eclipses).
- A second AI call, run twice, fact-checks every sentence. Problems go back to the writer. If a devotional never comes out clean, nothing is published, the run fails, and the next run tries again.
- Run the workflow by hand with `mode`: `review` (check a published one), `try` (write one without saving), `test` (planted mistakes in `checker-tests.json`; run it after changing a prompt or AI service).
