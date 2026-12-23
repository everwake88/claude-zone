import { describe, expect, it } from "vitest";
import { arabicNumber, cleanValues, flagOf, inStage, isLate, rangeWords, testsNamed, turnaround, type LabItem, type LabOrder } from "./lab";

describe("a number and its normal range", () => {
  it.each([
    ["104", "70-99", "high"], ["99", "70-99", undefined], ["70", "70 - 99", undefined], ["69.9", "70–99", "low"],
    ["130", "<130", "high"], ["129", "< 130", undefined], ["5", "≤5", undefined], ["5.1", "<=5", "high"],
    ["40", ">40", "low"], ["41", ">40", undefined], ["40", "≥ 40", undefined], ["6", "up to 5", "high"],
    ["١٠٤", "٧٠-٩٩", "high"], ["٤٫٥", "0.4-4.0", "high"], ["12,500", "4,000-11,000", "high"], ["1200", "1,000-2,000", undefined],
  ])("%s in %s is %s", (value, range, flag) => expect(flagOf(value, range)).toBe(flag));
  it.each([["Negative", "Negative"], ["<5", "0-10"], ["12", "13-17 / 12-15"], ["12", ""], ["", "1-2"], ["1.2.3", "1-2"], ["12 g", "1-2"], ["5", "9-1"], ["5,4", "1-2"]])(
    "doesn't judge %s in %s", (value, range) => expect(flagOf(value, range)).toBeUndefined());
  it("is said in words to the patient", () => {
    expect(["70-99", "<130", ">40", "≤ 5", "≥40", "0.4-4.0", "4,000-11,000"].map(rangeWords))
      .toEqual(["من ٧٠ لـ ٩٩", "أقل من ١٣٠", "أكتر من ٤٠", "لحد ٥", "من ٤٠ وفوق", "من ٠٫٤ لـ ٤٫٠", "من ٤٬٠٠٠ لـ ١١٬٠٠٠"]);
    expect(rangeWords("Negative")).toBeNull();
  });
  it("never shows a point that could be read as a zero", () => {
    expect(arabicNumber("2.1")).toBe("٢٫١");
    expect(arabicNumber("Negative")).toBe("Negative");
  });
});

describe("a typed result", () => {
  it("keeps only the lines that were filled, tidied", () => {
    expect(cleanValues([{ label: " Hb ", value: " ١٣٫١ ", unit: "g/dL", range: "١٢-١٦" }, { label: "WBC", value: "  " }, { value: "x", flag: "high" }]))
      .toEqual({ items: [{ label: "Hb", value: "13.1", unit: "g/dL", range: "12-16" }, { value: "x", flag: "high" }] });
    expect(cleanValues([{ value: "" }])).toEqual({});
  });
});

describe("the board", () => {
  const item = (status: LabItem["status"], expected: string | null = null): LabItem =>
    ({ id: status, name: status, code: "", sample: "", status, collected_at: null, expected_at: expected, hours: 1, sensitive: false, prep: null, note: null, approved_at: null });
  const order = (id: string, ...items: LabItem[]) => ({ id, items, ready_at: null }) as unknown as LabOrder;
  it("shows a patient in every stage they have a sample in, the most urgent first", () => {
    const orders = [order("a", item("processing", "2026-12-26T12:00:00Z"), item("ready")), order("b", item("processing", "2026-12-26T09:00:00Z"))];
    expect(inStage(orders, "processing").map((c) => c.order.id)).toEqual(["b", "a"]);
    expect(inStage(orders, "ready").map((c) => c.items.length)).toEqual([1]);
    expect(inStage(orders, "ordered")).toEqual([]);
  });
  it("calls a sample late only while the lab still has it", () => {
    const now = Date.parse("2026-12-26T10:00:00Z");
    expect(isLate(item("processing", "2026-12-26T09:00:00Z"), now)).toBe(true);
    expect(isLate(item("processing", "2026-12-26T11:00:00Z"), now)).toBe(false);
    expect(isLate(item("ready", "2026-12-26T09:00:00Z"), now)).toBe(false);
  });
  it("counts hours and days the way people do", () => {
    expect([1, 2, 3, 12, 24, 48, 72, 288].map(turnaround)).toEqual(["ساعة", "ساعتين", "٣ ساعات", "١٢ ساعة", "يوم", "يومين", "٣ أيام", "١٢ يوم"]);
  });
});

describe("tests named in the report", () => {
  const tests = [["FBS", "سكر صايم"], ["HBA1C", "سكر تراكمي"], ["CBC", "صورة دم كاملة"], ["TSH", "هرمون الغدة الدرقية"], ["CREAT", "وظايف الكلى (كرياتينين)"], ["URINE", "تحليل بول كامل"], ["ALT", "إنزيمات الكبد"]]
    .map(([code, name]) => ({ code: code!, name: name! }));
  const named = (...lines: string[]) => testsNamed(lines, tests).map((t) => t.code);
  it("are found the way a doctor says them", () => {
    expect(named("تحليل سكر صايم وصورة دم")).toEqual(["FBS", "CBC"]);
    expect(named("TSH", "وظائف كلى")).toEqual(["TSH", "CREAT"]);
    expect(named("كرياتينين", "انزيمات كبد", "تحليل بول")).toEqual(["CREAT", "URINE", "ALT"]);
  });
  it("are not guessed", () => {
    expect(named("أشعة على الصدر", "سكر", "متابعة الضغط", "salt")).toEqual([]);
  });
});
