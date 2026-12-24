import { toArabicDigits } from "./arabic";
import { dayMonth, type IsoDate } from "./time";

/** What a stretch of days adds up to (private.numbers). Totals only: no patient is in here. */
export type Totals = {
  bookings: number; cancelled: number; came: number; missed: number;
  /** Days gone by, and nobody said whether these came. The last such day, to go and settle it. */
  unmarked: number; unmarked_day: IsoDate | null;
  consultations: number; lab: number; results: number; lab_minutes: number | null; lab_late: number;
};
export type Day = { day: IsoDate; bookings: number; missed: number };
export type Numbers = {
  from: IsoDate; to: IsoDate; days: number; now: Totals;
  /** The same stretch before this one, up to the same hour. Null for a single day. */
  before: Totals | null;
  doctors: { id: string; name: string; specialty: string; bookings: number; came: number; missed: number; revenue: number }[];
  sources: { source: string; bookings: number }[];
  daily: Day[] | null;
  samples: boolean;
};

export const PERIODS = [
  { days: 1, label: "النهارده", before: "" },
  { days: 7, label: "آخر ٧ أيام", before: "الأسبوع اللي قبله" },
  { days: 30, label: "آخر ٣٠ يوم", before: "الشهر اللي قبله" },
] as const;

/** ٤٨٬٢٠٠ */
export const thousands = (n: number) => toArabicDigits(String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, "٬"));

/** The share of patients who didn't come, of those whose time has passed and somebody marked. */
export function missedShare(t: { came: number; missed: number }): number | null {
  const known = t.came + t.missed;
  return known === 0 ? null : Math.round((t.missed / known) * 100);
}
export const percent = (n: number) => `${toArabicDigits(n)}٪`;

/** "٤٥ دقيقة", "٥ ساعات ونص", "يومين": near enough to talk about. */
export function howLong(minutes: number): string {
  if (minutes < 55) return `${toArabicDigits(Math.max(1, Math.round(minutes)))} ${minutes >= 2.5 && minutes < 10.5 ? "دقايق" : "دقيقة"}`;
  const inDays = minutes >= 47.75 * 60;
  const halves = Math.round(minutes / (inDays ? 720 : 30)), whole = Math.floor(halves / 2);
  const [one, two, few] = inDays ? ["يوم", "يومين", "أيام"] : ["ساعة", "ساعتين", "ساعات"];
  const words = whole <= 1 ? one : whole === 2 ? two : `${toArabicDigits(whole)} ${whole <= 10 ? few : one}`;
  return halves % 2 ? `${words} ونص` : words!;
}

export type Change = { text: string; look: string };
const [BETTER, WORSE, SAME] = ["text-positive", "text-critical", "text-muted"];
/** Below this many per cent it is noise, not news. */
const NOISE = 3;

/** "أكتر ١٢٪ من الأسبوع اللي قبله". Null when there was nothing to compare with. */
export function growth(now: number, before: number, than: string): Change | null {
  if (before === 0) return null;
  const change = Math.round(((now - before) / before) * 100);
  if (Math.abs(change) < NOISE) return { text: `زي ${than} تقريبًا`, look: SAME };
  return change > 0 ? { text: `أكتر ${percent(change)} من ${than}`, look: BETTER } : { text: `أقل ${percent(-change)} من ${than}`, look: WORSE };
}
/** For what is better when it is less: says what it was. */
export function drop(now: number | null, before: number | null, was: string | null, than: string, noise = 0): Change | null {
  if (now === null || before === null || was === null) return null;
  if (Math.abs(now - before) <= noise) return { text: `زي ${than} تقريبًا`, look: SAME };
  return now < before ? { text: `أحسن، كانت ${was}`, look: BETTER } : { text: `أعلى، كانت ${was}`, look: WORSE };
}

/** A round top for the axis with a round middle: 0, half, top. */
export function axisTop(most: number): number {
  if (most <= 4) return 4;
  const unit = 10 ** Math.floor(Math.log10(most));
  return [1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].map((n) => n * unit).find((n) => n >= most && Number.isInteger(n / 2)) ?? 10 * unit;
}

/** "من ٢٥ نوفمبر لحد ٢٤ ديسمبر" */
export const rangeText = (from: IsoDate, to: IsoDate) => `من ${dayMonth(from)} لحد ${dayMonth(to)}`;
