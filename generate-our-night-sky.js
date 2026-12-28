/**
 * generate-our-night-sky.js: writes one checked devotional (devotionals/YYYY-MM-DD.json).
 *
 * 1. The AI picks a passage; checks.js looks up the exact words (Berean Standard Bible).
 * 2. The AI writes the title, reflection and prayer around that text and the real sky for the date.
 * 3. checks.js tests what a computer can settle; a second AI call then fact-checks every claim.
 * 4. Problems go back to the writer. If it never comes out clean, NOTHING is published and the run fails:
 *    the next run tries again, and the page shows the newest devotional meanwhile.
 *
 * REVIEW_ONLY=true checks an existing devotional and only prints the result.
 * DRY_RUN=true writes a new one and only prints it.
 */
import fs from "fs";
import path from "path";
import { lookup, scriptureBlock, hardProblems, skyFacts } from "./checks.js";
import { ask, review, lastService, WRITER } from "./ai.js";

const targetDate = process.env.TARGET_DATE || new Date().toISOString().slice(0, 10);
const on = k => (process.env[k] || "false").toLowerCase() === "true";
const force = on("FORCE_OVERWRITE"), dry = on("DRY_RUN"), reviewOnly = on("REVIEW_ONLY");
const outDir = "devotionals", outPath = path.join(outDir, `${targetDate}.json`);
fs.mkdirSync(outDir, { recursive: true });

if (fs.existsSync(outPath) && !force && !dry && !reviewOnly && !on("TEST")) {
  console.log(`File already exists for ${targetDate}. Use FORCE_OVERWRITE=true to replace.`);
  process.exit(0);
}

// === What was used lately ===
const recent = fs.readdirSync(outDir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) !== targetDate).sort().slice(-90).flatMap(f => {
  try {
    const md = JSON.parse(fs.readFileSync(path.join(outDir, f), "utf8")).content_markdown || "";
    const sc = (md.match(/## Scripture\s*\n([\s\S]*?)(?=\n## |$)/) || [])[1] || "";
    const m = sc.match(/((?:[1-3] )?[A-Z][a-z]+(?: of [A-Z][a-z]+)?) (\d+:[\d,–— -]*\d)/);
    return [{ date: f.slice(0, 10), title: (md.match(/^#\s+(.+)$/m) || [])[1] || "", ref: m ? `${m[1]} ${m[2]}` : "", md }];
  } catch { return []; }
});
const versesOf = ref => { const p = lookup(ref); return p ? p.nums.map(n => `${p.chapter}:${n}`) : []; };
const usedVerses = new Set(recent.slice(-60).flatMap(r => versesOf(r.ref)));
const words = s => new Set(s.toLowerCase().split(/\W+/).filter(w => w.length > 3));
const alike = (a, b) => { const x = words(a), y = words(b), both = [...x].filter(w => y.has(w)).length; return both / (x.size + y.size - both || 1); };

const sky = skyFacts(targetDate);

async function choosePassage(tried) {
  const avoid = [...new Set([...recent.slice(-60).map(r => r.ref).filter(Boolean), ...tried])];
  const r = await ask("You choose Bible passages for a daily devotional about the night sky and faith. Answer in JSON.",
    `Date: ${targetDate}. Suggest 8 different passages of 1 to 4 consecutive verses, from different books, that suit a short devotional linked to the night sky, light, darkness, creation, waiting, wonder or God's care. Reach beyond the famous star verses.
Do NOT suggest any of these, or passages that share verses with them: ${avoid.join("; ")}
Format: {"passages":["Isaiah 60:19-20", ...]}`, { json: true, temperature: 1.1 });
  for (const ref of r.passages || []) {
    const p = lookup(ref);
    // whole sentences only
    if (p && /^[“‘]*[A-Z]/.test(p.text) && /[.!?][”’]*$/.test(p.text) && p.nums.length <= 5 && p.text.length < 600 && !tried.includes(p.ref) && !versesOf(p.ref).some(v => usedVerses.has(v))) return p;
  }
  return null;
}

// Puts the looked-up verse in place, whatever the writer returned there.
function assemble(text, p) {
  const get = n => (text.match(new RegExp(`##\\s*${n}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`, "i")) || [])[1]?.trim() || "";
  const title = ((text.match(/^#\s+(.+)$/m) || [])[1] || "").replace(/[*_"“”]/g, "").trim();
  return `# ${title}\n\n## Scripture\n${scriptureBlock(p)}\n\n## Reflection\n${get("Reflection")}\n\n## Prayer\n${get("Prayer")}`;
}

function repeats(md) {
  const title = md.match(/^# (.+)$/m)?.[1] || "";
  const r = recent.find(x => alike(title, x.title) > 0.6 || alike(md, x.md) > 0.5);
  return r ? [`It is too much like the devotional of ${r.date}, "${r.title}". Write a different title and take a different angle.`] : [];
}

async function write() {
  const tried = [];
  for (let attempt = 1; attempt <= 4; attempt++) {
    const p = await choosePassage(tried);
    if (!p) { console.log(`Attempt ${attempt}: no unused passage offered.`); continue; }
    tried.push(p.ref);
    console.log(`\nAttempt ${attempt}: ${p.ref}`);
    const task = `Write the devotional for ${targetDate}.

PASSAGE: ${p.ref} (Berean Standard Bible)
${p.text}

CALCULATED SKY
${sky}

RECENT TITLES (yours must be clearly different, also in its pattern): ${recent.slice(-20).map(r => r.title).join("; ")}

Reflection 150 to 200 words in 2 to 4 paragraphs, prayer 40 to 60 words ending with Amen. Answer with exactly this Markdown and nothing else:
# Title
## Reflection
...
## Prayer
...`;
    let md = assemble(await ask(WRITER, task), p);
    for (let round = 0; round <= 3; round++) {
      let problems = [...hardProblems(md), ...repeats(md)];
      if (!problems.length) problems = await review(md, sky);
      if (!problems.length) { console.log("Passed every check."); return { md, p, rounds: round }; }
      console.log(`Round ${round + 1}, ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
      if (round < 3) md = assemble(await ask(WRITER, `${task}\n\nYOUR DRAFT\n${md}\n\nA checker found these problems. Fix each one, by removing the statement if it can't be made plainly true, and keep the rest:\n- ${problems.join("\n- ")}`, { temperature: 0.5 }), p);
    }
  }
  return null;
}

// TEST=true: planted mistakes must be caught, true sentences must pass. Run it after changing a prompt or a service.
if (on("TEST")) {
  const wrap = x => `# Night Watch\n\n## Scripture\n${scriptureBlock(lookup("Psalm 147:4"))}\n\n## Reflection\n${x}\n\nGod knows each star, and He knows you.\n\n## Prayer\nLord, thank You for the night sky. Amen.`;
  const cases = JSON.parse(fs.readFileSync("checker-tests.json", "utf8"));
  let bad = 0;
  for (const [kind, list] of Object.entries(cases)) for (const x of list) {
    const found = await review(wrap(x), sky), ok = (kind === "false") === found.length > 0;
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "MISS"} ${kind.padEnd(5)} ${x}${!ok && found.length ? `\n       said: ${found[0].slice(0, 220)}` : ""}`);
  }
  console.log(`${bad} wrong answers`);
  process.exit(0);
}

if (reviewOnly) {
  const md = JSON.parse(fs.readFileSync(outPath, "utf8")).content_markdown;
  console.log(`REVIEW of ${targetDate}\nSky:\n${sky}\n`);
  const hard = hardProblems(md), soft = await review(md, sky);
  console.log(`Computer checks:\n- ${hard.join("\n- ") || "none"}\nFact check:\n- ${soft.join("\n- ") || "none"}`);
  process.exit(0);
}

const done = await write();
if (!done) {
  console.error(`No devotional for ${targetDate} passed the checks, so nothing was published.`);
  process.exit(1);
}
const payload = {
  app: "Our Night Sky",
  date: targetDate,
  provider: lastService,
  words: done.md.split(/\s+/).length,
  hemisphere: "Northern",
  content_markdown: done.md,
  generated_at: new Date().toISOString(),
  uniqueness_check: "passed",
  scripture_check: `${done.p.ref}, exact text of the Berean Standard Bible`,
  fact_check: `passed after ${done.rounds} correction round(s)`,
};
if (dry) console.log(`\nDRY RUN, nothing saved:\n\n${done.md}`);
else { fs.writeFileSync(outPath, JSON.stringify(payload, null, 2)); console.log(`Wrote ${outPath}`); }
