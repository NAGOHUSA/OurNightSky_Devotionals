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
import fetch from "node-fetch";
import { lookup, scriptureBlock, hardProblems, skyFacts, KNOWN } from "./checks.js";

const targetDate = process.env.TARGET_DATE || new Date().toISOString().slice(0, 10);
const on = k => (process.env[k] || "false").toLowerCase() === "true";
const force = on("FORCE_OVERWRITE"), dry = on("DRY_RUN"), reviewOnly = on("REVIEW_ONLY");
const outDir = "devotionals", outPath = path.join(outDir, `${targetDate}.json`);
fs.mkdirSync(outDir, { recursive: true });

if (fs.existsSync(outPath) && !force && !dry && !reviewOnly && !on("TEST")) {
  console.log(`File already exists for ${targetDate}. Use FORCE_OVERWRITE=true to replace.`);
  process.exit(0);
}

// === AI services, in order. A service without a key, credit or model is skipped. ===
const SERVICES = [
  { name: "deepseek", url: "https://api.deepseek.com/v1/chat/completions", key: process.env.DEEPSEEK_API_KEY, model: "deepseek-chat" },
  { name: "openai", url: "https://api.openai.com/v1/chat/completions", key: process.env.OPENAI_API_KEY, model: "gpt-4o-mini" },
];
let lastService = "";
async function ask(system, user, { json = false, temperature = 0.9 } = {}) {
  for (const s of SERVICES) {
    if (!s.key) continue;
    for (let i = 0; i < 2; i++) {
      try {
        const res = await fetch(s.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.key}` },
          body: JSON.stringify({ model: s.model, messages: [{ role: "system", content: system }, { role: "user", content: user }], max_tokens: 3000, temperature, ...(json && { response_format: { type: "json_object" } }) }),
        });
        if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 200)}`);
        const c = (await res.json()).choices?.[0];
        if (c?.finish_reason === "length") throw new Error("the answer was cut off");
        const text = c?.message?.content?.trim();
        if (!text) throw new Error("empty answer");
        lastService = s.name;
        return json ? JSON.parse(text) : text;
      } catch (err) { console.error(`${s.name} failed: ${err.message}`); }
    }
  }
  throw new Error("No AI service answered.");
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

const WRITER = `You write the daily devotional for Our Night Sky, a Christian astronomy ministry followed by families across the United States. Voice: warm, awe-inspired and grounded, like a friend at the telescope. Never academic, preachy or salesy.

Rules:
- Every astronomy statement must be plainly true. Prefer one well-known fact, explained simply, over several doubtful ones. Leave out anything you are not sure of, including numbers and superlatives.
- Anything about what can be seen on this date (Moon, planets, stars, meteors, eclipses, directions, times) must agree with the calculated sky you are given. If it isn't in there, don't claim it.
- Use at most one or two sights from tonight's sky, only where they serve the message. Never list the sky like a report, and don't give clock times.
- Stay faithful to what the passage says in its own context.
- Never quote any other Bible verse, hymn, author or saying, and use no quotation marks except to repeat words from the given passage exactly. You may name another verse by reference only if you are certain of it.
- No dashes (— or –). Use commas or full stops.
- Do not say "over Georgia" or name any town.

FACTS OFTEN GOTTEN WRONG
${KNOWN}`;

const CHECKER = `You are a strict fact-checker with expert knowledge of astronomy and the Bible. You check a short devotional before it is published to thousands of people. Go through it sentence by sentence. For every sentence that states something about astronomy, nature, history or the Bible, decide whether it is true as an ordinary reader would understand it.
Report as a problem:
- any astronomy or science statement that is false, misleading, exaggerated or doubtful. Compare every such statement with the facts below, and work out any number, age or distance before you judge it;
- anything about tonight's sky that disagrees with the calculated sky, including whether something is rising, up, setting, or has not risen yet;
- a Bible statement that is not in the passage or reference named, or takes the passage against its context.
Do not report metaphor, prayer, personal application, style, or ordinary Christian belief.
Judge vague words the way a reader takes them: "every", "never", "some", "before", "always" are claims too.

FACTS OFTEN GOTTEN WRONG
${KNOWN}

In "claims", list EVERY sentence of the title, reflection and prayer that states something about nature, history or the Bible, with your reasoning first.
Answer in JSON: {"claims":[{"sentence":"...","why":"...","true":true}],"problems":[{"sentence":"...","why":"...","fix":"..."}]}. "problems" is empty when everything is true.`;

async function review(md) {
  // Two separate readings: a problem that either one finds counts.
  const user = `CALCULATED SKY\n${sky}\n\nDEVOTIONAL\n${md}`;
  const found = [];
  for (const temperature of [0, 0.4]) {
    const r = await ask(CHECKER, user, { json: true, temperature });
    if (!Array.isArray(r.claims) || !Array.isArray(r.problems)) throw new Error("The checker's answer could not be read.");
    found.push(...r.problems, ...r.claims.filter(c => c.true === false).map(c => ({ sentence: c.sentence, why: c.why })));
  }
  return found.filter((p, i) => found.findIndex(q => q.sentence === p.sentence) === i).map(p => `"${p.sentence}" ${p.why || ""}${p.fix ? ` Suggested: ${p.fix}` : ""}`);
}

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
      if (!problems.length) problems = await review(md);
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
    const found = await review(wrap(x)), ok = (kind === "false") === found.length > 0;
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "MISS"} ${kind.padEnd(5)} ${x}${!ok && found.length ? `\n       said: ${found[0].slice(0, 220)}` : ""}`);
  }
  console.log(`${bad} wrong answers`);
  process.exit(0);
}

if (reviewOnly) {
  const md = JSON.parse(fs.readFileSync(outPath, "utf8")).content_markdown;
  console.log(`REVIEW of ${targetDate}\nSky:\n${sky}\n`);
  const hard = hardProblems(md), soft = await review(md);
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
