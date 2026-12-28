# Daily Word: scripture.ournightsky.us

GitHub Pages, branch main. One devotional a day, also read by the Our Night Sky apps.

- `devotionals/YYYY-MM-DD.json`: one file per day. The apps and the page read `content_markdown` (`# Title`, `## Scripture`, `## Reflection`, `## Prayer`). Never rename or move these files.
- `.github/workflows/generate-our-night-sky.yml`: runs twice a day and writes today's devotional if it is missing, plus tomorrow's, because GitHub can start scheduled runs many hours late.
- `generate-our-night-sky.js`: writes one devotional (`TARGET_DATE`).
- `build-archive.js`: writes `archive.json`, the list of dates and titles for the page.
- `index.html`: the page. Its colors, menu and buttons are copied from live.ournightsky.us (repo ONSLIVE, `src/page.html`). When the menu changes there, copy it here too. Photos are Greg's own, from OurNightSky_IMAGES, branch `live-stream`.
