import { toArabicDigits } from "./arabic";

// Written out rather than taken from Intl's Arabic locale: the server and the phone can
// carry different locale data, and Egyptians say "النهارده", not "اليوم".
const WEEKDAYS = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
const MONTHS = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

export const CAIRO = "Africa/Cairo";

/** A calendar date with no time or zone: "2026-12-23". */
export type IsoDate = string;

export function isIsoDate(value: unknown): value is IsoDate {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(utc(value).getTime())
    && utc(value).toISOString().startsWith(value);
}

function utc(date: IsoDate): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = utc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function local(at: string | Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), minute: get("minute") };
}

export function dateOf(at: string | Date, timezone = CAIRO): IsoDate {
  return local(at, timezone).date;
}

export function hourOf(at: string | Date, timezone = CAIRO): number {
  return local(at, timezone).hour;
}

/** "٦:٣٠ م" */
export function formatTime(at: string | Date, timezone = CAIRO): string {
  const { hour, minute } = local(at, timezone);
  return `${toArabicDigits(`${hour % 12 || 12}:${minute}`)} ${hour < 12 ? "ص" : "م"}`;
}

export function weekday(date: IsoDate): string {
  return WEEKDAYS[utc(date).getUTCDay()]!;
}

/** "٢٣ ديسمبر" */
export function dayMonth(date: IsoDate): string {
  const d = utc(date);
  return `${toArabicDigits(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]}`;
}

/** "الأربع ٢٣ ديسمبر" */
export function longDate(date: IsoDate): string {
  return `${weekday(date)} ${dayMonth(date)}`;
}

/** "النهارده", "بكرة", or the weekday; with the date once the weekday alone is ambiguous. */
export function relativeDay(date: IsoDate, today: IsoDate): string {
  if (date === today) return "النهارده";
  if (date === addDays(today, 1)) return "بكرة";
  if (date > today && date < addDays(today, 7)) return weekday(date);
  return longDate(date);
}

const SPANS: [days: number, words: readonly [string, string, string, string]][] = [
  [365, ["سنة", "سنتين", "سنين", "سنة"]], [30, ["شهر", "شهرين", "شهور", "شهر"]], [7, ["أسبوع", "أسبوعين", "أسابيع", "أسبوع"]], [1, ["يوم", "يومين", "أيام", "يوم"]],
];
/** Below two of a unit the smaller one says more: "٦ أسابيع", not "شهر". */
const FROM: Record<number, number> = { 365: 365, 30: 60, 7: 14, 1: 0 };
/** "٣ أسابيع", "شهرين", "يوم": how long a stretch of days is, the way people say it. */
export function spanText(from: IsoDate, to: IsoDate): string {
  const days = Math.max(0, Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000));
  if (days === 7) return "أسبوع";
  const [size, [one, two, few, many]] = SPANS.find(([d]) => days >= FROM[d]!)!;
  const n = Math.round(days / size);
  return n <= 1 ? one : n === 2 ? two : `${toArabicDigits(n)} ${n <= 10 ? few : many}`;
}

/** The instant a clinic's local wall-clock day starts, as an ISO string for queries. */
export function startOfDay(date: IsoDate, timezone = CAIRO): string {
  // Try each whole-hour offset near the zone's and keep the one that lands on midnight;
  // on the one night a year when 00:00 is skipped, that is 01:00.
  for (let h = -1; h <= 25; h++) {
    const at = new Date(utc(addDays(date, -1)).getTime() + (h + 12) * 3600_000);
    if (dateOf(at, timezone) === date) return at.toISOString();
  }
  return utc(date).toISOString();
}

/** Morning until 12, afternoon until 17, then evening: how the slots are grouped. */
export function partOfDay(at: string | Date, timezone = CAIRO): "الصبح" | "بعد الضهر" | "بالليل" {
  const { hour } = local(at, timezone);
  return hour < 12 ? "الصبح" : hour < 17 ? "بعد الضهر" : "بالليل";
}
