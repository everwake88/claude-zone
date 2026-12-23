import "server-only";
import { DRUGS } from "./drugs";
import { DEMO_TALKS, type DemoTalk } from "./demo-talk";

/**
 * Live speech-to-text (F12). The device with the microphone streams sound straight to the provider with
 * a short-lived key made here. Sound never passes through our side, and nothing on either side keeps it.
 */
export type SttSession =
  | { provider: "soniox"; url: string; key: string; config: Record<string, unknown> }
  /** No provider connected: a written conversation is played, for sample patients only. */
  | { provider: "demo"; script: DemoTalk["lines"] };

export type SttRequest = {
  specialty: { slug: string; name: string };
  /** Names worth recognising: the clinic's tests, and drugs this doctor has named before. */
  terms: string[];
  /** Turns already written, so the sample conversation goes on from where it stopped. */
  from: number;
};

export interface SttProvider {
  readonly name: string;
  createSession(input: SttRequest): Promise<SttSession>;
}

export const demoStt: SttProvider = {
  name: "demo",
  async createSession({ specialty, from }) {
    return { provider: "demo", script: (DEMO_TALKS[specialty.slug] ?? DEMO_TALKS.default).lines.slice(from) };
  },
};

/**
 * Soniox, real time. Its real-time service keeps neither sound nor text (docs.soniox.com/security-and-privacy).
 * The key made here opens one stream, within a minute.
 */
function soniox(key: string): SttProvider {
  const api = (process.env.SONIOX_API_URL || "https://api.soniox.com").replace(/\/$/, "");
  const stream = process.env.SONIOX_STREAM_URL || "wss://stt-rt.soniox.com/transcribe-websocket";
  return {
    name: "soniox",
    async createSession({ specialty, terms }) {
      const res = await fetch(`${api}/v1/auth/temporary-api-key`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ usage_type: "transcribe_websocket", expires_in_seconds: 60, single_use: true, max_session_duration_seconds: 3 * 3600 }),
        signal: AbortSignal.timeout(10_000),
      });
      const made = (await res.json().catch(() => null)) as { api_key?: string; error_type?: string } | null;
      if (!res.ok || !made?.api_key) throw new Error(`soniox ${res.status} ${made?.error_type ?? ""}`.trim());
      return {
        provider: "soniox", url: stream, key: made.api_key,
        config: {
          model: process.env.SONIOX_MODEL || "stt-rt-v6",
          audio_format: "pcm_s16le", sample_rate: 16000, num_channels: 1,
          language_hints: ["ar", "en"],
          enable_speaker_diarization: true, // endpoint detection stays off: it makes telling voices apart worse
          context: {
            general: [
              { key: "domain", value: "Healthcare" },
              { key: "topic", value: "A doctor and a patient talking in a clinic in Egypt, in Egyptian Arabic with English medical terms" },
              { key: "specialty", value: specialty.name },
            ],
            terms: [...new Set([...terms, ...DRUGS])].slice(0, 400),
          },
        },
      };
    },
  };
}

/** Null: nothing is connected, and only sample patients can be shown it. */
export function sttProvider(): SttProvider | null {
  const key = process.env.SONIOX_API_KEY;
  return key ? soniox(key) : null;
}
