import { CLINIC_LINES, COLUMNS, DOCTOR_CODE, TABS, type ClinicData, type ListTab } from "./tabs";
import { daysText, groupHours, timeText } from "./words";
import { writeBook, type WriteSheet } from "./xlsx";

const READ_FIRST = [
  "كل صفحة تحت فيها جزء من بيانات العيادة. اكتب من أول السطر الفاضي اللي بعد الشرح.",
  "لما تخلص احفظ الملف، وارفعه من نفس المكان اللي نزّلته منه. هنوريك كل اللي هيتغيّر الأول، ومفيش حاجة بتتغيّر غير لما توافق.",
  "ابدأ بصفحة التخصصات، وبعدها الدكاترة، وبعدها مواعيدهم.",
  "الدكتور أو التخصص أو التحليل اللي تمسح سطره بيفضل زي ما هو. عشان تخفيه من الحجز اكتب «لأ» في عمود «ظاهر في الحجز»، أو «شغال» للتحليل.",
  "مواعيد الدكاترة والخدمات والأسئلة بتبقى زي الملف بالظبط: السطر اللي تمسحه بيتشال.",
  "متغيّرش أسامي الصفحات ولا سطر العناوين، ومتغيّرش الكود بتاع أي دكتور.",
  "الحسابات بتاعة الدكاترة والموظفين مش هنا، بتتعمل من صفحة «الحسابات». والصور واللوجو بيترفعوا من صفحة بيانات العيادة.",
];

/** The clinic's own data as a workbook to fill in. A new clinic's has the explanations and nothing else. */
export function writeClinicFile(d: ClinicData): Uint8Array {
  const doctor = new Map(d.doctors.map((x) => [x.id, x.name]));
  const specialty = new Map(d.specialties.map((x) => [x.slug, x.name]));
  const yesNo = (v: boolean) => (v ? "أيوه" : "لأ");
  const price = (v: number | null) => (v === null ? "" : String(v));

  const list = <T extends ListTab>(tab: T, items: Record<keyof (typeof COLUMNS)[T], string>[]): WriteSheet => {
    const columns = Object.entries(COLUMNS[tab]) as [keyof (typeof COLUMNS)[T], WriteSheet["columns"][number] & { head: string; hint: string }][];
    return {
      name: TABS[tab], frozen: 2,
      columns: columns.map(([, { width, look, choices }]) => ({ width, look, choices })),
      rows: [
        { look: "head", height: 26, cells: columns.map(([, c]) => c.head) },
        { look: "hint", height: 48, cells: columns.map(([, c]) => c.hint) },
        ...items.map((item) => ({ cells: columns.map(([key]) => item[key]) })),
      ],
    };
  };

  return writeBook([
    {
      name: TABS.read, columns: [{ width: 100, look: "para" }],
      rows: [{ look: "title", height: 34, cells: [d.clinic.name ? `بيانات ${d.clinic.name}` : "بيانات العيادة"] }, ...READ_FIRST.map((text) => ({ cells: [text], height: 40 }))],
    },
    {
      name: TABS.clinic, frozen: 1, columns: [{ width: 30, look: "label" }, { width: 60 }, { width: 60, look: "hint" }],
      rows: [
        { look: "head", height: 26, cells: ["", "اكتب هنا", "شرح"] },
        ...(Object.entries(CLINIC_LINES) as [keyof typeof CLINIC_LINES, { label: string; hint: string }][])
          .map(([key, { label, hint }]) => ({ height: 36, cells: [label, String(d.clinic[key] ?? ""), hint] })),
      ],
    },
    list("specialties", d.specialties.map((s) => ({ name: s.name, keywords: s.keywords.join("، "), slug: s.slug }))),
    list("doctors", d.doctors.map((x) => ({
      name: x.name, title: x.title, specialty: specialty.get(x.specialty) ?? "", bio: x.bio, fee: price(x.fee), follow_up_fee: price(x.follow_up_fee),
      active: yesNo(x.active), id: x.id.slice(0, DOCTOR_CODE),
    }))),
    list("hours", d.doctors.flatMap((x) => groupHours(d.hours.filter((h) => h.doctor === x.id)).map((g) => ({
      doctor: doctor.get(x.id)!, days: daysText(g.days), from: timeText(g.from), to: timeText(g.to), slot: String(g.slot),
    })))),
    list("services", d.services.map((s) => ({ name: s.name, price: price(s.price), description: s.description ?? "" }))),
    list("tests", d.tests.map((t) => ({
      code: t.code, name: t.name, price: price(t.price), prep: t.prep ?? "", hours: String(t.hours), sensitive: yesNo(t.sensitive), active: yesNo(t.active),
    }))),
    list("fields", d.tests.flatMap((t) => t.fields.map((f) => ({ test: t.code, label: f.label, unit: f.unit, range: f.range })))),
    list("faqs", d.faqs.map((f) => ({ question: f.question, answer: f.answer }))),
  ]);
}
