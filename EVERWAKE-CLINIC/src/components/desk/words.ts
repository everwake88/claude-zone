import type { Channel } from "@/lib/adapters/automation";
import type { HandoverReason } from "@/lib/assistant/types";
import type { Status } from "@/lib/desk";
import type { Tag } from "@/lib/desk-inbox";

export const CHANNELS: Record<Channel, string> = { whatsapp: "واتساب", instagram: "إنستجرام", messenger: "ماسنجر" };

export const TAGS: Record<Tag, string> = {
  new_booking: "حجز جديد", from_assistant: "من المساعد", question: "استفسار", booking: "حجز", lab: "معمل", complaint: "شكوى",
};

/** Why the assistant stopped and asked for a person. */
export const REASONS: Record<HandoverReason, string> = {
  complaint: "المريض عنده شكوى", medical: "سؤال طبي، لازم حد من العيادة يرد عليه", emergency: "ممكن تكون حالة طارئة، كلّمه دلوقتي",
  asked_for_person: "طلب يكلم حد من العيادة", unknown: "سأل عن حاجة المساعد مالقاهاش في بيانات العيادة",
  confused: "المساعد مفهمش قصده", no_answer: "المساعد مقدرش يرد", other: "بعت حاجة المساعد مش بيقدر يفتحها",
};

export const MESSAGES: Record<string, string> = {
  booking_received: "الحجز وصل", booking_confirmed: "تأكيد الحجز", booking_moved: "تغيير الميعاد", booking_cancelled: "إلغاء الحجز",
  reminder_24h: "التذكير الأول", reminder_2h: "التذكير الأخير", waitlist_slot_offer: "ميعاد فضي", waitlist_slot_taken: "الميعاد اتاخد",
  queue_update: "مكانه في الدور", your_turn_next: "دوره الجاي", doctor_day_schedule: "جدول الدكتور",
  doctor_away: "الميعاد محتاج يتغير", follow_up_reminder: "تذكير المتابعة", follow_up_open: "يختار ميعاد المتابعة",
  lab_prep: "تحضير التحاليل", lab_result_ready: "النتيجة جاهزة", result_link_code: "كود النتيجة", reply: "رد على المريض", reply_waiting: "طلب يكمّل المحادثة",
};

/** What became of a message, and why when it didn't arrive. */
export function messageFate(status: string, error: string | null): { text: string; look: string } {
  switch (status) {
    case "mock": return { text: "تجربة، متبعتتش", look: "text-muted" };
    case "queued": return { text: "مستنية تتبعت", look: "text-caution" };
    case "sending": return { text: "بتتبعت", look: "text-caution" };
    case "sent": return { text: "اتبعتت", look: "text-muted" };
    case "delivered": return { text: "وصلت", look: "text-positive" };
    case "read": return { text: "اتقرت", look: "text-positive" };
    case "skipped": return { text: SKIPPED[error ?? ""] ?? "اتلغت قبل ما تتبعت", look: "text-muted" };
    default: return { text: `موصلتش: ${FAILED[error?.split(":")[0] ?? ""] ?? "واتساب رفضها"}`, look: "font-semibold text-critical" };
  }
}
const SKIPPED: Record<string, string> = {
  booking_changed: "متبعتتش، الميعاد اتغير", slot_taken: "متبعتتش، الميعاد اتاخد", too_late: "متبعتتش، فات وقتها", turn_passed: "متبعتتش، دوره عدى",
  order_changed: "متبعتتش، الدكتور غيّر التحاليل", result_changed: "متبعتتش، المعمل بيراجع النتيجة", follow_up_changed: "متبعتتش، الدكتور غيّر المتابعة",
  day_closed: "متبعتتش، اليوم اتقفل",
};
/** Meta's error numbers that a secretary can do something about. */
const FAILED: Record<string, string> = {
  no_report: "مش واضح وصلت ولا لأ", 551: "المريض قافل الرسايل", 10: "وقت الرد المسموح خلص", 131026: "الرقم مش على واتساب", 131047: "المريض مبعتش حاجة من يوم",
  132001: "نص الرسالة لسه مستني موافقة ميتا", 131042: "الدفع في حساب ميتا محتاج مراجعة",
};

export const SOURCES: Record<string, string> = {
  web: "لينك الحجز", qr: "كارت العيادة", instagram: "إنستجرام", facebook: "فيسبوك", whatsapp: "واتساب",
  messenger: "ماسنجر", agent: "المساعد", desk: "الديسك", follow_up: "متابعة",
};

/** Instead of booked or confirmed, once their day was closed. */
export const AWAY = { label: "محتاج ميعاد تاني", look: "bg-caution-wash text-caution" };

export const STATUS: Record<Status, { label: string; look: string }> = {
  booked: { label: "مستني تأكيد", look: "bg-caution-wash text-caution" },
  confirmed: { label: "متأكد", look: "bg-positive-wash text-positive" },
  arrived: { label: "وصل", look: "bg-navy text-white" },
  in_consultation: { label: "في الكشف", look: "bg-navy text-white" },
  done: { label: "خلص", look: "bg-sunk text-muted" },
  no_show: { label: "مجاش", look: "bg-critical-wash text-critical" },
  cancelled: { label: "اتلغى", look: "text-muted" },
};
