import { describe, expect, it } from "vitest";
import { DEMO_TALKS, demoDraft } from "../adapters/demo-talk";
import { addDays } from "../time";
import { cleanReport, emptyReport, heldToTheReports, heldToTheTalk, isEmpty, plainSummary, SECTIONS, type Draft, type PastVisit } from "./report";
import { whoSaid, type Turn } from "./talk";

const TODAY = "2026-12-23";
const turns: Turn[] = [
  { id: "s-1", voice: "s:1", text: "إيه اللي تاعبك؟" },
  { id: "s-2", voice: "s:2", text: "بنهج، وباخد Aspirin 75" },
  { id: "s-3", voice: "s:1", text: "ضغطك 150 على 95. خد Concor 5 وتعالى بعد أسبوعين" },
];
const who = whoSaid(turns);
const draft = (more: Partial<Draft>): Draft => ({ ...emptyReport(), date: null, ...more });
const held = (more: Partial<Draft>) => heldToTheTalk(draft(more), turns, who, TODAY);

describe("the organizer is held to what was said", () => {
  it("drops a line that points at nothing", () => {
    expect(held({ complaint: [{ text: "عنده سكر", turns: [] }, { text: "عنده سكر", turns: ["s-99"] }, { text: "بينهج", turns: ["s-2"] }] }).complaint).toEqual([{ text: "بينهج", turns: ["s-2"], check: undefined }]);
  });
  it.each(["findings", "diagnosis", "plan", "tests"] as const)("takes %s from the doctor only", (key) => {
    expect(held({ [key]: [{ text: "بنهج", turns: ["s-2"] }] })[key]).toEqual([]);
    expect(held({ [key]: [{ text: "الضغط عالي", turns: ["s-3"] }] })[key]).toHaveLength(1);
  });
  it("points at a number or a drug that isn't in the words it cites", () => {
    const { plan } = held({ plan: [{ text: "Concor 5", turns: ["s-3"] }, { text: "Concor 10", turns: ["s-3"] }, { text: "Aspirin", turns: ["s-3"] }, { text: "Concor ٥", turns: ["s-3"] }] });
    expect(plan.map((l) => Boolean(l.check))).toEqual([false, true, true, false]);
  });
  it("keeps a follow-up date only when the doctor said one", () => {
    const back = { said: "تعالى بعد أسبوعين", turns: ["s-3"] };
    expect(held({ follow_up: back, date: "2027-01-06" })).toMatchObject({ follow_up: back, date: "2027-01-06" });
    expect(held({ follow_up: null, date: "2027-01-06" })).toMatchObject({ follow_up: null, date: null });
    expect(held({ follow_up: { said: "هاجي بعد أسبوع", turns: ["s-2"] }, date: "2026-12-30" })).toMatchObject({ follow_up: null, date: null });
    for (const date of [TODAY, "2026-01-06", "2036-01-06", "بعد أسبوعين"]) expect(held({ follow_up: back, date })).toMatchObject({ follow_up: back, date: null });
  });
});

describe("the sample consultations", () => {
  it.each(Object.entries(DEMO_TALKS))("go through the same check without a mark: %s", (slug, talk) => {
    const said = talk.lines.map(([w, text], i): Turn => ({ id: `d-${i + 1}`, voice: w === "doctor" ? "d:1" : "d:2", text }));
    const make = (n: number) => heldToTheTalk(demoDraft(slug, said.slice(0, n).map((t) => t.id), (d) => addDays(TODAY, d)), said.slice(0, n), whoSaid(said), TODAY);
    const full = make(said.length);
    for (const { key } of SECTIONS) {
      expect(full[key]).toHaveLength(talk.report[key].length);
      expect(full[key].filter((l) => l.check)).toEqual([]);
    }
    expect(full.date).toBe(addDays(TODAY, talk.back.days));
    // Stopped halfway: nothing that hadn't been said yet.
    const half = make(6);
    expect(half).toMatchObject({ plan: [], diagnosis: [], follow_up: null, date: null });
    expect(half.complaint).toHaveLength(1);
  });
});

describe("saving", () => {
  it("keeps only the report's own shape", () => {
    const got = cleanReport({ complaint: [{ text: " بينهج ", turns: ["s-2", "x"], check: true, evil: 1 }, { text: "  " }, "نص", null], answers: [{ question: "", text: "" }, { question: "بتنهج؟", text: "" }], audio: "x", follow_up: { said: "" } }, turns);
    expect(got).toEqual({ ...emptyReport(), complaint: [{ text: "بينهج", turns: ["s-2"] }], answers: [{ question: "بتنهج؟", text: "", turns: [] }] });
    expect(cleanReport("x", turns)).toBeNull();
    expect(isEmpty(cleanReport({}, turns)!)).toBe(true);
  });
});

describe("since last visit", () => {
  const visit = (date: string, more: Partial<PastVisit["report"]>, followUp: string | null = null): PastVisit => ({ date, report: { ...emptyReport(), ...more }, followUp });
  const line = (text: string) => [{ text, turns: [] }];
  const visits = [visit("2026-11-02", { complaint: line("بينهج"), plan: line("Concor 5") }), visit("2026-12-01", { complaint: line("ضغطه عالي."), diagnosis: line("ضغط"), tests: line("Echo") }, "2026-12-15")];
  it("speaks of the latest visit in the report's own words", () => {
    expect(plainSummary(visits)).toBe("جه يوم ١ ديسمبر: ضغطه عالي. التشخيص: ضغط. اتطلب: Echo. المتابعة يوم ١٥ ديسمبر.");
    expect(plainSummary([])).toBe("");
    expect(plainSummary([visit("2026-12-01", {})])).toBe("آخر زيارة كانت يوم ١ ديسمبر.");
  });
  it("turns away a rewrite with a number or a name of its own", () => {
    expect(heldToTheReports("جه ١ ديسمبر بضغط عالي، وكان على Concor 5.", visits)).toBe(true);
    expect(heldToTheReports("كان على Concor 10.", visits)).toBe(false);
    expect(heldToTheReports("بياخد Aspirin.", visits)).toBe(false);
    expect(heldToTheReports(" ", visits)).toBe(false);
  });
});
