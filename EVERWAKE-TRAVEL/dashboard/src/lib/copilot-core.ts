// The parts of the copilot that need no server: what a person may see, and whether an answer's numbers came from somewhere.
type Json = unknown;
const PRIVATE = /^(cost|net|source_cost|source_currency|profit|margin|markup|markup_pct|margin_pct|cost_|priced|supplier_paid|supplier_owed|supplier_id|person_costs)$|_cost$|profit|margin/;
/** cost and profit are taken out, however deep, for people who may not see them */
export function redact(v: Json): Json {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !PRIVATE.test(k)).map(([k, x]) => [k, redact(x)]));
  return v;
}
/** what the model does not need: empty values, and the price arithmetic behind each option */
export function slim(v: Json): Json {
  if (Array.isArray(v)) return v.map(slim);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== 'priced' && k !== 'photos' && x !== null && x !== '' && !(Array.isArray(x) && !x.length)).map(([k, x]) => [k, slim(x)]));
  return v;
}
const western = (s: string) => s.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[٬،](?=\d{3})/g, ',').replace(/٫/g, '.');
export function figures(s: string): number[] {
  const t = western(s).replace(/\]\([^)]*\)/g, ']').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b[A-Z]{1,4}-?\d[\w-]*/g, ' ').replace(/\b\d{1,2}:\d{2}\b/g, ' ').replace(/\+?\d{9,}/g, ' ');
  return [...t.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ''))).filter((n) => Number.isFinite(n));
}
/** figures of 100 and up in the answer that are nowhere in what was looked up, nor a plain sum of two or more listed ones; years are let through */
export function unmatched(answer: string, sources: string[]): number[] {
  const known = new Set(sources.flatMap((s) => [...western(s).matchAll(/\d+(?:\.\d+)?/g)].map((m) => Math.round(Number(m[0]))))); const said = figures(answer);
  return [...new Set(said.filter((n) => n >= 100 && !(Number.isInteger(n) && n >= 2020 && n <= 2035) && !known.has(Math.round(n)) && !(said.filter((x) => x !== n && known.has(Math.round(x))).length > 1 && Math.abs(said.filter((x) => x !== n && known.has(Math.round(x))).reduce((a, b) => a + b, 0) - n) < 1)))];
}
/** the only links an answer may carry are pages of this dashboard */
export const inside = (href: string) => /^\/(inbox|leads|offers|bookings|customers|hotels|flights|packages|umrah|tasks|payments|documents|suppliers|reports|analytics|requests)([/?#][\w\-./?=&#%]*)?$/.test(href);
