// Many patients at once, on the pages a patient uses. About a minute.
//
//   npm run load                                         the local app, clinic "load-1" (see fill.sql)
//   npm run load -- --site https://… --clinic alnoor     the live site, demo clinic only
//
// On the local app everybody fills in the real booking form. On a live site nobody does: the phone
// numbers are made up and could be somebody's, so bookings go straight to the database as sample
// patients, who are never sent anything. That needs NEXT_PUBLIC_SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY; without them only the pages are tried. Afterwards
// "npm run demo -- --bookings" puts the demo clinic back as it was.
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

const { values: o } = parseArgs({ options: {
  site: { type: "string", default: "http://localhost:3000" }, clinic: { type: "string", default: "load-1" },
  people: { type: "string", default: "50" }, bookings: { type: "string", default: "150" }, seconds: { type: "string", default: "15" },
} });
const site = new URL(o.site), people = Number(o.people), local = ["localhost", "127.0.0.1"].includes(site.hostname);
if (!/^(alnoor|load-\d+)$/.test(o.clinic)) { console.error("Only the demo clinic (alnoor) or a load-… clinic: this fills the calendar with made-up patients."); process.exit(1); }

const times = {}, problems = {};
const note = (what) => { problems[what] = (problems[what] ?? 0) + 1; };
/** Locally each person has an address of their own, as they would on a mobile network. */
const from = (n) => (local ? { "x-forwarded-for": `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}` } : {});
async function open(what, path, init = {}) {
  const start = performance.now();
  try {
    const res = await fetch(new URL(path, site), { redirect: "manual", ...init, signal: AbortSignal.timeout(30_000) });
    const html = await res.text();
    (times[what] ??= []).push(performance.now() - start);
    if (res.status >= 400) note(`${what}: ${res.status}`);
    return { html, status: res.status, to: res.headers.get("location") };
  } catch (e) { note(`${what}: ${e.cause?.code ?? e.name}`); return { html: "", status: 0, to: null }; }
}
const links = (html, start) => [...new Set([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&")).filter((h) => h.startsWith(start)))];
const any = (list) => list[Math.floor(Math.random() * list.length)];
const home = `/c/${o.clinic}`;
const pool = async (n, jobs, run) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < jobs) await run(i++); })); };
function table(title) {
  console.log(`\n${title}`);
  console.table(Object.fromEntries(Object.entries(times).map(([what, t]) => {
    t.sort((a, b) => a - b);
    const at = (p) => Math.round(t[Math.min(t.length - 1, Math.floor(t.length * p))]);
    return [what, { times: t.length, "half under (ms)": at(0.5), "95% under (ms)": at(0.95), "slowest (ms)": at(1) }];
  })));
  for (const k of Object.keys(times)) delete times[k];
}

// ---------------------------------------------------------------- looking around
const first = await open("clinic page", home);
const specialties = links(first.html, `${home}/`).filter((h) => !/\/(b|w|book|f)(\/|\?|$)/.test(h)).map((h) => h.split("?")[0]);
if (!specialties.length) { console.error(`No specialties at ${new URL(home, site)}.`); process.exit(1); }
delete times["clinic page"];
const until = performance.now() + Number(o.seconds) * 1000;
await Promise.all(Array.from({ length: people }, async (_, n) => {
  const init = { headers: from(n) };
  while (performance.now() < until) {
    await open("clinic page", home, init);
    const days = await open("doctors and times", any(specialties), init);
    const day = links(days.html, `${home}/`).filter((h) => /[?&]day=/.test(h));
    const list = day.length ? await open("another day", any(day), init) : days;
    const slot = links(list.html, `${home}/book?`);
    if (slot.length) await open("booking form", any(slot), init);
  }
}));
const pages = Object.values(times).flat().length;
table(`${people} people looking around for ${o.seconds} s: ${pages} pages, ${Math.round(pages / Number(o.seconds))} a second`);

// ---------------------------------------------------------------- booking
const free = [];
for (const s of specialties) {
  const { html } = await open("x", s);
  for (const d of [...links(html, `${home}/`).filter((h) => /[?&]day=/.test(h))].slice(2, 14)) free.push(...links((await open("x", d)).html, `${home}/book?`));
}
delete times.x;
const slots = [...new Set(free)].sort(() => Math.random() - 0.5);
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
const who = (n) => ({ name: `مريض تجربة ${String.fromCharCode(0x0627 + (n % 7))}${"بتثجحخ"[Math.floor(n / 7) % 6]}${"بتثجحخ"[Math.floor(n / 42) % 6]}`, phone: `010${String(90_000_000 + n)}`, age: "40" });
const run = Math.floor(Math.random() * 9_000_000);

/** What a phone does: read the form, send it back filled in, open the booking it leads to. */
async function byForm(n, path) {
  const headers = from(100_000 + run + n);
  const { html } = await open("booking form", path, { headers });
  const form = new FormData();
  for (const [tag] of html.matchAll(/<input type="hidden"[^>]*>/g)) {
    form.append(tag.match(/name="([^"]*)"/)[1], (tag.match(/value="([^"]*)"/)?.[1] ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  }
  for (const [k, v] of Object.entries({ ...who(run + n), consent: "on", complaint: "" })) form.append(k, v);
  const sent = await open("press book", path, { method: "POST", body: form, headers: { ...headers, origin: site.origin } });
  if (!sent.to) return null;
  const at = new URL(sent.to, site);
  await open("own booking", at.pathname + at.search, { headers });
  return at.pathname;
}
async function byDatabase(n, path) {
  const q = new URL(path, site).searchParams, p = who(run + n), start = performance.now();
  const res = await fetch(`${url}/rest/v1/rpc/book_appointment`, {
    method: "POST", headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ p_slug: o.clinic, p_doctor: q.get("doctor"), p_at: q.get("at"), p_name: p.name, p_phone: `+2${p.phone}`, p_age: 40, p_complaint: null, p_consent: true, p_source: "web", p_request: randomUUID(), p_ip_hash: null, p_demo: true }),
  });
  const r = await res.json();
  (times["press book"] ??= []).push(performance.now() - start);
  if (!res.ok) { note(`book: ${res.status}`); return null; }
  if (!r.ok) return null;
  await open("own booking", `${home}/b/${r.token}`);
  return `${home}/b/${r.token}`;
}
const book = local ? byForm : url && key ? byDatabase : null;
let bad = Object.keys(problems).length;
if (!book) console.log("\nNo database keys here, so nobody booked.");
else if (slots.length < 2) console.log("\nNo free times to book.");
else {
  const same = slots.pop();
  const got = (await Promise.all(Array.from({ length: people }, (_, n) => book(n, same)))).filter(Boolean);
  table(`${people} people pressing "book" on the same time at once: ${got.length} got it${got.length === 1 ? "" : " — WRONG, it must be exactly one"}`);
  if (got.length !== 1) bad++;

  const want = Math.min(Number(o.bookings), slots.length), start = performance.now(), made = [];
  await pool(people, want, async (i) => { const b = await book(1000 + i, slots[i]); if (b) made.push(b); else note("a free time could not be booked"); });
  table(`${want} people booking, ${people} at a time: ${made.length} booked in ${((performance.now() - start) / 1000).toFixed(1)} s`);
  if (new Set(made).size !== want) bad++;
}
if (Object.keys(problems).length) { console.log("Problems:"); console.table(problems); }
console.log(bad || Object.keys(problems).length ? "\nNot good yet." : "\nAll good.");
process.exit(bad || Object.keys(problems).length ? 1 : 0);
