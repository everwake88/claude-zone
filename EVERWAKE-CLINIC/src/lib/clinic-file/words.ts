import { foldArabic, toWesternDigits } from "../arabic";
import { WEEK, WEEK_ORDER, type ClinicData } from "./tabs";
import type { Cell } from "./xlsx";

/** What people type into a cell, turned into what it means. `null` is "can't tell". */

const YES = ["ايوه", "ايوا", "اه", "نعم", "صح", "yes", "y", "true", "1"];
const NO = ["لا", "لء", "no", "n", "false", "0"];
export function yesNo(cell: Cell): boolean | null {
  const word = foldArabic(cell.text).replace(/[.!]/g, "");
  return YES.includes(word) ? true : NO.includes(word) ? false : null;
}

const FREE = ["مجانا", "مجاني", "ببلاش", "من غير رسوم", "بدون رسوم"];
/** Whole pounds: "300", "٣٠٠ جنيه", "1,200 ج.م". */
export function pounds(cell: Cell): number | null {
  const text = foldArabic(cell.text);
  if (FREE.includes(text)) return 0;
  const digits = text.replace(/جنيه|ج\.?\s?م\.?|egp|le/g, "").replace(/(?<=\d)[,،٬](?=\d{3}(?!\d))/g, "").replace(/\.0+$/, "").trim();
  return /^\d{1,5}$/.test(digits) ? Number(digits) : null;
}

/** "24", "24 ساعة", "يومين", "3 أيام" → hours */
export function hoursIn(cell: Cell): number | null {
  const text = foldArabic(cell.text);
  if (text === "يوم" || text === "نفس اليوم") return 24;
  if (text === "يومين") return 48;
  const m = /^(\d{1,4})(?:\.0+)?\s*(ساعه|ساعات|يوم|ايام)?$/.exec(text);
  if (!m) return null;
  const hours = Number(m[1]) * (m[2] === "يوم" || m[2] === "ايام" ? 24 : 1);
  return hours > 0 && hours <= 24 * 90 ? hours : null;
}

const DAYS: Record<string, number> = {
  احد: 0, حد: 0, اتنين: 1, اثنين: 1, تلات: 2, تلاتاء: 2, ثلاث: 2, ثلاثاء: 2, التلاتا: 2, تلاتا: 2, اربع: 3, اربعاء: 3, اربعا: 3, خميس: 4, جمعه: 5, سبت: 6,
};
const dayOf = (word: string) => DAYS[word.replace(/^و(?=ال)/, "").replace(/^ال/, "")] ?? DAYS[word.replace(/^و/, "")];

/** "السبت، الاتنين والأربع", "كل يوم", "كل يوم ما عدا الجمعة" → weekdays */
export function weekdays(cell: Cell): number[] | null {
  const text = foldArabic(cell.text).replace(/(^|\s)يوم(?=\s+ال)/g, " ").trim();
  const every = /^(?:كل يوم|كل الايام|يوميا)(?:\s+(?:ما\s?عدا|الا|غير)\s+(.+))?$/.exec(text);
  const listed = every ? every[1] ?? "" : text;
  const days = listed.split(/[\s،,;+/-]+/).filter((w) => w && w !== "و").map(dayOf);
  if (days.some((d) => d === undefined) || (!every && !days.length)) return null;
  return WEEK_ORDER.filter((d) => every ? !days.includes(d) : days.includes(d));
}

const MORNING = ["ص", "صباحا", "الصبح", "صباح", "فجرا", "الفجر", "am", "a.m", "a.m."];
const EVENING = ["م", "مساء", "العصر", "عصرا", "الضهر", "الظهر", "ظهرا", "بعد الضهر", "بعد الظهر", "المغرب", "العشا", "pm", "p.m", "p.m."];
const NIGHT = ["بالليل", "الليل", "ليلا", "بليل"];
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * "5 م", "٥:٣٠ مساءً", "17:00", or a cell Excel turned into a time itself. "ask": five in the morning
 * or in the evening? Guessing would open a clinic at dawn.
 */
export function timeOf(cell: Cell, end = false): string | "ask" | null {
  if (cell.number !== undefined && (cell.number < 1 || cell.number > 25)) {
    const minutes = Math.round((cell.number % 1) * 1440) % 1440;
    if (minutes === 0) return end ? "24:00" : "00:00";
    return minutes < 7 * 60 ? "ask" : clock(minutes);
  }
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*(.*)$/.exec(foldArabic(cell.text).replace(/^الساعه\s*/, ""));
  if (!m) return null;
  const [hour, minute, part] = [Number(m[1]), Number(m[2] ?? 0), m[3]!];
  if (hour > 24 || minute > 59 || (hour === 24 && minute)) return null;
  const midnight = end ? "24:00" : "00:00";
  if (!part) return hour === 24 || (hour === 0 && !minute) ? midnight : hour === 0 || hour > 12 ? clock(hour * 60 + minute) : "ask";
  if (hour === 0 || hour > 12) return MORNING.concat(EVENING, NIGHT).includes(part) && hour < 24 ? clock(hour * 60 + minute) : null;
  const late = NIGHT.includes(part);
  if (hour === 12 && !minute && (late || MORNING.includes(part))) return midnight;
  if (MORNING.includes(part) || (hour === 12 && late)) return clock((hour % 12) * 60 + minute);
  // One to four at night is after midnight; five at night nobody says.
  if (late && hour < 5) return clock(hour * 60 + minute);
  return EVENING.includes(part) || late ? clock((hour % 12) * 60 + minute + 720) : null;
}

/** "17:00" → "5:00 م", the way the file teaches it. */
export function timeText(time: string): string {
  const [h, m] = time.split(":") as [string, string];
  const hour = Number(h);
  return hour === 24 ? "12:00 بالليل" : `${hour % 12 || 12}:${m} ${hour < 12 ? "ص" : "م"}`;
}
export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export const daysText = (days: number[]) => {
  const off = WEEK_ORDER.filter((d) => !days.includes(d));
  if (!off.length) return "كل يوم";
  if (off.length === 1) return `كل يوم ما عدا ${WEEK[off[0]!]}`;
  return WEEK_ORDER.filter((d) => days.includes(d)).map((d) => WEEK[d]).join("، ");
};

/** The same hours on several days are one line. */
export function groupHours(hours: ClinicData["hours"]): { days: number[]; from: string; to: string; slot: number }[] {
  const groups = new Map<string, { days: number[]; from: string; to: string; slot: number }>();
  for (const { weekday, from, to, slot } of hours) {
    const key = `${from}-${to}-${slot}`;
    const group = groups.get(key) ?? { days: [], from, to, slot };
    group.days.push(weekday);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => WEEK_ORDER.indexOf(a.days[0]!) - WEEK_ORDER.indexOf(b.days[0]!) || a.from.localeCompare(b.from));
}

/** The usual names, so that a link reads well when nobody wrote one. */
const SLUGS: [string, string][] = [
  ["قلب", "cardiology"], ["باطن", "internal"], ["اطفال", "pediatrics"], ["جلدي", "dermatology"], ["عظام", "orthopedics"], ["نسا", "gynecology"], ["توليد", "gynecology"],
  ["اسنان", "dental"], ["سنان", "dental"], ["عيون", "ophthalmology"], ["رمد", "ophthalmology"], ["انف", "ent"], ["مخ", "neurology"], ["اعصاب", "neurology"], ["نفسي", "psychiatry"],
  ["مسالك", "urology"], ["جراح", "surgery"], ["صدر", "chest"], ["كلي", "nephrology"], ["كبد", "hepatology"], ["هضمي", "gastroenterology"], ["غدد", "endocrinology"], ["سكر", "diabetes"],
  ["اورام", "oncology"], ["علاج طبيعي", "physiotherapy"], ["تغذيه", "nutrition"], ["تجميل", "plastic-surgery"], ["روماتيزم", "rheumatology"], ["سمع", "audiology"], ["تخاطب", "speech"],
];
export function slugFor(name: string, taken: string[]): string {
  const folded = foldArabic(name);
  const latin = folded.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const base = SLUGS.find(([word]) => folded.includes(word))?.[1] ?? (latin || "clinic");
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(slug)) return slug;
  }
}

export const westernText = (cell: Cell | undefined) => toWesternDigits(cell?.text ?? "").trim();
