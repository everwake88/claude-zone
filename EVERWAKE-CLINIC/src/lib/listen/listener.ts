import type { SttSession } from "../adapters/stt";
import { Assembler, mergeTurns, type Interim, type Token, type Turn } from "../visit/talk";
import { MicError, openMicrophone, SILENCE, type MicProblem, type Microphone } from "./microphone";
import { transcribe, type Transcriber } from "./transcribe";

export type ListenState =
  | "starting" | "listening"
  /** Listening, and nothing has come from the microphone for a while. */
  | "quiet"
  /** Someone pressed pause. */
  | "paused"
  /** A phone call, or another app, has the microphone. */
  | "interrupted"
  | "reconnecting" | "off";
export type ListenProblem = MicProblem | "not_connected" | "not_active" | "offline" | "service";
export type Heard = { turns: Turn[]; interim: Interim[] };

type Setup = {
  visit: string;
  clean: boolean;
  /** A new short-lived session, or why there can't be one. */
  session(): Promise<SttSession | { problem: ListenProblem }>;
  /** Writes settled turns into the visit. False: the visit takes no more. Throws when offline. */
  save(turns: Turn[]): Promise<boolean>;
  on: { heard(h: Heard): void; state(s: ListenState, problem?: ListenProblem): void };
};

/** Sound kept in memory until its words are final, so a dropped connection loses none of them. */
const KEEP = 20_000;
const PIECE = 120;
const TRIES = [0, 1000, 2000, 4000, 8000, 8000, 15_000];

const newSession = () => crypto.randomUUID().replace(/-/g, "").slice(0, 6);

/**
 * One device listening to one visit: microphone → speech service → lines of talk → the visit's own row.
 * Everything that can go wrong in a room (a call, a dead spot, a closed laptop) ends in a state the
 * desk can show, and in going on by itself when it can.
 */
export class Listener {
  state: ListenState = "off";
  private mic: Microphone | null = null;
  private line: Transcriber | null = null;
  private lines = new Assembler(newSession());
  private kept: ArrayBuffer[] = [];
  /** Pieces gone from the front of `kept` since the present connection began. */
  private gone = 0;
  private settling: Promise<void> = Promise.resolve();
  private unsaved: Turn[] = [];
  private saving: Promise<void> = Promise.resolve();
  private saver: ReturnType<typeof setInterval> | undefined;
  private again: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private silent = 0;
  private demo = false;
  /** Something else on the device has the microphone. */
  private taken = false;
  private over = false;

  constructor(private readonly setup: Setup) {}

  async start(): Promise<void> {
    this.set("starting");
    this.saver = setInterval(() => void this.flush(), 2000);
    await this.connect();
  }

  async pause(): Promise<void> {
    if (!["listening", "quiet", "interrupted", "reconnecting"].includes(this.state)) return;
    clearTimeout(this.again);
    this.set("paused");
    this.closeMic();
    await this.settle();
    await this.flush();
  }

  async resume(): Promise<void> {
    if (this.state !== "paused" && this.state !== "interrupted") return;
    this.set("starting");
    await this.settling;
    await this.flush();
    this.closeMic();
    this.line?.drop();
    this.line = null;
    await this.connect();
  }

  /** Lets the last words settle, writes them, and lets go of the microphone. */
  async stop(): Promise<void> {
    if (this.over) return;
    this.over = true;
    clearTimeout(this.again);
    clearInterval(this.saver);
    this.closeMic();
    await this.settle();
    await this.flush();
    this.set("off");
  }

  private set(state: ListenState, problem?: ListenProblem) {
    if (this.state === state && !problem) return;
    this.state = state;
    this.setup.on.state(state, problem);
  }

  private fail(problem: ListenProblem) {
    this.over = true;
    clearInterval(this.saver);
    this.closeMic();
    this.line?.drop();
    this.line = null;
    void this.flush();
    this.set("off", problem);
  }

  private closeMic() {
    this.mic?.stop();
    this.mic = null;
  }

  private settle(): Promise<void> {
    const line = this.line;
    this.line = null;
    this.settling = (async () => {
      await line?.finish();
      this.lines.cut();
      this.kept = [];
      this.setup.on.heard({ turns: [], interim: [] });
    })();
    return this.settling;
  }

  private async connect(): Promise<void> {
    let session: SttSession | { problem: ListenProblem };
    try {
      session = await this.setup.session();
    } catch {
      return this.retry();
    }
    if (this.over || this.state === "paused") return;
    if ("problem" in session) return session.problem === "offline" ? this.retry() : this.fail(session.problem);
    this.demo = session.provider === "demo";
    try {
      // Sample patients' talk is written already: asking for the microphone would be asking for nothing.
      if (!this.demo) await this.openMic();
    } catch (e) {
      return this.fail(e instanceof MicError ? e.reason : "unsupported");
    }
    if (this.over || (this.state as ListenState) === "paused") return this.closeMic();

    // A new connection counts the voices from one again: its "1" may be the other person.
    this.lines = new Assembler(newSession());
    let line: Transcriber;
    const on: Parameters<typeof transcribe>[1] = {
      open: () => {
        if (this.line !== line) return;
        this.silent = 0;
        this.set(this.taken ? "interrupted" : "listening");
      },
      tokens: (t) => { if (this.line === line || this.line === null) this.hear(t); },
      settled: (ms) => {
        const n = Math.floor(ms / PIECE) - this.gone;
        if (this.line === line && n > 0) this.gone += this.kept.splice(0, n).length;
      },
      lost: (reason, again) => {
        if (this.line !== line) return;
        this.line = null;
        this.lines.cut();
        this.setup.on.heard({ turns: [], interim: [] });
        if (again) this.retry(); else this.fail("service");
      },
    };
    try { line = transcribe(session, on); } catch { return this.fail("service"); } // an address or key the browser won't take
    this.line = line;
    this.gone = 0;
    for (const pcm of this.kept) line.send(pcm.slice(0));
  }

  private retry() {
    if (this.over || this.state === "paused") return;
    this.set("reconnecting");
    const wait = TRIES[Math.min(this.tries++, TRIES.length - 1)]!;
    clearTimeout(this.again);
    this.again = setTimeout(() => void this.connect(), wait);
  }

  private async openMic() {
    if (this.mic) return;
    this.taken = false;
    this.mic = await openMicrophone({
      sound: (pcm, level) => this.sound(pcm, level),
      lost: () => { this.closeMic(); this.interrupted(true); },
      muted: (yes) => this.interrupted(yes),
    }, this.setup.clean);
  }

  private interrupted(yes: boolean) {
    this.taken = yes;
    if (this.over || this.state === "paused" || this.state === "starting") return;
    if (yes) return this.set("interrupted");
    if (this.state !== "interrupted") return;
    // The connection may have died of silence in the meantime; then a new one is on its way already.
    this.set(this.line ? "listening" : "reconnecting");
  }

  private sound(pcm: ArrayBuffer, level: number) {
    if (this.over) return;
    this.kept.push(pcm);
    // The oldest goes first when nothing settles for long: silence, or no connection.
    if (this.kept.length > KEEP / PIECE) { this.kept.shift(); this.gone++; }
    this.line?.send(pcm.slice(0));
    this.silent = level < SILENCE ? this.silent + PIECE : 0;
    if (this.state === "listening" && this.silent > 10_000) this.set("quiet");
    else if (this.state === "quiet" && this.silent === 0) this.set("listening");
  }
  private hear(tokens: Token[]) {
    this.tries = 0;
    const heard = this.lines.push(tokens);
    this.unsaved = mergeTurns(this.unsaved, heard.turns);
    this.setup.on.heard(heard);
  }

  private flush(): Promise<void> {
    this.saving = this.saving.then(async () => {
      if (this.unsaved.length === 0) return;
      const sending = this.unsaved;
      try {
        if (!(await this.setup.save(sending))) return this.over ? undefined : this.fail("not_active");
        this.unsaved = this.unsaved.filter((t) => sending.find((s) => s.id === t.id)?.text !== t.text);
      } catch { /* offline: they stay here and go with the next ones */ }
    });
    return this.saving;
  }
}
