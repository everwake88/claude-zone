import type { ListenProblem } from "@/lib/listen/listener";

/** Why the typing couldn't start or go on, and what to do about it. */
export const PROBLEMS: Record<ListenProblem, string> = {
  denied: "المتصفح مانع المايك. افتح إعدادات الموقع، واسمح بالمايك، وجرب تاني.",
  no_mic: "مفيش مايك على الجهاز ده. استخدم مايك موبايلك.",
  busy: "تطبيق تاني ماسك المايك. اقفله وجرب تاني.",
  unsupported: "المتصفح ده مش بيدعم المايك. افتح الصفحة من Chrome أو Safari جديد.",
  tap: "الموبايل محتاج لمسة منك عشان يشغّل المايك.",
  not_connected: "الكتابة وقت الكشف لسه متوصلتش في العيادة. اكتب التقرير بنفسك بعد الكشف.",
  not_active: "الكشف ده خلص، فالكتابة وقفت.",
  offline: "النت فاصل. اتأكد منه وجرب تاني.",
  service: "خدمة الكتابة مش بترد. اللي اتكتب محفوظ، وتقدر تجرب تاني كمان شوية.",
};
