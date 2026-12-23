/** One thing one person said. `voice` is the listener's session and the provider's number for the speaker. */
export type Turn = {
  id: string;
  voice: string;
  text: string;
  /** Set once someone has said whose turn this is: the doctor, or the organizer reading the whole talk. */
  speaker?: Speaker;
};
export type Speaker = "doctor" | "patient";
/** Whose voice is whose, where the doctor has corrected the guess. */
export type Voices = Record<string, Speaker>;
/** Words the provider is still deciding on: shown grey, replaced by the next event, never stored. */
export type Interim = { voice: string; text: string };

export type Token = { text: string; final: boolean; voice: string; from?: number; to?: number };

/** A silence this long inside one person's words starts a new line. */
const PAUSE = 2000;
const LONG = 280;
const TOO_LONG = 600;

/**
 * Turns a provider's stream of word pieces into lines of talk. Final pieces come once and never
 * change; the rest is sent again, better, with every event.
 */
export class Assembler {
  private open: Turn | null = null;
  private count = 0;
  private heardTo = 0;

  constructor(private readonly session: string) {}

  /** The lines that are new or grew, and the words not settled yet. */
  push(tokens: Token[]): { turns: Turn[]; interim: Interim[] } {
    const turns = new Map<string, Turn>();
    const interim: Interim[] = [];
    for (const t of tokens) {
      if (/^<\w+>$/.test(t.text.trim())) continue; // <end>, <fin>: the provider's own marks
      const voice = `${this.session}:${t.voice || "0"}`;
      if (!t.final) {
        const last = interim.at(-1);
        if (last?.voice === voice) last.text += t.text;
        else interim.push({ voice, text: t.text });
        continue;
      }
      if (!this.open || this.ends(this.open, voice, t)) {
        if (!t.text.trim()) continue;
        this.open = { id: `${this.session}-${++this.count}`, voice, text: "" };
      }
      this.open = { ...this.open, text: (this.open.text + t.text).replace(/^\s+/, "").replace(/\s+/g, " ") };
      this.heardTo = t.to ?? this.heardTo;
      turns.set(this.open.id, { ...this.open, text: this.open.text.trim() });
    }
    return { turns: [...turns.values()], interim: interim.map((i) => ({ ...i, text: i.text.trim() })).filter((i) => i.text) };
  }

  /** What comes next starts a line of its own: the listener stopped, or the connection did. */
  cut() {
    this.open = null;
    this.heardTo = 0;
  }

  private ends(open: Turn, voice: string, t: Token): boolean {
    if (open.voice !== voice) return true;
    const newWord = /^\s/.test(t.text) || /\s$/.test(open.text);
    if (!newWord) return false;
    return (t.from !== undefined && this.heardTo > 0 && t.from - this.heardTo > PAUSE)
      || (open.text.length > LONG && /[.؟?!]\s*$/.test(open.text)) || open.text.length > TOO_LONG;
  }
}

/** Puts new lines in, by id: one that grew replaces itself where it was. */
export function mergeTurns(have: Turn[], more: Turn[]): Turn[] {
  if (more.length === 0) return have;
  const fresh = new Map(more.map((t) => [t.id, t]));
  const kept = have.map((t) => {
    const better = fresh.get(t.id);
    fresh.delete(t.id);
    // The desk and the database hear the same line at different moments: the longer one is later.
    return better && better.text.length >= t.text.length ? { ...better, speaker: better.speaker ?? t.speaker } : t;
  });
  return [...kept, ...fresh.values()];
}

// ---------------------------------------------------------------- who is who

const plain = (s: string) => s.replace(/[\u064b-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
const words = (list: string) => new Set(plain(list).split(" "));
/** What a doctor's side of the talk is made of: questions, "you", and what will be done. */
const ASKS = words(
  "إيه ايه امتى إمتى فين ليه إزاي ازاي كام هل بقالك عندك بتاخد بتاخدي بتحس بتحسي حاسس حاسة بيوجعك بتنام بتنامي معاك معاكي تاعبك تعبانة اتنفس اتنفسي افتح افتحي خد خدي نام نامي وريني هكتبلك هنعمل هنزود هنقلل عايزك تعالى تعالي هشوفك نتابع اعمل اعملي حضرتك سلامتك ضغطك",
);
/** And the patient's: "I", "me", "mine". */
const TELLS = words(
  "بقالي عندي بحس باخد بنهج بيوجعني وجعني كنت أنا بنام بنساه نسيت خدت أخدت بكح بطلع بقوم تعبت تعباني جالي جاتلي معايا دكتور يادكتور ابني بنتي",
);

function doctorness(text: string): number {
  let score = /[؟?]/.test(text) ? 2 : 0;
  for (const w of plain(text).split(/[^\p{L}]+/u)) score += ASKS.has(w) ? 1 : TELLS.has(w) ? -1 : 0;
  return score;
}

/**
 * Who said a line. The doctor's own correction wins; otherwise, of the voices in one listening
 * session, the one that asks is the doctor and everyone else is on the patient's side of the desk.
 */
export function whoSaid(turns: Turn[], voices: Voices = {}): (t: { voice: string; speaker?: Speaker }) => Speaker {
  const sessions = new Map<string, Map<string, number>>();
  for (const t of turns) {
    const [session = ""] = t.voice.split(":");
    const scores = sessions.get(session) ?? new Map<string, number>();
    scores.set(t.voice, (scores.get(t.voice) ?? 0) + doctorness(t.text));
    sessions.set(session, scores);
  }
  const doctors = new Set<string>();
  for (const scores of sessions.values()) {
    const said = [...scores.keys()].filter((v) => voices[v] === "doctor");
    if (said.length) { for (const v of said) doctors.add(v); continue; }
    // First to speak wins a tie: it is the doctor who says hello.
    const open = [...scores].filter(([v]) => voices[v] !== "patient");
    const best = open.reduce<[string, number] | null>((a, b) => (a && a[1] >= b[1] ? a : b), null);
    if (best && (scores.size > 1 || best[1] >= 0)) doctors.add(best[0]);
  }
  return (t) => t.speaker ?? voices[t.voice] ?? (doctors.has(t.voice) ? "doctor" : "patient");
}
