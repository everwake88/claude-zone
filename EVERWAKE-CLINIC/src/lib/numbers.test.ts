import { describe, expect, it } from "vitest";
import { axisTop, drop, growth, howLong, missedShare, thousands } from "./numbers";

describe("the owner's numbers, in words", () => {
  it.each([[0, "٠"], [950, "٩٥٠"], [48200, "٤٨٬٢٠٠"], [1234567, "١٬٢٣٤٬٥٦٧"]])("%d", (n, text) => expect(thousands(n)).toBe(text));
  it.each([[45, "٤٥ دقيقة"], [5, "٥ دقايق"], [58, "ساعة"], [92, "ساعة ونص"], [120, "ساعتين"], [318, "٥ ساعات ونص"], [1450, "٢٤ ساعة"], [2880, "يومين"], [3700, "يومين ونص"], [5800, "٤ أيام"]])(
    "%d minutes", (n, text) => expect(howLong(n)).toBe(text));
  it("counts the missed among those known, and says nothing when none is", () => {
    expect(missedShare({ came: 44, missed: 6 })).toBe(12);
    expect(missedShare({ came: 0, missed: 0 })).toBeNull();
  });
  it("compares, and calls a small change no change", () => {
    expect(growth(112, 100, "الأسبوع اللي قبله")).toEqual({ text: "أكتر ١٢٪ من الأسبوع اللي قبله", look: "text-positive" });
    expect(growth(80, 100, "الأسبوع اللي قبله")?.text).toBe("أقل ٢٠٪ من الأسبوع اللي قبله");
    expect(growth(101, 100, "الأسبوع اللي قبله")?.look).toBe("text-muted");
    expect(growth(5, 0, "الأسبوع اللي قبله")).toBeNull();
  });
  it("knows that fewer missed is better", () => {
    expect(drop(9, 14, "١٤٪", "الشهر اللي قبله")).toEqual({ text: "أحسن، كانت ١٤٪", look: "text-positive" });
    expect(drop(14, 9, "٩٪", "الشهر اللي قبله")?.look).toBe("text-critical");
    expect(drop(300, 310, "٥ ساعات", "الشهر اللي قبله", 30)?.look).toBe("text-muted");
    expect(drop(null, 9, "٩٪", "الشهر اللي قبله")).toBeNull();
  });
  it.each([[0, 4], [3, 4], [7, 8], [12, 12], [13, 16], [41, 50], [55, 60], [101, 120], [161, 200]])("an axis for %d tops at %d", (most, top) => {
    expect(axisTop(most)).toBe(top);
    expect(Number.isInteger(axisTop(most) / 2)).toBe(true);
  });
});
