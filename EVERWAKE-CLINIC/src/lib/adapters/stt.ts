/**
 * Live speech-to-text (phase 5). The browser streams audio straight to the provider with a
 * short-lived token from here; audio never passes through, or stays on, our side.
 */
export type Turn = {
  id: string;
  speaker: "doctor" | "patient";
  text: string;
  final: boolean; // false: interim words, shown grey and replaced by the next event
};

export type SttSession = {
  provider: string;
  url: string | null;
  token: string | null;
  expiresAt: string;
};

export interface SttProvider {
  readonly name: string;
  createSession(input: { visitId: string; vocabulary: string[] }): Promise<SttSession>;
}

export const mockStt: SttProvider = {
  name: "mock",
  async createSession() {
    return { provider: "mock", url: null, token: null, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() };
  },
};

const SCRIPT: [Turn["speaker"], string][] = [
  ["doctor", "أهلًا وسهلًا، إيه اللي تاعبك؟"],
  ["patient", "بقالي أسبوعين بنهج لما بطلع السلم."],
  ["doctor", "في وجع في الصدر مع النهجان؟"],
  ["patient", "لا، بس بحس بخفقان بالليل."],
  ["doctor", "بتاخد علاج الضغط بانتظام؟"],
  ["patient", "بنساه ساعات، يعني يومين في الأسبوع."],
];

/** Plays a short consultation the way a provider would: words arrive, then the turn settles. */
export async function* mockTranscript(wordDelayMs = 180): AsyncGenerator<Turn> {
  for (const [i, [speaker, line]] of SCRIPT.entries()) {
    const words = line.split(" ");
    for (let n = 1; n <= words.length; n++) {
      if (wordDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, wordDelayMs));
      yield { id: `t${i + 1}`, speaker, text: words.slice(0, n).join(" "), final: n === words.length };
    }
  }
}

export function sttProvider(): SttProvider {
  const name = process.env.STT_PROVIDER;
  if (!name || name === "mock") return mockStt;
  throw new Error(`STT_PROVIDER "${name}" is not connected yet (phase 5)`);
}
