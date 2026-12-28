// checks.js: everything a devotional must pass before it is published.
// 1. Scripture is never quoted from the AI's memory: verses are looked up in bible/bsb.txt
//    (Berean Standard Bible, public domain, from bereanbible.com).
// 2. The real evening sky for the date is calculated, so "tonight" claims can be compared with it.
import fs from "fs";
import * as Astronomy from "astronomy-engine";

const verses = new Map(), order = [];
for (const line of fs.readFileSync(new URL("./bible/bsb.txt", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^(.+ \d+:\d+)\t(.+)$/);
  if (m) { verses.set(m[1], m[2].trim()); order.push(m[1]); }
}
const books = new Map(order.map(r => [r.replace(/ \d+:\d+$/, "").toLowerCase(), r.replace(/ \d+:\d+$/, "")]));
books.set("psalms", "Psalm"); books.set("song of songs", "Song of Solomon"); books.set("revelations", "Revelation");

// "Job 38:4-5, 7" -> { ref, text }. null when it isn't a real passage.
export function lookup(ref) {
  const m = String(ref).replace(/[–—]/g, "-").replace(/\((?:[A-Z]{2,5})\)/g, "").trim().match(/^((?:[1-3] )?[A-Za-z ]+?) (\d+):([\d,\- ]+)$/);
  const book = m && books.get(m[1].toLowerCase());
  if (!book) return null;
  const nums = [];
  for (const part of m[3].split(",")) {
    const r = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!r) return null;
    const a = +r[1], b = +(r[2] || r[1]);
    if (b < a || b - a > 12) return null;
    for (let v = a; v <= b; v++) nums.push(v);
  }
  let text = "", last = 0;
  for (const v of nums) {
    let t = verses.get(`${book} ${m[2]}:${v}`);
    if (!t) return null;
    // a psalm's heading ("For the choirmaster. A Psalm of David.") is printed inside verse 1
    if (book === "Psalm" && v === 1) t = t.replace(/^(?:For the choirmaster\.(?: (?:According to|To the tune of|With|On|For)[^.]*\.)?\s*)?(?:(?:A|Of) (?:song|psalm|prayer|maskil|miktam|David)\b[^.]*\.\s*)*(?:When [^.]*\.\s*)?/i, "") || t;
    text += (text ? (v === last + 1 ? " " : " ... ") : "") + t;
    last = v;
  }
  return { ref: `${book} ${m[2]}:${m[3].replace(/\s+/g, "").replace(/,/g, ", ").replace(/-/g, "–")}`, text, nums, chapter: `${book} ${m[2]}` };
}

// The Scripture section, in the shape the page and the apps already read. Quotation marks inside a verse
// become single ones, and one that opens or closes outside the passage is completed.
export function scriptureBlock(p) {
  const opens = (p.text.match(/“/g) || []).length, closes = (p.text.match(/”/g) || []).length;
  let t = p.text;
  if (opens > closes) t += "”"; else if (closes > opens) t = "“" + t;
  t = t.replace(/— /g, "—").replace(/“/g, "‘").replace(/”/g, "’").replace(/[,;:]$/, ".");
  return `*"${t}"* — ${p.ref} (BSB)`;
}

const norm = s => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
let whole;
// Problems a computer can settle without any AI.
export function hardProblems(md) {
  const out = [];
  const part = n => (md.match(new RegExp(`## ${n}\\s*\\n([\\s\\S]*?)(?=\\n## |$)`)) || [])[1]?.trim() || "";
  const title = (md.match(/^# (.+)$/m) || [])[1], sc = part("Scripture"), re = part("Reflection"), pr = part("Prayer");
  if (!title) out.push("There is no title.");
  if (re.length < 500) out.push("The reflection is missing or too short.");
  if (!/amen\W*$/i.test(pr)) out.push("The prayer is missing or cut off: it must end with Amen.");
  const ref = (sc.match(/— (.+?) \(BSB\)$/) || [])[1], p = ref && lookup(ref);
  if (!p || scriptureBlock(p) !== sc) out.push("The Scripture section is not the exact Berean text.");
  whole ??= norm([...verses.values()].join(" "));
  // apostrophes are not quotation marks: only straight or curly double quotes are read
  for (const q of `${title}\n${re}\n${pr}`.matchAll(/["“]([^"“”]{12,}?)["”]/g)) {
    const n = norm(q[1]);
    if (n.split(" ").length >= 4 && !whole.includes(n)) out.push(`"${q[1]}" is in quotation marks but is not in the Berean Standard Bible word for word. Use your own words without quotation marks.`);
  }
  for (const r of `${re}\n${pr}`.matchAll(/\b((?:[1-3] )?[A-Z][a-z]+(?: of [A-Z][a-z]+)?) (\d+:\d+(?:[-–]\d+)?)/g))
    if (books.has(r[1].toLowerCase()) && !lookup(`${r[1]} ${r[2]}`)) out.push(`${r[0]} does not exist.`);
  if (/[—–](?!\d)/.test(re + pr + title)) out.push("Do not use dashes (— or –) in the title, reflection or prayer.");
  return out;
}

// === The real sky ===
const STARS = { Sirius: [6.752, -16.72], Betelgeuse: [5.919, 7.41], Rigel: [5.242, -8.2], Capella: [5.278, 46.0], Aldebaran: [4.599, 16.51], Procyon: [7.655, 5.22], Pollux: [7.755, 28.03], Regulus: [10.139, 11.97], Spica: [13.42, -11.16], Arcturus: [14.261, 19.18], Vega: [18.616, 38.78], Altair: [19.846, 8.87], Deneb: [20.69, 45.28], Antares: [16.49, -26.43], Fomalhaut: [22.961, -29.62], Polaris: [2.53, 89.26], "the Pleiades": [3.79, 24.1], "Orion's Belt": [5.603, -1.2], "the Big Dipper": [12.2, 56], "Cassiopeia": [1.0, 60.5], "the Andromeda Galaxy": [0.712, 41.27], "Corona Borealis": [15.75, 28], "the Great Square of Pegasus": [23.4, 21.5], "Perseus": [3.4, 48], "Leo": [10.6, 16], "Scorpius": [16.8, -31], "the Teapot of Sagittarius": [18.4, -29] };
const SHOWERS = [["Quadrantids", 1, 3, 4], ["Lyrids", 4, 21, 22], ["Eta Aquariids", 5, 5, 6], ["Perseids", 8, 11, 13], ["Orionids", 10, 20, 22], ["Leonids", 11, 16, 18], ["Geminids", 12, 12, 14], ["Ursids", 12, 21, 23]];
const dir = az => ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(az / 45) % 8];
const high = a => a > 60 ? "high overhead" : a > 25 ? "halfway up" : "low";

export function skyFacts(date) {
  // Middle of the United States; local solar time, so it holds from coast to coast
  const obs = new Astronomy.Observer(39, -98, 300);
  const [y, mo, d] = date.split("-").map(Number);
  const at = h => new Date(Date.UTC(y, mo - 1, d, h + 6, 32));
  const place = (ra, dec, t) => { const h = Astronomy.Horizon(t, obs, ra, dec, "normal"); return h.altitude > 8 ? `${high(h.altitude)} in the ${dir(h.azimuth)}` : null; };
  const body = (b, t) => { const e = Astronomy.Equator(b, t, obs, true, true); return place(e.ra, e.dec, t); };
  const sun = Astronomy.SearchRiseSet("Sun", obs, -1, at(12), 1);
  const dusk = new Date(sun.date.getTime() + 75 * 60e3), nine = at(21), dawn = at(5.25);
  const phase = Astronomy.MoonPhase(nine), lit = Math.round(Astronomy.Illumination("Moon", nine).phase_fraction * 100);
  const name = lit >= 99 ? "full" : lit <= 1 ? "new" : Math.abs(lit - 50) <= 4 ? (phase < 180 ? "first quarter" : "last quarter") : (phase < 180 ? "waxing " : "waning ") + (lit < 50 ? "crescent" : "gibbous");
  // Roughly when the Moon comes and goes this night (local solar time, to the half hour)
  const clock = t => { const h = ((t.date.getTime() / 3600e3 - 6 - 32 / 60) % 24 + 24) % 24, r = Math.round(h * 2) / 2 % 24; return r === 0 ? "midnight" : r === 12 ? "noon" : `${Math.floor(r) % 12 || 12}${r % 1 ? ":30" : ""} ${r < 12 ? "AM" : "PM"}`; };
  const moonAt = () => {
    if (lit <= 1) return "A new Moon stays close to the Sun and can't be seen tonight.";
    const rise = Astronomy.SearchRiseSet("Moon", obs, 1, nine, 1), set = Astronomy.SearchRiseSet("Moon", obs, -1, nine, 1);
    const e = Astronomy.Equator("Moon", nine, obs, true, true), up = Astronomy.Horizon(nine, obs, e.ra, e.dec, "normal").altitude > 0;
    if (up) return `At 9 PM it is up, ${body("Moon", nine) || "very low"}; it sets around ${clock(set)}.`;
    return rise && rise.date - nine < 11 * 3600e3 ? `At 9 PM it has NOT RISEN YET. It rises around ${clock(rise)} and is up until morning.` : "It has already set by 9 PM and does not come back before morning.";
  };
  const out = [`Date: ${date}. Everything here is calculated for the United States.`, `Moon: ${name}, ${lit}% lit. ${moonAt()}`];
  for (const [when, t] of [["About an hour after sunset", dusk], ["At 9 PM", nine], ["Before dawn", dawn]]) {
    const p = ["Mercury", "Venus", "Mars", "Jupiter", "Saturn"].map(b => [b, body(b, t)]).filter(x => x[1]);
    out.push(`${when}, planets up: ${p.map(x => `${x[0]} (${x[1]})`).join(", ") || "none"}.`);
  }
  // Bright planets that show low in the twilight, before the sky is fully dark
  const low = (b, t) => { const e = Astronomy.Equator(b, t, obs, true, true), h = Astronomy.Horizon(t, obs, e.ra, e.dec, "normal"); return h.altitude > 4 ? `${b} (${h.altitude > 8 ? high(h.altitude) : "very low"} in the ${dir(h.azimuth)})` : null; };
  const rise = Astronomy.SearchRiseSet("Sun", obs, 1, nine, 1).date;
  out.push(`In the evening twilight, half an hour after sunset: ${["Venus", "Jupiter", "Mercury"].map(b => low(b, new Date(+sun.date + 30 * 60e3))).filter(Boolean).join(", ") || "no bright planet low in the west"}.`);
  out.push(`In the morning twilight, three quarters of an hour before sunrise: ${["Venus", "Jupiter", "Mercury"].map(b => low(b, new Date(+rise - 45 * 60e3))).filter(Boolean).join(", ") || "none of Venus, Jupiter or Mercury"}.`);
  for (const [when, t] of [["About an hour after sunset", dusk], ["At 9 PM", nine], ["Around midnight", at(24)], ["Before dawn", dawn]]) {
    const up = [], down = [];
    for (const [n, [ra, dec]] of Object.entries(STARS)) { const p = place(ra, dec, t); p ? up.push(`${n} (${p})`) : down.push(n); }
    out.push(`${when}, up: ${up.join(", ")}. Not up: ${down.join(", ")}.`);
  }
  const sh = SHOWERS.find(([, m, a, b]) => m === mo && d >= a - 1 && d <= b + 1);
  out.push("Only the objects named here were calculated. Another star or star pattern may well be up.");
  out.push(sh ? `Meteor shower near its peak: ${sh[0]}.` : "No major meteor shower peaks tonight.");
  const noon = at(0), le = Astronomy.SearchLunarEclipse(noon), se = Astronomy.SearchGlobalSolarEclipse(noon);
  const near = t => Math.abs(t.date - noon) < 36 * 3600e3;
  out.push(near(le.peak) ? `A ${le.kind} lunar eclipse happens at ${le.peak.date.toISOString()}.` : near(se.peak) ? `A ${se.kind} solar eclipse happens at ${se.peak.date.toISOString()} somewhere on Earth.` : "No eclipse today or tonight.");
  return out.join("\n");
}

// Plain facts that devotionals keep getting wrong. Both the writer and the checker get them.
export const KNOWN = `- The Milky Way's glow is the light of stars too many and too far to see one by one. Dust between them mostly blocks light and makes the dark lanes.
- Light from the stars we see by eye left them between about 4 years and a few thousand years ago. For the nearest bright ones it is well within a lifetime: Sirius 8.6 years, Vega 25, Arcturus 37. So it is wrong to say that every star's light is older than the reader, or that any star seen by eye shines from before there were people. But a typical star seen by eye is some hundreds of light years away, so it is just as wrong to say that MOST starlight is younger than a lifetime. Safe wording: some of it left a few years ago, some of it many centuries ago.
- Practically every star seen by eye still exists.
- The Andromeda Galaxy, about 2.5 million light years away, is the farthest thing most people can see without a telescope.
- Sunlight takes about 8 minutes to reach us, moonlight a little over a second. The Moon and planets shine by reflected sunlight.
- Moon phases come from the changing angle of sunlight on the Moon, not from Earth's shadow. Earth's shadow on the Moon is a lunar eclipse.
- A last quarter Moon rises around midnight. A full Moon rises around sunset. A new Moon can't be seen.
- Meteors are bits of rock and dust burning up in our air, not falling stars and not comets. Comets are icy bodies that drift across the sky over days or weeks.
- Polaris is not the brightest star; it ranks about 50th. Sirius is the brightest star of the night sky.
- From a dark place a person sees a few thousand stars at once, not millions.
- Stars don't shine brighter in winter. The winter evening sky simply holds more bright stars.
- Stars rise about four minutes earlier each night, so the evening sky changes with the seasons.`;
