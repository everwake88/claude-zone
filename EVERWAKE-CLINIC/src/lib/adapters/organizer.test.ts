import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Turn } from "../visit/talk";
import { organizer } from "./organizer";

const turns: Turn[] = [
  { id: "s-1", voice: "s:1", text: "إيه اللي تاعبك؟" }, { id: "s-2", voice: "s:2", text: "بكح بقالي يومين" },
  { id: "s-3", voice: "s:1", text: "دور برد. تعالى بعد أسبوع" }, { id: "s-4", voice: "s:1", text: "حاضر يا دكتور، شكرًا" },
];
const talk = { turns, voices: {}, specialty: { slug: "x", name: "باطنة" }, today: "2026-12-23", summary: null };
const line = (text: string, from: number[], important = false) => ({ text, turns: from, important });
const NOTES = {
  complaint: [line("بيكح بقاله يومين", [2], true)], answers: [{ question: "إيه اللي تاعبك؟", ...line("بيكح", [1, 2]) }], history: [], findings: [],
  diagnosis: [line("دور برد", [3]), line("حساسية صدر", [])], plan: [line("مضاد حيوي", [2])], tests: [line("CBC", [77])],
  follow_up: { said: "تعالى بعد أسبوع", date: "2026-12-30", turns: [3] }, wrong_speakers: [{ turn: 4, speaker: "patient" }, { turn: 40, speaker: "doctor" }],
};

const sse = (text: string, stop: string) => new Response([
  { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  ...(text ? [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }] : []),
  { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 9 } }, { type: "message_stop" },
].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });

let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
const body = (n = 0) => JSON.parse(String(fetcher.mock.calls[n]![1]!.body)) as Record<string, unknown> & { system: string; messages: { content: string }[] };
beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "k");
  vi.stubEnv("REPORT_MODEL", "the-model");
  fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("the report organizer", () => {
  it("is not connected without both a key and a chosen model", () => {
    vi.stubEnv("REPORT_MODEL", "");
    expect(organizer()).toBeNull();
    vi.stubEnv("REPORT_MODEL", "the-model");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(organizer()).toBeNull();
  });

  it("sends numbered, labelled lines, and brings back only what they say", async () => {
    fetcher.mockResolvedValue(sse(JSON.stringify(NOTES), "end_turn"));
    const { draft, speakers } = await organizer()!.organize(talk);
    expect(body()).toMatchObject({ model: "the-model", stream: true });
    expect(body().messages[0]!.content).toContain("[1] الدكتور: إيه اللي تاعبك؟\n[2] المريض: بكح بقالي يومين");
    expect(body().messages[0]!.content).toContain("2026-12-23");
    expect(draft.complaint).toMatchObject([{ text: "بيكح بقاله يومين", turns: ["s-2"], bold: true }]);
    expect(draft.answers).toMatchObject([{ question: "إيه اللي تاعبك؟", turns: ["s-1", "s-2"] }]);
    expect(draft.diagnosis.map((l) => l.text)).toEqual(["دور برد"]); // nobody said "asthma"
    expect(draft.plan).toEqual([]); // the patient's words are not the doctor's plan
    expect(draft.tests).toEqual([]);
    expect(draft.date).toBe("2026-12-30");
    expect(speakers).toEqual({ "s-4": "patient" });
  });

  it("asks once more when the answer broke its shape", async () => {
    fetcher.mockResolvedValueOnce(sse("", "schema_enforcement_failed")).mockResolvedValueOnce(sse(JSON.stringify(NOTES), "end_turn"));
    expect((await organizer()!.organize(talk)).draft.complaint).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["refusal", "max_tokens"])("gives nothing rather than half a report: %s", async (stop) => {
    fetcher.mockImplementation(async () => sse(stop === "refusal" ? "" : JSON.stringify(NOTES).slice(0, 60), stop));
    await expect(organizer()!.organize(talk)).rejects.toThrow();
  });

  it("keeps a rewritten summary only if every name and number is in the reports", async () => {
    const report = { complaint: [{ text: "ضغط", turns: [] }], answers: [], history: [], findings: [], diagnosis: [], plan: [{ text: "Concor 5", turns: [] }], tests: [], follow_up: null };
    const visits = [{ date: "2026-12-01", report, followUp: null }];
    fetcher.mockResolvedValueOnce(sse("كان ضغطه عالي، وماشي على Concor 5.", "end_turn"));
    expect(await organizer()!.summarize(visits)).toBe("كان ضغطه عالي، وماشي على Concor 5.");
    fetcher.mockResolvedValueOnce(sse("ماشي على Concor 10.", "end_turn"));
    expect(await organizer()!.summarize(visits)).toBeNull();
  });
});
