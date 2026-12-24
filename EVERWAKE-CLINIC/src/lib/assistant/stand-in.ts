import "server-only";
import { count, firstName, foldArabic, matchesQuery, toArabicDigits, toWesternDigits } from "../arabic";
import { whenText } from "../messages";
import { formatPhone, parseEgyptianMobile } from "../phone";
import { dateOf, longDate, relativeDay } from "../time";
import { placeText } from "../turn";
import { CONSENT, siteLinks } from "./brief";
import { openings, runTool, type Context } from "./tools";
import type { HandoverReason } from "./types";

/**
 * Answers in place of the real assistant until n8n and its AI key are connected, so the inbox
 * can be tried end to end. It follows a script and matches words; it only has to show what
 * happens. It uses the real tools, so prices, times and bookings are the clinic's own.
 *
 * It keeps no memory: everything it needs to go on is in its own last message ("الدكتور: …").
 */

const has = (text: string, ...words: string[]) => words.some((w) => foldArabic(text).includes(foldArabic(w)));

const HANDOVER: [HandoverReason, string[]][] = [
  ["emergency", ["مش قادر اتنفس", "مش قادره اتنفس", "نزيف", "اغمي عليه", "اغمى عليه", "وجع في الصدر", "وجع جامد في صدر", "انتحر", "مش قادر اخد نفس"]],
  ["complaint", ["شكوى", "اشتكي", "زعلان", "معامله وحشه", "اسوا", "حرام عليكم", "استنيت ساع", "محدش بيرد", "ضيعتوا"]],
  ["asked_for_person", ["السكرتير", "اكلم حد", "حد يكلمني", "عايز بني ادم", "موظف", "مش عايز روبوت", "اكلم الدكتور", "اكلم دكتور"]],
  ["medical", ["جرعه", "اخد ايه", "اخد دوا", "الدوا", "اوقف العلاج", "اعراض", "ده خطير", "نتيجتي", "التحليل طالع", "يعني ايه عالي", "ينفع اخد", "علاج"]],
];

const field = (text: string, label: string) => new RegExp(`^${label}: (.+)$`, "m").exec(text)?.[1]?.trim();
const numbered = (items: string[]) => items.map((x, i) => `${toArabicDigits(i + 1)}. ${x}`).join("\n");

/** The option they picked from a numbered list: by its number, or by saying enough of it. */
function picked(list: string, reply: string): string | null {
  const options = [...list.matchAll(/^[٠-٩]+\. (.+)$/gm)].map((m) => m[1]!);
  const n = /^\D{0,12}(\d)\D{0,12}$/.exec(toWesternDigits(reply))?.[1];
  if (n && options[Number(n) - 1]) return options[Number(n) - 1]!;
  return options.find((o) => reply.trim().length > 2 && matchesQuery(o, reply)) ?? null;
}

/** @returns the reply, or null when it handed over. */
export async function standIn(c: Context): Promise<string | null> {
  const { turn: { conversation: v, history, bookings, follow_ups }, knowledge: k, site } = c;
  const tz = k.clinic.timezone;
  const at = history.findLastIndex((s) => s.from !== "patient");
  const before = history.slice(0, at + 1).findLast((s) => s.from === "assistant")?.text ?? "";
  const fresh = history.slice(at + 1);
  const said = fresh.map((s) => s.text ?? "").join("\n").trim();
  const handOver = async (reason: HandoverReason, note: string) => (await c.handOver(reason, note), null);

  const media = fresh.findLast((s) => s.kind && !["button", "interactive"].includes(s.kind))?.kind;
  if (media === "audio") return "معلش، مش بقدر أسمع الرسايل الصوتية. ممكن تكتبهالي؟";
  if (media && !said) return handOver("other", "بعت حاجة المساعد مش بيقدر يفتحها.");

  for (const [reason, words] of HANDOVER) if (has(said, ...words)) return handOver(reason, `كتب: ${said.slice(0, 300)}`);

  // ------------------------------------------------ in the middle of booking
  const doctor = k.doctors.find((d) => d.name === field(before, "الدكتور"));
  const when = field(before, "الميعاد");
  const patient = field(before, "الاسم");
  const age = field(before, "السن");

  if (doctor && when && patient && age && before.includes(CONSENT)) {
    if (has(said, "لا", "استنى", "مش عايز") && !has(said, "تمام", "احجز")) return "تمام، محجزتش حاجة. لو حبيت ميعاد تاني قوللي.";
    if (!has(said, "اه", "ايوه", "تمام", "موافق", "احجز", "اوك", "ok", "ماشي", "نعم")) return `أحجزلك ${doctor.name}، ${when}؟`;
    const slot = (await openings(k.clinic.id, doctor.id)).flatMap((o) => o.times).find((t) => whenText(t, tz) === when);
    const r = await runTool("create_booking", {
      slot_id: slot ? `${doctor.id}@${new Date(slot).toISOString().slice(0, 16)}Z` : "", patient_name: patient, age,
      phone: field(before, "الموبايل"), patient_agreed: true,
    }, c) as { booked: boolean; booking_page?: string };
    if (!r.booked) return `الميعاد ده لسه محجوز حالًا.\n${await times(doctor)}`;
    return `تم الحجز يا ${firstName(patient)}: ${doctor.name}، ${when}. العيادة هتأكد معاك، ومن هنا تقدر تغيّر الميعاد أو تلغيه:\n${r.booking_page}`;
  }

  if (doctor && when) {
    const digits = toWesternDigits(said);
    const phone = said.match(/[\d٠-٩+][\d٠-٩\s-]{9,}/)?.[0];
    const newAge = age ?? /(?<!\d)(\d{1,3})(?!\d)/.exec(phone ? digits.replace(toWesternDigits(phone), " ") : digits)?.[1];
    const letters = said.replace(phone ?? "", " ").replace(/[\d٠-٩]+|سنه|سنة|سنين|عندي|عمري|السن|اسمي|الاسم|[،,.:\n-]/g, " ").replace(/\s+/g, " ").trim();
    const name = patient ?? (letters.length >= 3 ? letters : undefined);
    const mobile = (phone && parseEgyptianMobile(phone)) || v.phone;
    const lines = [`الدكتور: ${doctor.name}`, `الميعاد: ${when}`, name && `الاسم: ${name}`, newAge && `السن: ${toArabicDigits(toWesternDigits(newAge))}`];
    const summary = lines.filter(Boolean).join("\n");
    if (!name) return `${summary}\nاسم المريض بالكامل إيه؟`;
    if (!newAge) return `${summary}\nوعنده كام سنة؟`;
    if (!mobile) return `${summary}\nورقم الموبايل كام؟`;
    return `${summary}\nالموبايل: ${formatPhone(mobile)}\nالكشف: ${toArabicDigits(doctor.fee)} جنيه\n${CONSENT}. أحجز؟`;
  }

  if (doctor && !when) {
    const slot = picked(before, said);
    if (slot) return `الدكتور: ${doctor.name}\nالميعاد: ${slot}\nاسم المريض بالكامل وسنه؟`;
  }

  // ------------------------------------------------ a new question
  const moved = (b: (typeof bookings)[number]) =>
    `بنعتذرلك، ميعادك مع ${b.doctor}، ${whenText(b.starts_at, tz)}، مش هنقدر نستقبلك فيه. اختار ميعاد تاني من هنا، بياناتك موجودة:\n${siteLinks(k.clinic, site).manage(b.token)}`;
  const inLine = bookings.filter((b) => b.turn);
  const turns = () => inLine.map((b) => `${inLine.length > 1 ? `${b.patient}، ` : ""}${b.doctor}: ${placeText(b.turn!, tz)}.\nتابع الدور من هنا: ${siteLinks(k.clinic, site).manage(b.token)}`).join("\n");
  if (inLine.length && has(said, "دوري", "الدور", "قدامي", "قدامنا", "هستنى", "استنى قد ايه", "اتاخر", "متاخر", "فاضل", "اجي امتى")) return turns();
  if (has(said, "الغي", "إلغاء", "اغير", "تغيير", "أجل", "اعتذر") && !has(said, "احجز")) {
    if (!bookings.length) return handOver("unknown", `عايز يغيّر حجز مش باين من الرقم ده. كتب: ${said.slice(0, 200)}`);
    const b = bookings.find((x) => x.open);
    if (!b) return turns();
    if (b.away) return moved(b);
    return `ميعادك مع ${b.doctor}، ${whenText(b.starts_at, tz)}. من هنا تقدر تغيّره أو تلغيه:\n${siteLinks(k.clinic, site).manage(b.token)}`;
  }
  const back = follow_ups[0];
  if (back && has(said, "متابعة", "المتابعه", "اعادة")) {
    return `متابعتك مع ${back.doctor} يوم ${longDate(back.date)}. أكّدها أو اختار ميعاد تاني من هنا، بياناتك موجودة:\n${siteLinks(k.clinic, site).followUp(back.token)}`;
  }
  if (bookings.length && has(said, "ميعادي", "حجزي")) {
    const off = bookings.find((b) => b.away && b.open);
    if (off) return moved(off);
    return `${bookings.map((b) => `${b.patient}: ${b.doctor}، ${whenText(b.starts_at, tz)}`).join("\n")}\nمستنيينك.`;
  }

  const tests = k.tests.filter((t) => names(t.name, said) || foldArabic(said).split(" ").includes(t.code.toLowerCase()));
  if (tests.length || has(said, "تحليل", "تحاليل", "معمل")) {
    await runTool("list_lab_tests", {}, c);
    if (tests.length) {
      return tests.slice(0, 4).map((t) =>
        `${t.name}: ${toArabicDigits(t.price)} جنيه. ${t.prep_instructions ?? ""} النتيجة بعد ${count(t.turnaround_hours, ["ساعة", "ساعتين", "ساعات"])}.`).join("\n");
    }
    if (!k.faqs.some((f) => close(f.question, said))) return "أنهي تحليل بالظبط؟ اكتبلي اسمه وأقولك السعر والتحضير والنتيجة بتطلع إمتى.";
  }

  const service = k.services.find((s) => names(s.name, said));
  if (service) return `${service.name}: ${service.price ? `${toArabicDigits(service.price)} جنيه` : "من غير رسوم"}. ${service.description ?? ""}`.trim();

  const wanted = k.doctors.find((d) => names(d.name.replace(/^د\s*\.\s*/, ""), said));
  const chosen = wanted ?? k.doctors.find((d) => d.name === picked(before, said)?.split("،")[0]);
  const specialty = k.specialties.find((s) => [s.name, ...s.keywords].some((w) => names(w, said)));
  const booking = has(said, "احجز", "حجز", "ميعاد", "كشف", "دكتور", "معاد");
  if (chosen) return times(chosen);
  if (specialty) {
    const doctors = k.doctors.filter((d) => d.specialty === specialty.name);
    if (doctors.length === 1) return times(doctors[0]!);
    return `في ${specialty.name} عندنا:\n${numbered(doctors.map(card))}\nتحب تحجز مع مين؟`;
  }

  const answer = k.faqs.find((f) => close(f.question, said));
  if (answer) return answer.answer;
  if (has(said, "فين", "عنوان", "العنوان", "لوكيشن") && k.clinic.address) return `${k.clinic.address}${k.clinic.map_url ? `\n${k.clinic.map_url}` : ""}`;
  // Between choosing a doctor and a time: whatever that was, the times are still the question.
  if (doctor && !when) return `نختار الميعاد الأول، رد برقمه من دول.\n${await times(doctor)}`;
  if (booking || has(said, "بكام", "سعر", "الأسعار")) return `عندنا:\n${numbered(k.doctors.map(card))}\nتحب تحجز مع مين؟`;
  if (has(said, "شكرا", "متشكر", "تسلم")) return "العفو، تحت أمرك في أي وقت.";
  if (has(said, "السلام", "مساء", "صباح", "اهلا", "هاي", "الو")) return "تحت أمرك. تحب تحجز كشف، ولا تسأل عن سعر أو تحليل؟";

  if (before.startsWith("مش متأكد إني فاهم")) return handOver("confused", `المساعد مفهمش مرتين. آخر رسالة: ${said.slice(0, 200)}`);
  return "مش متأكد إني فاهم قصدك. ممكن تكتبها بطريقة تانية؟ أقدر أساعدك في الحجز وأسعار الكشف والتحاليل.";

  function card(d: (typeof k.doctors)[number]): string {
    const next = d.next_free ? `، أقرب ميعاد ${relativeDay(dateOf(d.next_free, tz), k.today)}` : "";
    return `${d.name}، ${d.specialty}، الكشف ${toArabicDigits(d.fee)} جنيه${next}`;
  }

  async function times(d: (typeof k.doctors)[number]): Promise<string> {
    const free = await openings(k.clinic.id, d.id);
    if (!free.length) return `${d.name} مفيش عنده مواعيد فاضية قريب. تقدر تسيب اسمك في قايمة الانتظار من هنا:\n${siteLinks(k.clinic, site).book}`;
    const some = free.slice(0, 3).map((o) => whenText(o.times[Math.floor(o.times.length / 3)]!, tz));
    return `الدكتور: ${d.name}\nالكشف ${toArabicDigits(d.fee)} جنيه، وأقرب المواعيد:\n${numbered(some)}\nأنهي واحد يناسبك؟`;
  }
}

/** Every word of the name (or its first two) is in what they wrote. */
function names(name: string, said: string): boolean {
  const bare = (w: string) => w.replace(/^(?:وال|بال|لل|ال|و|ب)(?=.{2})/, "");
  const words = foldArabic(said).split(/[\s،,؟?.!]+/).map(bare);
  const parts = foldArabic(name).replace(/[()]/g, " ").split(" ").filter((w) => w.length > 1).map(bare);
  return parts.length > 0 && parts.slice(0, 2).every((p) => words.includes(p));
}

/** Two of the question's words, or half of them. */
function close(question: string, said: string): boolean {
  const words = foldArabic(question).replace(/[؟?]/g, "").split(" ").filter((w) => w.length > 3);
  const hits = words.filter((w) => foldArabic(said).includes(w)).length;
  return hits >= Math.min(2, words.length) && hits > 0;
}

