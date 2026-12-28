// repair-archive.js: checks devotionals already published and corrects only what is wrong.
// Skips any that already carry a scripture_check. Writes repair-report.json (what was wrong, before and after).
import fs from "fs";
import { lookup, scriptureBlock, hardProblems, skyFacts } from "./checks.js";
import { ask, review, WRITER } from "./ai.js";

const from = process.env.FROM || "2025-01-01", to = process.env.TO || "2099-01-01", limit = +(process.env.LIMIT || 9999);
const files = fs.readdirSync("devotionals").filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f) && f.slice(0, 10) >= from && f.slice(0, 10) <= to).sort().reverse()
  .filter(f => !JSON.parse(fs.readFileSync(`devotionals/${f}`, "utf8")).scripture_check).slice(0, limit);
const report = fs.existsSync("repair-report.json") ? JSON.parse(fs.readFileSync("repair-report.json", "utf8")) : {};

// Same reading as the page: headings may repeat, or hold the verse themselves
function split(d) {
  const s = { scripture: "", reflection: "", prayer: "" };
  let title = d.title || "", at = "reflection";
  if (!d.content_markdown) return { title, scripture: d.scriptureReference || "", reflection: d.content || "", prayer: "" };
  for (const l of d.content_markdown.split("\n")) {
    const h = l.match(/^#+\s*(.*)/), k = h && h[1].match(/^\W*(scripture|reflection|prayer)\b\W*(.*)/i);
    if (k) { at = k[1].toLowerCase(); s[at] += "\n\n" + k[2]; }
    else if (h && /^#\s/.test(l) && !title) title = h[1];
    else s[at] += "\n" + (h ? h[1] : l.replace(/^>\s?/, ""));
  }
  for (const k in s) s[k] = s[k].replace(/\n{3,}/g, "\n\n").trim();
  return { title: title.replace(/[*_"“”]/g, "").replace(/^title:\s*/i, "").trim(), ...s };
}
function findRef(text) {
  for (const m of text.replace(/(\d)[a-c]\b/g, "$1").matchAll(/((?:[1-3] )?[A-Z][a-z]+(?: [Oo]f [A-Z][a-z]+)?) (\d+:\d[\d,–— -]*)/g)) {
    const p = lookup(`${m[1]} ${m[2].replace(/[\s,–—-]+$/, "")}`);
    if (p) return p;
  }
  return null;
}
const build = (x, p) => `# ${x.title}\n\n## Scripture\n${p ? scriptureBlock(p) : x.scripture}\n\n## Reflection\n${x.reflection}\n\n## Prayer\n${x.prayer}`;
// Dashes and length are style, not mistakes: old devotionals keep theirs
const mistakes = (md, old) => hardProblems(md).filter(q => !/^Do not use dashes|too short/.test(q) && !(old && /prayer is missing/.test(q)));

async function repair(f) {
  const file = `devotionals/${f}`, date = f.slice(0, 10), d = JSON.parse(fs.readFileSync(file, "utf8"));
  const old = !d.content_markdown, x = split(d), before = { ...x }, sky = skyFacts(date), log = [];
  let p = findRef(x.scripture);
  if (!p) {
    const r = await ask("You know the Bible well. Answer in JSON.", `Which 1 to 4 consecutive verses does this devotional rest on? Format: {"reference":"Psalm 19:1-2"}\n\n${build(x)}`, { json: true, temperature: 0 });
    p = lookup(r.reference || "");
    if (!p) throw new Error("no passage found");
    log.push(`No usable Scripture reference; set to ${p.ref}.`);
  }
  if (x.prayer && !/amen\W*$/i.test(x.prayer)) x.prayer = x.prayer.replace(/[\s*_]+$/, "") + (/[.!?]$/.test(x.prayer.replace(/[\s*_]+$/, "")) ? " Amen." : ". Amen.");
  let clean = false;
  for (let round = 0; round < 6; round++) {
    const md = build(x, p), problems = [...mistakes(md, old), ...await review(md, sky)];
    if (!problems.length) { clean = true; break; }
    log.push(...problems);
    if (round === 5) break;
    const y = await ask(WRITER, `Below is a devotional for ${date} that is already published. A checker found mistakes in it. Correct ONLY the sentences with mistakes, plus what must change so the text still flows. Keep every other sentence word for word, and about the same length. If a statement can't be made plainly true, replace it with a simple true one or take it out.${round > 1 ? " Earlier corrections did not pass, so choose the simplest safe wording now." : ""}
The Scripture text is fixed (Berean Standard Bible). Words of it that the reflection quotes must match it exactly.

CALCULATED SKY FOR THAT DATE
${sky}

DEVOTIONAL
${md}

MISTAKES
- ${problems.join("\n- ")}

Answer in JSON: {"title":"...","reflection":"...","prayer":"..."}. Paragraphs are separated by a blank line.${old ? ' Leave "prayer" empty.' : ""}`, { json: true, temperature: 0.3 });
    if (y.title) x.title = String(y.title).replace(/[*_"“”#]/g, "").trim();
    if (y.reflection) x.reflection = String(y.reflection).replace(/^#+.*\n+/, "").trim();
    if (y.prayer && !old) x.prayer = String(y.prayer).replace(/^#+.*\n+/, "").trim();
  }
  report[date] = { clean, ref: p.ref, problems: log, before, after: { ...x } };
  if (!clean) return "NOT CLEAN";
  if (old) { d.title = x.title; d.content = x.reflection; d.scriptureReference = p.ref; }
  else { d.content_markdown = build(x, p); d.words = d.content_markdown.split(/\s+/).length; }
  d.scripture_check = `${p.ref}, ${old ? "reference exists" : "exact text of the Berean Standard Bible"}`;
  d.fact_check = log.length ? "corrected, then passed" : "passed";
  d.checked_at = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  return log.length ? `corrected (${log.length})` : "fine";
}

let i = 0; const tally = {};
await Promise.all(Array.from({ length: 12 }, async () => {
  while (i < files.length) {
    const f = files[i++]; let r;
    try { r = await repair(f); } catch (e) { r = "ERROR " + e.message; report[f.slice(0, 10)] = { clean: false, error: e.message }; }
    console.log(f.slice(0, 10), r);
    const k = r.split(" (")[0].split(" ").slice(0, 2).join(" "); tally[k] = (tally[k] || 0) + 1;
  }
}));
fs.writeFileSync("repair-report.json", JSON.stringify(report, null, 1));
console.log(JSON.stringify(tally));
