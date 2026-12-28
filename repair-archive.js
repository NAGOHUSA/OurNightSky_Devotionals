// repair-archive.js: checks devotionals already published and corrects only what is wrong.
// Skips any that already carry a scripture_check. Writes repair-report.json (what was wrong, before and after).
import fs from "fs";
import { lookup, scriptureBlock, hardProblems, skyFacts, KNOWN } from "./checks.js";
import { ask, review } from "./ai.js";

const EDITOR = `You are a careful copy editor for Our Night Sky, a warm Christian astronomy devotional. You get a published devotional and a list of mistakes found in it. Correct ONLY those mistakes with small, exact edits.
- Each edit replaces one whole sentence (or two neighbors, if they depend on each other). Everything you don't name stays exactly as it is.
- "find" is copied character for character from the devotional: same punctuation, dashes, asterisks and quotes. Never touch the Scripture section, whose wording is fixed.
- "replace" is plainly true, reads as naturally as the sentences around it, keeps the thought of the paragraph and has about the same length. Leave it empty only if the text reads well without the sentence. If a later sentence leans on the wrong idea, edit that one too.
- Don't add new facts, numbers or superlatives. Don't write "most stars" or "every star" about ages or distances.
- If words in quotation marks are not in the Berean Standard Bible, say the same thing without quotation marks, or quote the Scripture section exactly.
- A devotional that describes the wrong sky for its date is corrected to what the calculated sky says, in the same gentle tone, without clock times or lists.
- No new dashes.

FACTS
${KNOWN}

Answer in JSON: {"edits":[{"find":"...","replace":"..."}]}`;

const PASS = +(process.env.PASS || 1);
// REPORT_ONLY with DATES="2026-08-18 ...": check those and change nothing
const only = (process.env.DATES || "").split(" ").filter(Boolean);
const from = process.env.FROM || "2025-01-01", to = process.env.TO || "2099-01-01", limit = +(process.env.LIMIT || 9999);
const files = fs.readdirSync("devotionals").filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f) && f.slice(0, 10) >= from && f.slice(0, 10) <= to).sort().reverse()
  .filter(f => { if (only.length) return only.includes(f.slice(0, 10)); const d = JSON.parse(fs.readFileSync(`devotionals/${f}`, "utf8")); return !(d.scripture_check && !d.checked_at) && (d.checks || 0) < PASS; }).slice(0, limit);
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
  if (only.length) {
    const found = [...mistakes(build(x, p), old), ...await review(build(x, p), sky)];
    return found.length ? `FOUND\n  - ${found.join("\n  - ")}` : "fine";
  }
  let clean = false;
  for (let round = 0; round < 6; round++) {
    const md = build(x, p), problems = [...mistakes(md, old), ...await review(md, sky)];
    if (!problems.length) { clean = true; break; }
    log.push(...problems);
    if (round === 5) break;
    const y = await ask(EDITOR, `${round > 1 ? "Earlier corrections did not pass. Choose the simplest safe wording, or take the statement out.\n\n" : ""}CALCULATED SKY FOR ${date}
${sky}

DEVOTIONAL
${md}

MISTAKES
- ${problems.join("\n- ")}`, { json: true, temperature: 0.2 + round * 0.1 });
    for (const e of y.edits || []) {
      const find = String(e.find || "").trim(), rep = String(e.replace ?? "").trim().replace(/^#+\s*/, "");
      if (!find) continue;
      const k = ["title", "reflection", "prayer"].find(k => x[k].includes(find));
      if (!k || (k === "title" && !rep)) { console.log(`  ${date} edit not placed: ${find.slice(0, 80)}`); continue; }
      x[k] = x[k].replace(find, () => rep).replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").replace(/ +\n/g, "\n").trim();
    }
  }
  const was = report[date];
  report[date] = { clean, ref: p.ref, problems: [...(was?.problems || []), ...log], before: was?.before || before, after: { ...x } };
  if (!clean) return "NOT CLEAN";
  if (old) { d.title = x.title; d.content = x.reflection; d.scriptureReference = p.ref; }
  else { d.content_markdown = build(x, p); d.words = d.content_markdown.split(/\s+/).length; }
  d.scripture_check = `${p.ref}, ${old ? "reference exists" : "exact text of the Berean Standard Bible"}`;
  d.checks = PASS;
  d.fact_check = report[date].problems.length ? "corrected, then passed" : "passed";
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
if (!only.length) fs.writeFileSync("repair-report.json", JSON.stringify(report, null, 1));
console.log(JSON.stringify(tally));
