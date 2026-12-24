import { whenText } from "../messages";
import { addDays, longDate, type IsoDate } from "../time";

/** When this doctor sees patients: the weekly days (0 is Sunday), and the dates that differ. */
export type Hours = { weekdays: number[]; closed: IsoDate[]; extra: IsoDate[] };
export const worksOn = (h: Hours, day: IsoDate) =>
  !h.closed.includes(day) && (h.extra.includes(day) || h.weekdays.includes(new Date(`${day}T00:00:00Z`).getUTCDay()));

export type News = { text: string; look: string };
const TOLD: Record<string, News> = {
  queued: { text: "التذكير في الطريق للمريض على واتساب.", look: "text-muted" },
  sending: { text: "التذكير في الطريق للمريض على واتساب.", look: "text-muted" },
  sent: { text: "التذكير اتبعت للمريض على واتساب، ولسه مأكدش.", look: "text-muted" },
  delivered: { text: "التذكير وصل للمريض على واتساب، ولسه مأكدش.", look: "text-muted" },
  read: { text: "المريض قرا التذكير، ولسه مأكدش.", look: "text-muted" },
  mock: { text: "تجربة: التذكير اتكتب، ومتبعتش على واتساب.", look: "text-muted" },
  failed: { text: "التذكير موصلش للمريض. خلي السكرتارية تكلمه.", look: "font-semibold text-critical" },
};

/** What has become of the day the doctor set, in one line under it. */
export function followUpNews(f: {
  date: IsoDate; today: IsoDate; timezone: string;
  /** How many days before it the clinic reminds; 0, never. */
  ahead: number;
  /** What happened to the reminder, once there was one. */
  told: string | null;
  booking: { starts_at: string; status: string } | null;
}): News {
  if (f.booking) {
    const when = whenText(f.booking.starts_at, f.timezone);
    if (f.booking.status === "booked") return { text: `المريض حجز ${when}، ومستني تأكيد العيادة.`, look: "text-muted" };
    return { text: f.booking.status === "confirmed" ? `الميعاد متأكد: ${when}.` : `المريض جه ${when}.`, look: "text-positive" };
  }
  if (f.date < f.today) return { text: "اليوم عدى والمريض محجزش.", look: "text-caution" };
  if (f.told) return TOLD[f.told] ?? TOLD.failed!;
  if (f.ahead === 0) return { text: "التذكير مقفول من إعدادات العيادة، فمش هيوصل للمريض حاجة.", look: "text-caution" };
  const day = addDays(f.date, -f.ahead);
  return { text: day <= f.today ? "التذكير هيتبعت للمريض خلال شوية." : `التذكير هيتبعت للمريض ${longDate(day)}.`, look: "text-muted" };
}
