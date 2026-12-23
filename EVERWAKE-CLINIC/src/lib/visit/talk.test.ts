import { describe, expect, it } from "vitest";
import { DEMO_TALKS } from "../adapters/demo-talk";
import { Assembler, mergeTurns, whoSaid, type Token, type Turn } from "./talk";

const word = (text: string, voice = "1", final = true, from?: number): Token => ({ text, voice, final, from, to: from === undefined ? undefined : from + 200 });

describe("putting pieces of words into lines", () => {
  it("starts a line when the voice changes, and lets a line grow under the same id", () => {
    const a = new Assembler("s1");
    expect(a.push([word("إيه "), word("اللي ")]).turns).toEqual([{ id: "s1-1", voice: "s1:1", text: "إيه اللي" }]);
    expect(a.push([word("تاعبك؟"), word("بنهج", "2")]).turns).toEqual([
      { id: "s1-1", voice: "s1:1", text: "إيه اللي تاعبك؟" }, { id: "s1-2", voice: "s1:2", text: "بنهج" },
    ]);
  });
  it("joins a word that arrives in pieces", () => {
    const a = new Assembler("s");
    expect(a.push([word("Con"), word("cor"), word(" 5")]).turns.at(-1)?.text).toBe("Concor 5");
  });
  it("keeps unsettled words apart, and only as long as they last", () => {
    const a = new Assembler("s");
    expect(a.push([word("بقالي"), word(" أسب", "1", false), word("وع", "1", false)])).toEqual({
      turns: [{ id: "s-1", voice: "s:1", text: "بقالي" }], interim: [{ voice: "s:1", text: "أسبوع" }],
    });
    expect(a.push([word(" أسبوعين")])).toEqual({ turns: [{ id: "s-1", voice: "s:1", text: "بقالي أسبوعين" }], interim: [] });
  });
  it("starts a line after a silence, but never in the middle of a word", () => {
    const a = new Assembler("s");
    a.push([word("طيب", "1", true, 0)]);
    expect(a.push([word("ة", "1", true, 9000)]).turns[0]!.id).toBe("s-1");
    expect(a.push([word(" خد نفس", "1", true, 20_000)]).turns[0]!.id).toBe("s-2");
  });
  it("starts a line after the listening stopped", () => {
    const a = new Assembler("s");
    a.push([word("أول")]);
    a.cut();
    expect(a.push([word(" تاني")]).turns[0]).toEqual({ id: "s-2", voice: "s:1", text: "تاني" });
  });
  it("ignores the service's own marks", () => {
    expect(new Assembler("s").push([word("<end>"), word("<fin>"), word("  ")])).toEqual({ turns: [], interim: [] });
  });
  it("never makes a line longer than the visit accepts", () => {
    const a = new Assembler("s");
    const turns = Array.from({ length: 900 }, () => a.push([word("كلام ")]).turns.at(-1)!);
    expect(Math.max(...turns.map((t) => t.text.length))).toBeLessThan(1200);
  });
});

describe("the same lines from two places", () => {
  const t = (id: string, text: string, more: Partial<Turn> = {}): Turn => ({ id, voice: "s:1", text, ...more });
  it("replaces in place and adds at the end", () => {
    expect(mergeTurns([t("s-1", "أ"), t("s-2", "ب")], [t("s-3", "ج"), t("s-1", "أ ب")]).map((x) => x.text)).toEqual(["أ ب", "ب", "ج"]);
  });
  it("never goes back to an earlier, shorter version, or loses who said it", () => {
    expect(mergeTurns([t("s-1", "كلام كامل", { speaker: "doctor" })], [t("s-1", "كلام")])[0]!.text).toBe("كلام كامل");
    expect(mergeTurns([t("s-1", "كلام", { speaker: "doctor" })], [t("s-1", "كلام كامل")])[0]).toMatchObject({ text: "كلام كامل", speaker: "doctor" });
  });
});

describe("who is who", () => {
  it.each(Object.entries(DEMO_TALKS))("tells the doctor from the patient by what they say: %s", (_, talk) => {
    for (const swap of [false, true]) {
      const turns = talk.lines.map(([who, text], i): Turn => ({ id: `s-${i + 1}`, voice: (who === "doctor") === swap ? "s:2" : "s:1", text }));
      const who = whoSaid(turns);
      expect(turns.map(who)).toEqual(talk.lines.map(([w]) => w));
    }
  });
  it("counts a new connection's voices afresh", () => {
    const turns: Turn[] = [
      { id: "a-1", voice: "a:1", text: "إيه اللي تاعبك؟" }, { id: "a-2", voice: "a:2", text: "بقالي يومين بكح" },
      { id: "b-1", voice: "b:1", text: "وبنهج لما بطلع السلم" }, { id: "b-2", voice: "b:2", text: "بتنام كويس؟" },
    ];
    expect(turns.map(whoSaid(turns))).toEqual(["doctor", "patient", "patient", "doctor"]);
  });
  it("believes the doctor over the guess, and a line's own label over both", () => {
    const turns: Turn[] = [{ id: "a-1", voice: "a:1", text: "إيه اللي تاعبك؟" }, { id: "a-2", voice: "a:2", text: "بنهج", speaker: "patient" }];
    expect(turns.map(whoSaid(turns, { "a:1": "patient", "a:2": "doctor" }))).toEqual(["patient", "patient"]);
  });
});
