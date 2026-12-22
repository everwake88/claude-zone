import type { Status } from "@/lib/desk";

export const SOURCES: Record<string, string> = {
  web: "لينك الحجز", qr: "كارت العيادة", instagram: "إنستجرام", facebook: "فيسبوك", whatsapp: "واتساب",
  messenger: "ماسنجر", agent: "المساعد", desk: "الديسك", follow_up: "متابعة",
};

export const STATUS: Record<Status, { label: string; look: string }> = {
  booked: { label: "مستني تأكيد", look: "bg-caution-wash text-caution" },
  confirmed: { label: "متأكد", look: "bg-positive-wash text-positive" },
  arrived: { label: "وصل", look: "bg-navy text-white" },
  in_consultation: { label: "في الكشف", look: "bg-navy text-white" },
  done: { label: "خلص", look: "bg-sunk text-muted" },
  no_show: { label: "مجاش", look: "bg-critical-wash text-critical" },
  cancelled: { label: "اتلغى", look: "text-muted" },
};
