import { describe, expect, it } from "vitest";
import { count, firstName, foldArabic, initial, matchesQuery, toArabicDigits, toWesternDigits } from "./arabic";
import { formatPhone, parseEgyptianMobile, whatsappLink } from "./phone";
import { addDays, dateOf, formatTime, isIsoDate, longDate, partOfDay, relativeDay, startOfDay } from "./time";

describe("phone", () => {
  it.each([
    "01012345678", "٠١٠١٢٣٤٥٦٧٨", "010 1234 5678", "010-1234-5678", "+201012345678", "00201012345678",
    "201012345678", "+20 0101 234 5678", "1012345678", "۰۱۰۱۲۳۴۵۶۷۸",
  ])("reads %s", (input) => expect(parseEgyptianMobile(input)).toBe("+201012345678"));

  it.each(["", "0101234567", "010123456789", "01312345678", "0223456789", "abc", "+966501234567"])(
    "refuses %s", (input) => expect(parseEgyptianMobile(input)).toBeNull());

  it("shows and links", () => {
    expect(formatPhone("+201012345678")).toBe("0101 234 5678");
    expect(whatsappLink("+201012345678", "أهلًا & سهلًا")).toMatch(/^https:\/\/wa\.me\/201012345678\?text=%D8.*%26/);
  });
});

describe("arabic", () => {
  it("converts digits both ways", () => {
    expect(toArabicDigits("2026/12")).toBe("٢٠٢٦/١٢");
    expect(toWesternDigits("٤٥ و ۷")).toBe("45 و 7");
  });

  it("finds a specialty however it is spelled", () => {
    expect(matchesQuery("العظام ركبة ضهر", "ركبه")).toBe(true);
    expect(matchesQuery("العظام ركبة ضهر", "الركبة")).toBe(true);
    expect(matchesQuery("د. أحمد سامي", "احمد سامى")).toBe(true);
    expect(matchesQuery("العظام ركبة ضهر", "قلب")).toBe(false);
    expect(foldArabic("  مُنى   خليل ")).toBe("مني خليل");
  });

  it("counts the way it is spoken", () => {
    const w = ["ميعاد", "ميعادين", "مواعيد"] as const;
    expect([1, 2, 3, 10, 11, 100, 103].map((n) => count(n, w))).toEqual(
      ["ميعاد واحد", "ميعادين", "٣ مواعيد", "١٠ مواعيد", "١١ ميعاد", "١٠٠ ميعاد", "١٠٣ مواعيد"]);
  });

  it("takes one initial, without the title", () => expect(["د. كريم سامي", "نهى"].map(initial)).toEqual(["ك", "ن"]));
});

describe("time", () => {
  it("formats in Cairo, winter and summer", () => {
    expect(formatTime("2026-12-23T15:00:00Z")).toBe("٥:٠٠ م"); // UTC+2
    expect(formatTime("2026-07-01T15:00:00Z")).toBe("٦:٠٠ م"); // UTC+3, daylight saving
    expect(formatTime("2026-12-23T22:05:00Z")).toBe("١٢:٠٥ ص");
    expect(dateOf("2026-12-23T22:05:00Z")).toBe("2026-12-24");
  });

  it("names days", () => {
    expect(longDate("2026-12-23")).toBe("الأربع ٢٣ ديسمبر");
    expect(relativeDay("2026-12-23", "2026-12-23")).toBe("النهارده");
    expect(relativeDay("2027-01-01", "2026-12-31")).toBe("بكرة");
    expect(relativeDay("2026-12-26", "2026-12-23")).toBe("السبت");
    expect(relativeDay("2026-12-30", "2026-12-23")).toBe("الأربع ٣٠ ديسمبر");
    expect(relativeDay("2026-12-22", "2026-12-23")).toBe("التلات ٢٢ ديسمبر");
  });

  it("does date arithmetic and checks input", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("x")).toBe(false);
  });

  it("finds local midnight, including the night the clocks change", () => {
    expect(startOfDay("2026-12-23")).toBe("2026-12-22T22:00:00.000Z");
    expect(startOfDay("2026-07-01")).toBe("2026-06-30T21:00:00.000Z");
    expect(startOfDay("2026-04-24")).toBe("2026-04-23T22:00:00.000Z"); // 00:00 does not exist; 01:00 does
  });

  it("groups slots", () => {
    expect(["2026-12-23T09:00:00Z", "2026-12-23T10:00:00Z", "2026-12-23T15:00:00Z"].map((t) => partOfDay(t)))
      .toEqual(["الصبح", "بعد الضهر", "بالليل"]);
  });
});

describe("greeting someone by name", () => {
  it.each([
    ["منى خليل", "منى"], ["عبد الرحمن محمد", "عبد الرحمن"], ["عبدالرحمن محمد", "عبدالرحمن"], ["نور الدين علي", "نور الدين"],
    ["أبو بكر حسن", "أبو بكر"], ["فاطمة الزهراء علي", "فاطمة الزهراء"], ["هبة  الله سمير", "هبة الله"], ["محمد عبد الله", "محمد"], ["سعاد", "سعاد"],
  ])("%s", (name, first) => expect(firstName(name)).toBe(first));
});
