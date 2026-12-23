import { foldArabic, matchesQuery, toArabicDigits, toWesternDigits } from "./arabic";
import { addDays, dateOf, dayMonth, formatTime } from "./time";

export type Flag = "high" | "low";
/** One line of a result, as the lab wrote it. */
export type Value = { label?: string; value: string; unit?: string; range?: string; flag?: Flag };
/** The lines a test's result always has, kept with the test. */
export type Field = { label: string; unit?: string; range?: string };
export type Stage = "ordered" | "collected" | "processing" | "review" | "ready";
export type SampleStatus = Stage | "delivered";

export type LabItem = {
  id: string; name: string; code: string; sample: string; status: SampleStatus; collected_at: string | null; expected_at: string | null;
  hours: number; sensitive: boolean; prep: string | null; note: string | null; approved_at: string | null;
};
export type LabItemFull = LabItem & { fields: Field[]; values: { items?: Value[] }; file: string | null; entered_by: string | null; approved_by: string | null };
export type LabOrder<I = LabItem> = {
  id: string; code: number; status: "ordered" | "in_progress" | "ready"; ordered_at: string; ready_at: string | null;
  patient: string; birth_year: number | null; is_demo: boolean; doctor: string; items: I[];
};

export const STAGES: { key: Stage; title: string }[] = [
  { key: "ordered", title: "مستنية السحب" }, { key: "collected", title: "اتسحبت" }, { key: "processing", title: "تحت التحليل" },
  { key: "review", title: "عند دكتور المعمل" }, { key: "ready", title: "جاهزة" },
];

/** On the board one patient may stand in two columns: the sugar is ready and the hormones are still being done. */
export function inStage(orders: LabOrder[], stage: Stage): { order: LabOrder; items: LabItem[] }[] {
  const due = (items: LabItem[]) => items.map((i) => i.expected_at ?? "").sort()[0]!;
  const cards = orders.flatMap((order) => {
    const items = order.items.filter((i) => i.status === stage);
    return items.length ? [{ order, items }] : [];
  });
  if (stage === "ordered") return cards; // as they were ordered
  if (stage === "ready") return cards.sort((a, b) => (b.order.ready_at ?? "").localeCompare(a.order.ready_at ?? ""));
  return cards.sort((a, b) => due(a.items).localeCompare(due(b.items)));
}

export const isLate = (i: LabItem, now: number) =>
  i.expected_at !== null && ["collected", "processing", "review"].includes(i.status) && Date.parse(i.expected_at) < now;

/** "٤:٣٠ م", "بكرة ٩:٠٠ ص", "٢٦ ديسمبر ٤:٣٠ م" */
export function clockText(at: string, timezone: string, now: number): string {
  const [day, today] = [dateOf(at, timezone), dateOf(new Date(now), timezone)];
  const time = formatTime(at, timezone);
  if (day === today) return time;
  return `${day === addDays(today, 1) ? "بكرة" : day === addDays(today, -1) ? "امبارح" : dayMonth(day)} ${time}`;
}

export function ageText(birthYear: number | null, now: number): string | null {
  if (birthYear === null) return null;
  const age = new Date(now).getUTCFullYear() - birthYear;
  return age < 1 ? "أقل من سنة" : `${toArabicDigits(age)} سنة`;
}

/** "٣ ساعات", "يومين": how long a test takes. */
export function turnaround(hours: number): string {
  if (hours === 1) return "ساعة";
  if (hours === 2) return "ساعتين";
  if (hours === 24) return "يوم";
  if (hours === 48) return "يومين";
  if (hours > 48) {
    const days = Math.ceil(hours / 24);
    return `${toArabicDigits(days)} ${days <= 10 ? "أيام" : "يوم"}`;
  }
  return hours <= 10 ? `${toArabicDigits(hours)} ساعات` : `${toArabicDigits(hours)} ساعة`;
}

// ------------------------------------------------------------------ numbers and their normal range

const NUMBER = "\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?";
const plain = (text: string) => toWesternDigits(text).replace(/٫/g, ".").replace(/٬/g, ",").trim();
const parse = (text: string) => Number(text.replace(/,/g, ""));

type Limits = { low?: string; high?: string; /** Whether the limit itself is still normal. */ incl: boolean };
function limits(range: string): Limits | null {
  const text = plain(range).replace(/\s+/g, " ");
  const between = text.match(new RegExp(`^(${NUMBER}) ?(?:-|–|—|to) ?(${NUMBER})$`, "i"));
  if (between) return parse(between[1]!) <= parse(between[2]!) ? { low: between[1], high: between[2], incl: true } : null;
  const one = text.match(new RegExp(`^(<=|>=|<|>|≤|≥|up to) ?(${NUMBER})$`, "i"));
  if (!one) return null;
  const [, sign, n] = one;
  return /^(<|≤|up)/i.test(sign!) ? { high: n!, incl: sign !== "<" } : { low: n!, incl: sign !== ">" };
}

/**
 * Whether a number is outside the range the lab wrote beside it. Only when both can be read without
 * a doubt: "Negative", "<5" or two ranges in one ("13-17 / 12-15") are left to the person.
 */
export function flagOf(value: string, range: string): Flag | undefined {
  const text = plain(value);
  const r = limits(range);
  if (!r || !new RegExp(`^(?:${NUMBER})$`).test(text)) return undefined;
  const n = parse(text);
  if (r.low !== undefined && (r.incl ? n < parse(r.low) : n <= parse(r.low))) return "low";
  if (r.high !== undefined && (r.incl ? n > parse(r.high) : n >= parse(r.high))) return "high";
  return undefined;
}

/** For the patient's page. The point becomes "٫": beside Arabic digits a "." reads as a zero, and ٢.١ as 201. */
export const arabicNumber = (text: string) =>
  toArabicDigits(plain(text).replace(/(\d),(?=\d{3})/g, "$1٬").replace(/(\d)\.(?=\d)/g, "$1٫"));

/** "70-99" → "من ٧٠ لـ ٩٩". Null when it isn't a plain range: then it is shown as the lab wrote it. */
export function rangeWords(range: string): string | null {
  const r = limits(range);
  if (!r) return null;
  const low = r.low && arabicNumber(r.low);
  const high = r.high && arabicNumber(r.high);
  if (low && high) return `من ${low} لـ ${high}`;
  if (high) return r.incl ? `لحد ${high}` : `أقل من ${high}`;
  return r.incl ? `من ${low} وفوق` : `أكتر من ${low}`;
}

/** What was typed, without the lines nobody filled. The database checks the shape again. */
export function cleanValues(rows: Value[]): { items?: Value[] } {
  const cut = (text: string | undefined, max: number) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const items = rows.flatMap((r): Value[] => {
    const value = cut(r.value, 200);
    if (!value) return [];
    const [label, unit, range] = [cut(r.label, 80), cut(r.unit, 30), cut(r.range, 60)];
    // Digits are kept Latin, as the lab's own machines print them.
    return [{ ...(label && { label }), value: plain(value), ...(unit && { unit }), ...(range && { range: plain(range) }), ...((r.flag === "high" || r.flag === "low") && { flag: r.flag }) }];
  });
  return items.length ? { items } : {};
}

// ------------------------------------------------------------------ from the report to the order

/** Words that are in a test's name and not in the way a doctor says it. */
const FILLER = new Set(["تحليل", "كامل", "كامله"]);

/** The clinic's tests that these lines of the report ask for, by name or by code. For the doctor to confirm. */
export function testsNamed<T extends { name: string; code: string }>(lines: string[], tests: T[]): T[] {
  return tests.filter((t) => {
    const names = [t.name.replace(/\(.*?\)/g, " "), ...(t.name.match(/\((.*?)\)/g) ?? []).map((n) => n.slice(1, -1))]
      .map((n) => foldArabic(n).split(" ").filter((w) => w && !FILLER.has(w))).filter((w) => w.length);
    return lines.some((line) => {
      const latin: string[] = toWesternDigits(line).toLowerCase().match(/[a-z][a-z0-9]*/g) ?? [];
      return latin.includes(t.code.toLowerCase()) || names.some((words) => words.every((w) => matchesQuery(line, w)));
    });
  });
}
