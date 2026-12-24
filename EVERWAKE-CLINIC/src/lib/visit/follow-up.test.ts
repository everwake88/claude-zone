import { describe, expect, it } from "vitest";
import { followUpNews, worksOn } from "./follow-up";

const base = { date: "2026-12-30", today: "2026-12-24", timezone: "Africa/Cairo", ahead: 2, told: null, booking: null };
const text = (over: Partial<Parameters<typeof followUpNews>[0]> = {}) => followUpNews({ ...base, ...over }).text;

describe("what became of the follow-up", () => {
  it("says when the patient will hear about it", () => {
    expect(text()).toBe("التذكير هيتبعت للمريض الاتنين ٢٨ ديسمبر.");
    expect(text({ date: "2026-12-25" })).toBe("التذكير هيتبعت للمريض خلال شوية.");
  });
  it("does not promise a reminder the clinic turned off", () => {
    expect(text({ ahead: 0 })).toContain("مقفول");
  });
  it("tells what was sent from what was only written", () => {
    expect(text({ told: "delivered" })).toContain("وصل للمريض");
    expect(text({ told: "mock" })).toContain("متبعتش");
    expect(followUpNews({ ...base, told: "failed" }).look).toContain("critical");
  });
  it("says it is booked, whatever was sent", () => {
    const starts_at = "2026-12-30T15:20:00Z";
    expect(text({ told: "read", booking: { starts_at, status: "confirmed" } })).toBe("الميعاد متأكد: الأربع ٣٠ ديسمبر الساعة ٥:٢٠ م.");
    expect(text({ booking: { starts_at, status: "booked" } })).toContain("مستني تأكيد العيادة");
    expect(text({ today: "2027-01-02", booking: { starts_at, status: "done" } })).toContain("المريض جه");
  });
  it("says so when the day passed and nobody came", () => {
    expect(text({ today: "2027-01-02", told: "read" })).toBe("اليوم عدى والمريض محجزش.");
  });
});

describe("the doctor's days", () => {
  const hours = { weekdays: [6, 1, 3], closed: ["2026-12-30"], extra: ["2027-01-01"] };
  it.each([["2026-12-26", true], ["2026-12-27", false], ["2026-12-30", false], ["2027-01-01", true]])("%s: %s", (day, works) => {
    expect(worksOn(hours, day)).toBe(works);
  });
});
