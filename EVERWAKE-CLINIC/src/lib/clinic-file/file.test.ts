import { describe, expect, it } from "vitest";
import { changesIn, nothingToSave } from "./changes";
import { readClinicFile } from "./read";
import { COLUMNS, TABS, type ClinicData, type ListTab, type Tab } from "./tabs";
import { daysText, hoursIn, pounds, slugFor, timeOf, weekdays, yesNo } from "./words";
import { writeClinicFile } from "./write";
import { readBook, writeBook } from "./xlsx";

const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";
const now: ClinicData = {
  clinic: { name: "مركز الشفا", about: null, address: "شارع البحر، طنطا", map_url: "https://maps.app.goo.gl/x", phone: "0402345678", days: 21 },
  specialties: [{ slug: "cardiology", name: "القلب", keywords: ["ضغط", "نهجان"] }, { slug: "internal", name: "الباطنة", keywords: [] }],
  doctors: [
    { id: A, name: "د. سمير عادل", title: "استشاري القلب", specialty: "cardiology", bio: "", fee: 300, follow_up_fee: 0, active: true },
    { id: B, name: "د. نهلة فريد", title: "أخصائي الباطنة", specialty: "internal", bio: "بتتابع السكر & الضغط \"بالراحة\"", fee: 250, follow_up_fee: null, active: false },
  ],
  hours: [6, 1, 3].map((weekday) => ({ doctor: A, weekday, from: "17:00", to: "21:00", slot: 20 })).concat({ doctor: B, weekday: 0, from: "20:00", to: "24:00", slot: 15 }),
  services: [{ name: "رسم قلب", description: null, price: 150 }, { name: "إعادة كشف", description: "خلال أسبوعين", price: 0 }],
  tests: [
    { code: "CBC", name: "صورة دم كاملة", price: 120, prep: null, hours: 4, sensitive: false, active: true, fields: [{ label: "Hemoglobin", unit: "g/dL", range: "12-17" }, { label: "WBC", unit: "", range: "<11" }] },
    { code: "HIV", name: "نقص المناعة", price: 300, prep: "من غير صيام", hours: 24, sensitive: true, active: true, fields: [{ label: "", unit: "", range: "Non-reactive" }] },
  ],
  faqs: [{ question: "بتاخدوا تأمين؟", answer: "لأ، بس بنطلع فاتورة.\nوالدفع كاش أو فيزا." }],
};
const empty: ClinicData = { clinic: { name: "عيادة جديدة", about: null, address: null, map_url: null, phone: null, days: 21 }, specialties: [], doctors: [], hours: [], services: [], tests: [], faqs: [] };

/** A file as someone would have filled it: only the tabs given, each line by its columns' keys. */
function filled(tabs: { [T in ListTab]?: Partial<Record<keyof (typeof COLUMNS)[T], string>>[] }, clinic?: [string, string][]) {
  return writeBook([
    ...(clinic ? [{ name: TABS.clinic, columns: [{ width: 9 }, { width: 9 }], rows: clinic.map((cells) => ({ cells })) }] : []),
    ...Object.entries(tabs).map(([tab, items]) => {
      const columns = Object.entries(COLUMNS[tab as ListTab]) as [string, { head: string; hint: string }][];
      return {
        name: TABS[tab as Tab], columns: columns.map(() => ({ width: 9 })),
        rows: [columns.map(([, c]) => c.head), columns.map(([, c]) => c.hint), ...(items as Record<string, string>[]).map((i) => columns.map(([k]) => i[k] ?? ""))].map((cells) => ({ cells })),
      };
    }),
  ]);
}
const cell = (text: string) => ({ text });

describe("what people type", () => {
  it.each([
    ["5 م", "17:00"], ["5:30 م", "17:30"], ["٥:٣٠ مساءً", "17:30"], ["10 ص", "10:00"], ["17:00", "17:00"], ["17", "17:00"], ["5 PM", "17:00"], ["9.30 ص", "09:30"],
    ["12 الضهر", "12:00"], ["12 م", "12:00"], ["8 بالليل", "20:00"], ["2 بالليل", "02:00"], ["الساعة 6 م", "18:00"], ["5", "ask"], ["5:00", "ask"], ["17 م", "17:00"],
    ["بعد العصر", null], ["25", null], ["5:75 م", null],
  ])("time %s", (typed, meant) => expect(timeOf(cell(typed))).toBe(meant));
  it("midnight is the end of the day only when something ends at it", () => {
    for (const typed of ["12 بالليل", "12 ص", "24:00", "0:00"]) {
      expect(timeOf(cell(typed), true)).toBe("24:00");
      if (typed !== "24:00") expect(timeOf(cell(typed))).toBe("00:00");
    }
  });
  it("a time Excel made into a number", () => {
    expect(timeOf({ text: "0.7083333333333334", number: 17 / 24 })).toBe("17:00");
    expect(timeOf({ text: "0.4375", number: 10.5 / 24 })).toBe("10:30");
    expect(timeOf({ text: "0.20833333333333334", number: 5 / 24 })).toBe("ask"); // five in the morning is a slip
    expect(timeOf({ text: "46000.75", number: 46000.75 })).toBe("18:00");
    expect(timeOf({ text: "17", number: 17 })).toBe("17:00");
  });
  it.each([
    ["السبت، الاتنين، الأربع", [6, 1, 3]], ["السبت والاتنين والاربعاء", [6, 1, 3]], ["الثلاثاء", [2]], ["يوم الحد", [0]], ["الأحد, الخميس", [0, 4]], ["جمعة", [5]],
    ["كل يوم", [6, 0, 1, 2, 3, 4, 5]], ["كل يوم ما عدا الجمعة", [6, 0, 1, 2, 3, 4]], ["يوميا ماعدا الخميس والجمعة", [6, 0, 1, 2, 3]], ["السبت لحد الخميس", null], ["بكرة", null],
  ])("days %s", (typed, meant) => expect(weekdays(cell(typed))).toEqual(meant));
  it("prices, yes and no, and how long a result takes", () => {
    expect(["300", "٣٠٠ جنيه", "1,200 ج.م", "ببلاش", "300.0", "300.5", "حسب الحالة"].map((t) => pounds(cell(t)))).toEqual([300, 300, 1200, 0, 300, null, null]);
    expect(["أيوه", "ايوة", "لأ", "لا", "نعم", "ممكن"].map((t) => yesNo(cell(t)))).toEqual([true, true, false, false, true, null]);
    expect(["24", "24 ساعة", "يومين", "3 أيام", "0", "بسرعة"].map((t) => hoursIn(cell(t)))).toEqual([24, 24, 48, 72, null, null]);
  });
  it("a link's name for a specialty nobody gave one", () => {
    expect(slugFor("القلب والأوعية الدموية", [])).toBe("cardiology");
    expect(slugFor("قلب الأطفال", ["cardiology"])).toBe("cardiology-2");
    expect(slugFor("Dental Care", [])).toBe("dental-care");
    expect(slugFor("الحجامة", [])).toBe("clinic");
  });
  it("days read back the way they are written", () => {
    expect(daysText([0, 1, 2, 3, 4, 6])).toBe("كل يوم ما عدا الجمعة");
    for (const days of [[6, 1, 3], [6, 0, 1, 2, 3, 4], [6, 0, 1, 2, 3, 4, 5], [5]]) expect(weekdays(cell(daysText(days)))).toEqual(days);
  });
});

describe("the clinic's file", () => {
  it("comes back exactly as it went out", () => {
    const { data, problems } = readClinicFile(writeClinicFile(now), now);
    expect(problems).toEqual([]);
    expect(data).toEqual({ ...now, hours: expect.arrayContaining(now.hours) });
    expect(data.hours).toHaveLength(now.hours.length);
    expect(nothingToSave(changesIn(data, now))).toBe(true);
  });
  it("of a new clinic has the explanations and nothing to mistake for data", () => {
    const { data, problems } = readClinicFile(writeClinicFile(empty), empty);
    expect(problems).toEqual([]);
    expect(data).toEqual({ ...empty });
  });
  it("keeps line breaks, quotes and signs", () => {
    const [sheet] = readBook(writeBook([{ name: "a & b", columns: [{ width: 9 }], rows: [{ cells: ["<b>\"x\" & 'y'</b>\nسطر تاني"] }] }]));
    expect(sheet).toEqual({ name: "a & b", rows: [[{ text: "<b>\"x\" & 'y'</b>\nسطر تاني" }]] });
  });
  it("starts a clinic from nothing", () => {
    const { data, problems } = readClinicFile(filled({
      specialties: [{ name: "الأطفال", keywords: "كحة، سخونية" }],
      doctors: [{ name: "د. هدى سالم", title: "أخصائي أطفال", specialty: "الاطفال", fee: "٢٠٠ جنيه" }],
      hours: [{ doctor: "د. هدى سالم", days: "كل يوم ما عدا الجمعة", from: "6 م", to: "12 بالليل" }],
      tests: [{ code: "cbc", name: "صورة دم", price: "120", hours: "4" }], fields: [{ test: "CBC", label: "Hb", range: "12-17" }],
    }, [["اسم العيادة", "عيادة هدى"], ["العنوان", "طنطا"]]), empty);
    expect(problems).toEqual([]);
    expect(data.clinic).toEqual({ ...empty.clinic, name: "عيادة هدى", address: "طنطا" });
    expect(data.specialties).toEqual([{ slug: "pediatrics", name: "الأطفال", keywords: ["كحة", "سخونية"] }]);
    expect(data.doctors).toMatchObject([{ specialty: "pediatrics", fee: 200, follow_up_fee: null, active: true }]);
    expect(data.hours).toHaveLength(6);
    expect(data.hours![0]).toEqual({ doctor: data.doctors![0]!.id, weekday: 6, from: "18:00", to: "24:00", slot: 20 });
    expect(data.tests).toMatchObject([{ code: "CBC", fields: [{ label: "Hb", unit: "", range: "12-17" }] }]);
    expect(data.services).toBeUndefined();
  });
  it("knows a doctor who was renamed, and one who was copied from another's line", () => {
    const line = { title: "استشاري", specialty: "القلب", fee: "300" };
    const renamed = readClinicFile(filled({ doctors: [{ ...line, name: "د. سمير عادل حسن", id: "aaaaaaaa" }], hours: [{ doctor: "د. سمير عادل", days: "السبت", from: "5 م", to: "9 م" }] }), now);
    expect(renamed.problems).toEqual([]);
    expect(renamed.data.doctors![0]!.id).toBe(A);
    expect(renamed.data.hours![0]!.doctor).toBe(A);
    const copied = readClinicFile(filled({ doctors: [{ ...line, name: "د. سمير عادل", id: "aaaaaaaa" }, { ...line, name: "د. حازم", id: "aaaaaaaa" }] }), now);
    expect(copied.problems).toEqual([{ tab: TABS.doctors, row: 4, text: "السطر ده واخد كود د. سمير عادل. لو دكتور جديد امسح الكود." }]);
  });
  it("says what is wrong and on which line, all of it at once", () => {
    const { problems } = readClinicFile(filled({
      specialties: [{ name: "القلب" }, { name: "قلب ", slug: "قلب" }, { name: "القلب" }],
      doctors: [{ name: "د. سمير عادل", title: "استشاري", specialty: "العظام", fee: "حسب" }, { title: "استشاري", specialty: "القلب", fee: "1" }],
      hours: [
        { doctor: "د. سمير عادل", days: "السبت", from: "5", to: "9 م" }, { doctor: "د. سمير عادل", days: "الحد", from: "9 م", to: "2 ص" },
        { doctor: "د. مين", days: "السبت", from: "5 م", to: "9 م" }, { doctor: "د. سمير عادل", days: "السبت", from: "5 م", to: "9 م" }, { doctor: "د. سمير عادل", days: "كل يوم", from: "8 م", to: "10 م" },
      ],
    }, [["لينك المكان على الخريطة", "maps.google.com"]]), now);
    expect(problems.map((p) => [p.tab, p.row])).toEqual([
      [TABS.clinic, 1], [TABS.specialties, 4], [TABS.specialties, 5], [TABS.doctors, 3], [TABS.doctors, 3], [TABS.doctors, 4],
      [TABS.hours, 3], [TABS.hours, 4], [TABS.hours, 5], [TABS.hours, 7],
    ]);
    expect(problems[6]!.text).toContain("الصبح ولا بالليل؟");
    expect(problems[7]!.text).toContain("اكتبه سطرين");
  });
  it("refuses what is not the clinic's file", () => {
    for (const bytes of [new Uint8Array([1, 2, 3]), new TextEncoder().encode("a,b\n1,2")]) expect(readClinicFile(bytes, now).problems[0]!.text).toContain("xlsx");
    expect(readClinicFile(writeBook([{ name: "Sheet1", columns: [], rows: [] }]), now).problems[0]!.text).toContain("مش ملف بيانات العيادة");
  });
});

describe("what would change", () => {
  const change = (edit: (d: ClinicData) => void) => {
    const file = structuredClone(now);
    edit(file);
    return changesIn(file, now);
  };
  it("names each thing, what it was and what it becomes", () => {
    const changes = change((d) => {
      d.doctors[0]!.fee = 350;
      d.doctors.push({ ...d.doctors[0]!, id: "cccccccc-0000-4000-8000-000000000003", name: "د. حازم" });
      d.hours = d.hours.filter((h) => h.doctor === A && h.weekday !== 3);
      d.services.pop();
      d.tests = [{ ...d.tests[0]!, prep: "صايم" }];
    });
    expect(changes).toEqual([
      { tab: TABS.doctors, added: ["د. حازم"], changed: [{ name: "د. سمير عادل", what: [{ field: "سعر الكشف", was: "٣٠٠ جنيه", now: "٣٥٠ جنيه" }] }], removed: [], kept: [] },
      {
        tab: TABS.hours, added: [], kept: [], removed: ["د. نهلة فريد"], changed: [{ name: "د. سمير عادل", what: [{
          field: TABS.hours, was: "السبت، الاتنين، الأربع من ٥:٠٠ م لـ ٩:٠٠ م، الكشف ٢٠ دقيقة", now: "السبت، الاتنين من ٥:٠٠ م لـ ٩:٠٠ م، الكشف ٢٠ دقيقة",
        }] }],
      },
      { tab: TABS.services, added: [], changed: [], removed: ["إعادة كشف"], kept: [] },
      { tab: TABS.tests, added: [], changed: [{ name: "صورة دم كاملة (CBC)", what: [{ field: "التحضير", was: "فاضي", now: "صايم" }] }], removed: [], kept: ["نقص المناعة (HIV)"] },
    ]);
  });
  it("a doctor taken out of the file keeps their hours", () => {
    const changes = change((d) => { d.doctors.pop(); d.hours = d.hours.filter((h) => h.doctor === A); });
    expect(changes).toEqual([{ tab: TABS.doctors, added: [], changed: [], removed: [], kept: ["د. نهلة فريد"] }]);
    expect(nothingToSave(changes)).toBe(true);
  });
  it("a new order is a change", () => {
    const changes = change((d) => { d.doctors.reverse(); });
    expect(changes).toEqual([{ tab: TABS.doctors, added: [], changed: [], removed: [], kept: [], order: ["د. نهلة فريد", "د. سمير عادل"] }]);
    expect(nothingToSave(changes)).toBe(false);
  });
  it("a specialty with a new name is not a change to each of its doctors", () => {
    expect(change((d) => { d.specialties[0]!.name = "القلب والأوعية"; }).map((c) => c.tab)).toEqual([TABS.specialties]);
  });
});
