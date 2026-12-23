import { afterEach, describe, expect, it, vi } from "vitest";
import { readSoniox, toTokens } from "../listen/transcribe";
import { DEMO_TALKS } from "./demo-talk";
import { demoStt, sttProvider } from "./stt";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
const ask = { specialty: { slug: "cardiology", name: "قلب" }, terms: ["CBC", "Concor"], from: 0 };

describe("speech to text", () => {
  it("is not connected until there is a key", () => {
    vi.stubEnv("SONIOX_API_KEY", "");
    expect(sttProvider()).toBeNull();
  });

  it("gives the microphone a key for one stream, never our own", async () => {
    vi.stubEnv("SONIOX_API_KEY", "our-own-key");
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ api_key: "snx_temp_1", expires_at: "x" }, { status: 201 }));
    vi.stubGlobal("fetch", fetcher);
    const session = await sttProvider()!.createSession(ask);
    expect(session).toMatchObject({ provider: "soniox", key: "snx_temp_1", config: { audio_format: "pcm_s16le", sample_rate: 16000, language_hints: ["ar", "en"], enable_speaker_diarization: true } });
    expect(JSON.stringify(session)).not.toContain("our-own-key");
    const [, init] = fetcher.mock.calls[0]!;
    expect(JSON.parse(String(init!.body))).toMatchObject({ usage_type: "transcribe_websocket", single_use: true, expires_in_seconds: 60 });
    const { terms } = (session as unknown as { config: { context: { terms: string[] } } }).config.context;
    expect(terms.slice(0, 2)).toEqual(["CBC", "Concor"]);
    expect(new Set(terms).size).toBe(terms.length);
  });

  it("says so when the service refuses the key", async () => {
    vi.stubEnv("SONIOX_API_KEY", "bad");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error_type: "unauthenticated" }, { status: 401 })));
    await expect(sttProvider()!.createSession(ask)).rejects.toThrow("soniox 401 unauthenticated");
  });

  it("goes on with the sample conversation from where it stopped", async () => {
    expect(await demoStt.createSession({ ...ask, from: 3 })).toEqual({ provider: "demo", script: DEMO_TALKS.default.lines.slice(3) });
  });

  it("reads the service's answers, and survives anything else", () => {
    const r = readSoniox('{"tokens":[{"text":" كح","is_final":true,"speaker":"2","start_ms":10,"end_ms":90,"confidence":0.9}],"final_audio_proc_ms":90}')!;
    expect(toTokens(r.tokens!)).toEqual([{ text: " كح", final: true, voice: "2", from: 10, to: 90 }]);
    expect(readSoniox("not json")).toBeNull();
  });
});
