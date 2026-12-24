import { fill, type OutMessage, type TemplateName } from "./adapters/whatsapp";
import { count, firstName, toArabicDigits } from "./arabic";
import { addDays, dateOf, formatTime, longDate, weekday, type IsoDate } from "./time";
import { aheadText, estimateText, placeText, type Place } from "./turn";

export type MessageClinic = { id: string; slug: string; name: string; timezone: string; phone: string | null; wa_phone_id: string | null; fb_page_id?: string | null; ig_account_id?: string | null };

/** What the database knows about one booking or one offered time (see appointment_facts, offer_facts). */
export type Facts = {
  clinic: MessageClinic;
  starts_at: string; doctor: string; patient: string; phone: string; is_demo: boolean; token: string;
  /** The clinic closed that day after they had booked it (see close_days). */
  away?: boolean;
  appointment_id?: string; status?: string; entry_id?: string; opening_id?: string;
  /** Their place in today's line, for the queue's messages. */
  ahead?: number; turn_at?: string;
};
export type DoctorDay = { clinic: MessageClinic; doctor: string; phone: string | null; list: { at: string; patient: string }[] };

type FollowUpTemplate = "follow_up_reminder" | "follow_up_open";
type LabTemplate = "lab_prep" | "lab_result_ready" | "lab_result_pickup" | "result_link_code";
/** Every template but the few that are not about one booking. */
export type BookingTemplate = Exclude<TemplateName, LabTemplate | FollowUpTemplate | "doctor_day_schedule" | "reply_waiting">;

/** A follow-up nobody has booked yet (see due_follow_ups). The day is the doctor's; the time is held until held_until. */
export type FollowUpMessage = { clinic: MessageClinic; doctor: string; patient: string; phone: string; is_demo: boolean; token: string; date: IsoDate } & (
  | { type: "follow_up_reminder"; starts_at: string; held_until: string }
  | { type: "follow_up_open" });

export type PrepTest = { name: string; prep: string | null; sensitive: boolean };
/** What the database knows about one lab order (see lab_facts). */
export type LabMessage = { clinic: MessageClinic; order_id: string; patient: string; phone: string; is_demo: boolean; doctor: string } & (
  | { type: "lab_prep"; tests: PrepTest[] }
  | { type: "lab_result_ready"; token: string }
  | { type: "lab_result_pickup" }
  | { type: "result_link_code"; otp: string });
type Written = { body: string; message: OutMessage };

/** "السبت ٢٦ ديسمبر الساعة ٦:٣٠ م" */
export function whenText(at: string, timezone: string): string {
  return `${longDate(dateOf(at, timezone))} الساعة ${formatTime(at, timezone)}`;
}

/** "بكرة السبت الساعة ٦:٣٠ م": for a message read now, about a time soon. */
export function soonText(at: string, timezone: string, now = new Date()): string {
  const [day, today] = [dateOf(at, timezone), dateOf(now, timezone)];
  const time = `الساعة ${formatTime(at, timezone)}`;
  if (day === today) return `النهارده ${time}`;
  return day === addDays(today, 1) ? `بكرة ${weekday(day)} ${time}` : whenText(at, timezone);
}

export const pagePath = {
  home: (f: { clinic: { slug: string } }) => `c/${f.clinic.slug}`,
  booking: (f: { clinic: { slug: string }; token: string }) => `c/${f.clinic.slug}/b/${f.token}`,
  change: (f: { clinic: { slug: string }; token: string }) => `c/${f.clinic.slug}/b/${f.token}/change`,
  waitlist: (f: { clinic: { slug: string }; token: string }) => `c/${f.clinic.slug}/w/${f.token}`,
  result: (f: { clinic: { slug: string }; token: string }) => `c/${f.clinic.slug}/r/${f.token}`,
  followUp: (f: { clinic: { slug: string }; token: string }) => `c/${f.clinic.slug}/f/${f.token}`,
};

/** The words of every template about a booking or an offered time. */
export function write(type: BookingTemplate, f: Facts, now?: Date): Written {
  const patient = firstName(f.patient);
  const { clinic, doctor } = f;
  const when = whenText(f.starts_at, clinic.timezone);
  const soon = soonText(f.starts_at, clinic.timezone, now);
  const offer = `${f.token}:${f.opening_id}`;
  switch (type) {
    case "booking_received":
    case "booking_confirmed": return fill(type, [patient, clinic.name, doctor, when], [pagePath.booking(f)]);
    case "booking_moved": return fill(type, [patient, doctor, when], [pagePath.booking(f)]);
    case "booking_cancelled": return fill(type, [patient, doctor, when], [pagePath.home(f)]);
    case "doctor_away": return fill(type, [patient, doctor, clinic.name, when], [pagePath.change(f)]);
    case "reminder_24h": return fill(type, [patient, clinic.name, doctor, soon], [f.token, f.token, f.token]);
    case "reminder_2h": return fill(type, [patient, doctor, soon, clinic.name], [f.token, f.token, f.token]);
    case "waitlist_slot_offer": return fill(type, [patient, doctor, soon], [offer, offer]);
    case "waitlist_slot_taken": return fill(type, [patient, doctor, when], []);
    case "queue_update":
      return fill(type, [patient, doctor, `${aheadText(f.ahead!)}، ${estimateText(f.turn_at!, clinic.timezone, now)}`], [pagePath.booking(f)]);
    case "your_turn_next": return fill(type, [patient, doctor, estimateText(f.turn_at!, clinic.timezone, now)], [pagePath.booking(f)]);
  }
}

/** The button carries the time it was sent about: a tap never books one the patient wasn't told. */
export function writeFollowUp(m: FollowUpMessage, now?: Date): Written {
  const tz = m.clinic.timezone;
  const known = [firstName(m.patient), m.doctor, m.clinic.name];
  return m.type === "follow_up_open"
    ? fill(m.type, [...known, longDate(m.date)], [pagePath.followUp(m)])
    : fill(m.type, [...known, soonText(m.starts_at, tz, now), soonText(m.held_until, tz, now)],
        [`${m.token}:${Date.parse(m.starts_at) / 1000}`, m.token]);
}

/** Meta caps a whole message at 1024 characters; the fixed words and the link use some. */
const LIST_LIMIT = 780;

export function writeDoctorDay(d: DoctorDay): Written {
  const lines = d.list.map((a) => `${formatTime(a.at, d.clinic.timezone)} ${a.patient}`);
  let shown = 0;
  for (let length = 0; shown < lines.length; shown++) {
    length += lines[shown]!.length + 2;
    if (length > LIST_LIMIT) break;
  }
  const rest = lines.length - shown;
  const list = lines.length === 0
    ? "مفيش حجوزات لحد دلوقتي"
    : `${count(lines.length, ["كشف", "كشفين", "كشوفات"])}. ${lines.slice(0, shown).join("، ")}${rest ? `، و${toArabicDigits(rest)} غيرهم في الديسك` : ""}`;
  return fill("doctor_day_schedule", [d.doctor, list], ["desk/appointments"]);
}

const sentence = (text: string) => /[.!؟]$/.test(text) ? text : `${text}.`;

/**
 * "سكر صايم: صايم من ٨ لـ ١٠ ساعات. صورة دم، وظايف كلى: من غير تحضير." A test whose result is only
 * handed over in person is not named on a phone somebody else may be holding.
 */
export function prepText(tests: PrepTest[], limit = 640): string {
  const known = tests.filter((t) => !t.sensitive);
  const groups = new Map<string, string[]>();
  for (const t of tests) {
    const prep = t.prep?.replace(/\s+/g, " ").trim() || "";
    const name = t.sensitive ? (known.length ? "تحليل تاني" : "التحليل المطلوب") : t.name;
    const names = groups.get(prep) ?? [];
    if (!names.includes(name)) names.push(name);
    groups.set(prep, names);
  }
  // What needs something of them first; the rest after.
  const lines = [...groups].filter(([prep]) => prep).map(([prep, names]) => `${names.join("، ")}: ${sentence(toArabicDigits(prep))}`);
  const free = groups.get("");
  const rest = !free ? "" : lines.length ? `${free.join("، ")}: من غير تحضير.` : "مفيش تحضير مطلوب، تعالى في أي وقت المعمل فاتح فيه.";
  const all = [...lines, rest].filter(Boolean).join(" ");
  if (all.length <= limit) return all;

  // Too much for one message. A line that is left out is said to be left out.
  const more = "وفيه تحاليل تانية ليها تحضير، اسأل المعمل عنها قبل ما تيجي.";
  const kept: string[] = [];
  for (const line of lines) if ([...kept, line, more].join(" ").length <= limit) kept.push(line);
  return [...kept, kept.length < lines.length ? more : "باقي التحاليل من غير تحضير."].join(" ");
}

/** `note`: what the front desk reads in its log instead. That there are tests, not which, nor what they said. */
export function writeLab(m: LabMessage): Written & { note: string } {
  const patient = firstName(m.patient);
  switch (m.type) {
    case "lab_prep":
      return { ...fill(m.type, [patient, m.doctor, m.clinic.name, prepText(m.tests)], []), note: `تعليمات التحضير لتحاليل الكشف عند ${m.doctor}.` };
    case "lab_result_ready":
      return { ...fill(m.type, [patient, m.doctor, m.clinic.name], [pagePath.result(m)]), note: READY };
    case "lab_result_pickup":
      return { ...fill(m.type, [patient, m.doctor, m.clinic.name], []), note: READY };
    case "result_link_code":
      return { ...fill(m.type, [m.otp], [m.otp]), note: "كود فتح النتيجة." };
  }
}
const READY = "نتيجة التحاليل جاهزة.";

/** Asks a patient to tap, so that the secretary may answer them again. */
export const writeReplyWaiting = (clinic: { name: string }, conversation: string): Written =>
  fill("reply_waiting", [clinic.name], [conversation]);

/** For the secretary's own WhatsApp, where there are no buttons: the link goes in the text. */
export function bookingText(type: "booking_confirmed" | "doctor_away", f: Facts, siteUrl: string): string {
  return `${write(type, f).body}\n${siteUrl}/${(type === "doctor_away" ? pagePath.change : pagePath.booking)(f)}`;
}

// ------------------------------------------------------------------ plain replies

/** What a patient hears back after tapping a button. */
export const replies = {
  confirmed: (f: Facts) => `تمام يا ${firstName(f.patient)}، ميعادك متأكد: ${f.doctor}، ${soonText(f.starts_at, f.clinic.timezone)}. مستنيينك.`,
  cancelled: (f: Facts, site: string) =>
    `حجزك مع ${f.doctor} يوم ${whenText(f.starts_at, f.clinic.timezone)} اتلغى. ألف سلامة عليك، ولو احتجت ميعاد تاني: ${site}/${pagePath.home(f)}`,
  change: (f: Facts, site: string) => `اختار الميعاد الجديد من هنا، بياناتك موجودة: ${site}/${pagePath.change(f)}`,
  away: (f: Facts, site: string) =>
    `بنعتذرلك يا ${firstName(f.patient)}، ميعادك مع ${f.doctor} يوم ${whenText(f.starts_at, f.clinic.timezone)} مش هنقدر نستقبلك فيه. اختار ميعاد تاني من هنا، بياناتك موجودة: ${site}/${pagePath.change(f)}`,
  wasCancelled: (f: Facts, site: string) => `الحجز ده اتلغى قبل كده. لو حبيت تحجز ميعاد جديد: ${site}/${pagePath.home(f)}`,
  // On the day itself, after the booked time: the doctor is running late, not they.
  inLine: (f: Facts, place: Place, site: string) =>
    `${placeText(place, f.clinic.timezone)}. الدكتور: ${f.doctor}. تابع دورك من هنا: ${site}/${pagePath.booking(f)}\nولو مش هتقدر تيجي اكتبلنا هنا.`,
  over: (f: Facts, site: string) => `الميعاد ده عدى. لو لسه محتاج الكشف، احجز ميعاد جديد: ${site}/${pagePath.home(f)}`,
  taken: (f: Facts, site: string) =>
    `تمام يا ${firstName(f.patient)}، الميعاد بقى بتاعك ومتأكد: ${f.doctor}، ${soonText(f.starts_at, f.clinic.timezone)}. التفاصيل: ${site}/${pagePath.booking(f)}`,
  chooseFollowUp: (f: { clinic: { slug: string }; token: string }, site: string) => `اختار الميعاد اللي يناسبك من هنا، بياناتك موجودة: ${site}/${pagePath.followUp(f)}`,
  // A follow-up: the held time went, the visit already happened, or the doctor took it back.
  timeGone: (f: { clinic: { slug: string }; token: string }, site: string) =>
    `الميعاد ده مبقاش فاضي. اختار ميعاد تاني من هنا، بياناتك موجودة: ${site}/${pagePath.followUp(f)}`,
  notFollowing: (f: { clinic: { slug: string } }, site: string) => `المتابعة دي مبقتش مستنية تأكيد. لو محتاج ميعاد، احجز من هنا: ${site}/${pagePath.home(f)}`,
  tooLate: "للأسف حد سبقك وحجز الميعاد ده. مكانك لسه محفوظ في قايمة الانتظار، وهنبلغك أول ما يفضى غيره.",
  notWaiting: "إنت مش في قايمة الانتظار دلوقتي، فالعرض ده خلص.",
  skipped: "تمام، سيبناه لغيرك. مكانك لسه محفوظ في قايمة الانتظار، وهنبلغك لو فضي ميعاد تاني.",
};
