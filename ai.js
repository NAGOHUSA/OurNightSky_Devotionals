// ai.js: the AI services, the instructions for writer and checker, and the fact check itself.
import fetch from "node-fetch";
import { KNOWN } from "./checks.js";

// === AI services, in order. A service without a key, credit or model is skipped. ===
const SERVICES = [
  { name: "deepseek", url: "https://api.deepseek.com/v1/chat/completions", key: process.env.DEEPSEEK_API_KEY, model: "deepseek-chat" },
  { name: "openai", url: "https://api.openai.com/v1/chat/completions", key: process.env.OPENAI_API_KEY, model: "gpt-4o-mini" },
];
export let lastService = "";
export async function ask(system, user, { json = false, temperature = 0.9 } = {}) {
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

export const WRITER = `You write the daily devotional for Our Night Sky, a Christian astronomy ministry followed by families across the United States. Voice: warm, awe-inspired and grounded, like a friend at the telescope. Never academic, preachy or salesy.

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

const SKY_CHECKER = `You check one thing only in a devotional dated for a certain day: does what it says about the sky agree with the calculated sky for that date?
Go through every sentence that names a planet, star, star pattern, comet, meteor shower, Moon phase, moonrise, eclipse or season of the sky, or tells the reader to look somewhere. For each, find the matching line in the calculated sky and compare: which object, up or not yet risen or already set, evening or before dawn, direction, height ("overhead" needs "high overhead"; a pattern only just rising does not "stand tall"), Moon phase and how it looks, shower dates.
A sentence with no time ("winter evenings") is judged by a normal evening in that part of the year. Also report a comet described as visible, or in a place, when it is not near the Sun that year (Halley: farthest point in December 2023, returns in 2061, now coming back inward and far too faint for amateur telescopes), and any wrong date, season or order of events in the sky.
General statements are fine: "sometimes", "on some nights", "you might see", "in winter" or "this month" are judged by whether they are true in general, never by whether it happens tonight. An evening lasts until bedtime, so something that is up by 9 or 10 PM can be called an evening sight, and "rising", "climbing" and "in the east" cover the hours after it comes up. An object missing from the calculated sky is no evidence against it.
Do not report metaphor, or small differences a reader would never notice.
Answer in JSON: {"claims":[{"sentence":"...","why":"the matching line and the comparison","true":true}],"problems":[{"sentence":"...","why":"...","fix":"..."}]}`;

export async function review(md, sky) {
  // Three separate readings: a problem that any of them finds counts.
  const user = `CALCULATED SKY\n${sky}\n\nDEVOTIONAL\n${md}`;
  const found = [];
  for (const [who, temperature] of [[CHECKER, 0], [CHECKER, 0.4], [SKY_CHECKER, 0]]) {
    const r = await ask(who, user, { json: true, temperature });
    if (!Array.isArray(r.claims) || !Array.isArray(r.problems)) throw new Error("The checker's answer could not be read.");
    found.push(...r.problems, ...r.claims.filter(c => c.true === false).map(c => ({ sentence: c.sentence, why: c.why })));
  }
  return found.filter((p, i) => found.findIndex(q => q.sentence === p.sentence) === i).map(p => `"${p.sentence}" ${p.why || ""}${p.fix ? ` Suggested: ${p.fix}` : ""}`);
}
