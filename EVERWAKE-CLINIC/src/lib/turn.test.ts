import { describe, expect, it } from "vitest";
import { aheadText, clockText, estimateText, placeText, waitText } from "./turn";

const now = new Date("2026-12-26T16:20:00Z"); // 6:20 pm in Cairo
const inMinutes = (n: number) => new Date(now.getTime() + n * 60_000).toISOString();

describe("how long still", () => {
  it.each([
    [-5, "خلال دقايق"], [0, "خلال دقايق"], [2, "خلال دقايق"], [4, "حوالي ٥ دقايق"], [11, "حوالي ١٠ دقايق"], [18, "حوالي ٢٠ دقيقة"], [29, "حوالي نص ساعة"],
    [44, "حوالي ٤٥ دقيقة"], [57, "حوالي ٥٥ دقيقة"], [58, "حوالي ساعة"], [70, "حوالي ساعة وربع"], [92, "حوالي ساعة ونص"], [107, "حوالي ساعة وتلات أرباع"], [118, "حوالي ساعتين"], [212, "حوالي ٣ ساعات ونص"],
  ])("%i minutes", (minutes, words) => expect(waitText(inMinutes(minutes), now)).toBe(words));

  it("adds the clock, which is still true when it is read later", () => {
    expect(clockText(inMinutes(18), "Africa/Cairo")).toBe("٦:٤٠ م");
    expect(estimateText(inMinutes(20), "Africa/Cairo", now)).toBe("حوالي ٢٠ دقيقة، يعني على ٦:٤٠ م");
    expect(estimateText(inMinutes(1), "Africa/Cairo", now)).toBe("خلال دقايق");
  });
  it("counts people", () => expect([1, 2, 3, 11].map(aheadText)).toEqual(["قدامك واحد", "قدامك اتنين", "قدامك ٣", "قدامك ١١"]));
});

describe("the whole answer", () => {
  const place = { ahead: 2, at: inMinutes(20), next: false, running: true };
  it("is the film's sentence", () => expect(placeText(place, "Africa/Cairo", now)).toMatch(/^قدامك اتنين، حوالي ٢٠ دقيقة/));
  it("says when they are next", () => expect(placeText({ ...place, ahead: 1, next: true }, "Africa/Cairo", now)).toMatch(/^الدور الجاي دورك، حوالي ٢٠ دقيقة/));
  it("gives no time while nobody goes in", () => expect(placeText({ ...place, running: false }, "Africa/Cairo", now)).not.toMatch(/دقيقة|٦:٤٠/));
  it("still welcomes someone late", () => expect(placeText({ ahead: null, at: null, next: false, running: true }, "Africa/Cairo", now)).toContain("هندخلك في أقرب دور"));
});
