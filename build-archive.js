// build-archive.js
// Writes archive.json: [["2026-12-28","The Dust That Catches Fire"], ...], newest first.
// The page reads it for the "Earlier devotionals" list. The daily workflow runs this after writing devotionals.
import fs from "fs";

const out = [];
for (const f of fs.readdirSync("devotionals").sort().reverse()) {
  const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
  if (!m) continue;
  let d;
  try { d = JSON.parse(fs.readFileSync(`devotionals/${f}`, "utf8")); }
  catch { console.warn(`Skipped ${f}: not readable`); continue; }
  const h = (d.content_markdown || "").match(/^#\s+(.+)$/m);
  const title = (d.title || (h && h[1]) || "Daily devotional").replace(/[*_]/g, "").replace(/^title:\s*/i, "").replace(/^["“](.*)["”]$/, "$1").trim();
  out.push([m[1], title]);
}
fs.writeFileSync("archive.json", "[\n" + out.map(x => JSON.stringify(x)).join(",\n") + "\n]\n");
console.log(`archive.json: ${out.length} devotionals`);
