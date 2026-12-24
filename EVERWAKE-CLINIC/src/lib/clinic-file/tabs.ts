import type { WriteSheet } from "./xlsx";

/** What a clinic is made of, as the file and the database both see it. */
export type ClinicData = {
  clinic: { name: string; about: string | null; address: string | null; map_url: string | null; phone: string | null; days: number };
  specialties: { slug: string; name: string; keywords: string[] }[];
  doctors: { id: string; name: string; title: string; specialty: string; bio: string; fee: number; follow_up_fee: number | null; active: boolean }[];
  /** weekday 0 is Sunday; "24:00" is midnight at the end of the day. */
  hours: { doctor: string; weekday: number; from: string; to: string; slot: number }[];
  services: { name: string; description: string | null; price: number | null }[];
  tests: { code: string; name: string; price: number; prep: string | null; hours: number; sensitive: boolean; active: boolean; fields: { label: string; unit: string; range: string }[] }[];
  faqs: { question: string; answer: string }[];
};

export const TABS = {
  read: "اقرأني الأول", clinic: "العيادة", specialties: "التخصصات", doctors: "الدكاترة", hours: "مواعيد الدكاترة",
  services: "الخدمات", tests: "التحاليل", fields: "بنود التحاليل", faqs: "الأسئلة",
} as const;
export type Tab = keyof typeof TABS;

type Column = { head: string; hint: string; needed?: boolean } & WriteSheet["columns"][number];
const YES_NO = ["أيوه", "لأ"];
const from = (tab: Tab, column = "A") => `'${TABS[tab]}'!$${column}$3:$${column}$400`;

/** The columns of each tab, in order. A file is read by these headings, wherever the columns were moved to. */
export const COLUMNS = {
  specialties: {
    name: { head: "التخصص", needed: true, width: 28, hint: "زي: القلب والأوعية الدموية" },
    keywords: { head: "كلمات البحث", width: 60, hint: "الكلام اللي المريض بيكتبه، وبينهم فصلة. زي: ضغط، نهجان، خفقان" },
    slug: { head: "الاسم في اللينك", width: 24, look: "code", hint: "إنجليزي وصغير، زي cardiology. لو سيبته فاضي بنعمله إحنا." },
  },
  doctors: {
    name: { head: "الدكتور", needed: true, width: 28, hint: "زي ما المريض هيشوفه: د. أحمد سامي" },
    title: { head: "اللقب", needed: true, width: 32, hint: "زي: استشاري أمراض القلب" },
    specialty: { head: "التخصص", needed: true, width: 26, choices: from("specialties"), hint: "اختاره من القايمة" },
    bio: { head: "نبذة", width: 60, hint: "سطر أو اتنين عن شغله. المريض بيقراهم قبل ما يحجز." },
    fee: { head: "سعر الكشف", needed: true, width: 14, hint: "بالجنيه، زي 300" },
    follow_up_fee: { head: "سعر المتابعة", width: 14, hint: "فاضي: زي الكشف. 0: من غير رسوم" },
    active: { head: "ظاهر في الحجز", width: 14, choices: YES_NO, hint: "أيوه أو لأ" },
    id: { head: "الكود", width: 12, look: "code", hint: "متغيّرهوش. الدكتور الجديد من غير كود." },
  },
  hours: {
    doctor: { head: "الدكتور", needed: true, width: 28, choices: from("doctors"), hint: "اختاره من القايمة" },
    days: { head: "الأيام", needed: true, width: 40, hint: "زي: السبت، الاتنين، الأربع. أو: كل يوم ما عدا الجمعة" },
    from: { head: "من", needed: true, width: 14, hint: "زي: 5:00 م" },
    to: { head: "لحد", needed: true, width: 14, hint: "زي: 9:00 م" },
    slot: { head: "الكشف كام دقيقة", width: 16, hint: "زي 20. ده الوقت بين كل ميعاد والتاني." },
  },
  services: {
    name: { head: "الخدمة", needed: true, width: 30, hint: "زي: رسم قلب" },
    price: { head: "السعر", width: 14, hint: "بالجنيه. فاضي: من غير سعر" },
    description: { head: "تفاصيل", width: 70, hint: "زي: بيتعمل في نفس يوم الكشف، حوالي عشر دقايق." },
  },
  tests: {
    code: { head: "الكود", needed: true, width: 12, look: "code", hint: "إنجليزي، زي CBC. بيتطبع على العينة." },
    name: { head: "التحليل", needed: true, width: 32, hint: "زي: صورة دم كاملة" },
    price: { head: "السعر", needed: true, width: 12, hint: "بالجنيه" },
    prep: { head: "التحضير", width: 60, hint: "بيوصل المريض زي ما هو. زي: صايم ٨ ساعات، والمياه عادي." },
    hours: { head: "النتيجة بعد كام ساعة", needed: true, width: 18, hint: "زي 24" },
    sensitive: { head: "يتسلم في المعمل بس", width: 18, choices: YES_NO, hint: "أيوه للتحاليل الحساسة: نتيجتها مش بتتبعت على واتساب." },
    active: { head: "شغال", width: 10, choices: YES_NO, hint: "أيوه أو لأ" },
  },
  fields: {
    test: { head: "كود التحليل", needed: true, width: 16, look: "code", choices: from("tests"), hint: "زي CBC" },
    label: { head: "البند", width: 34, hint: "زي Hemoglobin. فاضي لو التحليل رقم واحد." },
    unit: { head: "الوحدة", width: 16, hint: "زي g/dL" },
    range: { head: "المعدل الطبيعي", width: 24, hint: "زي 12-17 أو <200. دكتور المعمل هو اللي يحدده." },
  },
  faqs: {
    question: { head: "السؤال", needed: true, width: 44, hint: "زي: المعمل بيفتح إمتى؟" },
    answer: { head: "الإجابة", needed: true, width: 80, hint: "المساعد بيرد بيها على المرضى." },
  },
} as const satisfies Partial<Record<Tab, Record<string, Column>>>;
export type ListTab = keyof typeof COLUMNS;

/** The clinic's own tab goes down, not across: one line for each thing. */
export const CLINIC_LINES = {
  name: { label: "اسم العيادة", hint: "زي ما المريض يعرفها" },
  about: { label: "نبذة قصيرة", hint: "سطر واحد. زي: عيادات تخصصية ومعمل تحاليل في مكان واحد." },
  address: { label: "العنوان", hint: "بالتفصيل، بيوصل المريض مع الحجز" },
  map_url: { label: "لينك المكان على الخريطة", hint: "من خرايط جوجل: مشاركة، وبعدها انسخ اللينك" },
  phone: { label: "تليفون العيادة", hint: "الرقم اللي المريض يكلمكم عليه" },
  days: { label: "الحجز مفتوح لكام يوم قدام", hint: "زي 21" },
} as const;

export const WEEK = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
/** Saturday first, as the week goes here. */
export const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];
export const DOCTOR_CODE = 8;
