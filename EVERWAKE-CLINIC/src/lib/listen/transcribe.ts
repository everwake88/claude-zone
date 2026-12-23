import type { SttSession } from "../adapters/stt";
import type { Token } from "../visit/talk";

export type Transcriber = {
  send(pcm: ArrayBuffer): void;
  /** No more sound: settles what was heard, then closes. */
  finish(): Promise<void>;
  /** Drops the connection as it is. */
  drop(): void;
};
type Events = {
  /** The service is on the line. */
  open(): void;
  tokens(tokens: Token[]): void;
  /** Sound up to here (ms from this connection's start) has become final words. */
  settled(ms: number): void;
  /** Gone by itself. `again`: worth opening another right away. */
  lost(reason: string, again: boolean): void;
};

const PING = 3000;
/** Errors a new connection cannot fix (docs.soniox.com/stt/rt/error-handling). */
const HOPELESS = new Set(["unauthenticated", "permission_denied", "invalid_request", "model_not_available",
  "organization_balance_exhausted", "organization_monthly_budget_exhausted", "project_monthly_budget_exhausted"]);

type Piece = { text: string; is_final: boolean; speaker?: string; start_ms?: number; end_ms?: number };
type Reply = { tokens?: Piece[]; final_audio_proc_ms?: number; finished?: boolean; error_type?: string; error_code?: number; type?: string };

export function readSoniox(raw: string): Reply | null {
  try { return JSON.parse(raw) as Reply; } catch { return null; }
}
export const toTokens = (pieces: Piece[]): Token[] =>
  pieces.map((p) => ({ text: p.text, final: p.is_final, voice: p.speaker ?? "0", from: p.start_ms, to: p.end_ms }));

function soniox(session: Extract<SttSession, { provider: "soniox" }>, on: Events): Transcriber {
  const ws = new WebSocket(session.url, ["soniox-api-key", session.key]);
  ws.binaryType = "arraybuffer";
  const early: ArrayBuffer[] = [];
  let over = false;
  let done: (() => void) | null = null;
  let answered = Date.now();
  const end = (reason: string, again: boolean) => {
    if (over) return;
    over = true;
    clearInterval(beat);
    if (ws.readyState <= WebSocket.OPEN) ws.close();
    if (done) done(); else on.lost(reason, again);
  };
  const beat = setInterval(() => {
    if (Date.now() - answered > 2.5 * PING) return end("no_answer", true);
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
  }, PING);

  ws.onopen = () => {
    answered = Date.now();
    ws.send(JSON.stringify(session.config));
    for (const pcm of early.splice(0)) ws.send(pcm);
    if (done) ws.send("");
    on.open();
  };
  ws.onmessage = ({ data }) => {
    if (over) return;
    answered = Date.now();
    const r = typeof data === "string" ? readSoniox(data) : null;
    if (!r) return;
    if (r.error_type || r.error_code) return end(r.error_type ?? String(r.error_code), !HOPELESS.has(r.error_type ?? ""));
    if (r.tokens) on.tokens(toTokens(r.tokens));
    if (r.final_audio_proc_ms) on.settled(r.final_audio_proc_ms);
    if (r.finished) end("finished", true);
  };
  ws.onclose = () => end("closed", true);

  return {
    send(pcm) {
      if (over || done) return;
      if (ws.readyState === WebSocket.OPEN) ws.send(pcm);
      else if (ws.readyState === WebSocket.CONNECTING) early.push(pcm);
    },
    finish() {
      if (over) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const late = setTimeout(() => { on.tokens([]); end("late", false); }, 4000);
        done = () => { clearTimeout(late); resolve(); };
        if (ws.readyState === WebSocket.OPEN) ws.send(""); // an empty text frame ends the sound
      });
    },
    drop() { over = true; clearInterval(beat); ws.close(); },
  };
}

const WORD = 170;
/** Plays a written conversation the way a service would: words arrive grey, then the line settles. */
function demo(session: Extract<SttSession, { provider: "demo" }>, on: Events): Transcriber {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let line = 0;
  let word = 0;
  const say = (final: boolean) => {
    const [who, text] = session.script[line]!;
    const words = text.split(" ");
    const voice = who === "doctor" ? "1" : "2";
    const from = line * 10_000;
    on.tokens(final ? [{ text: ` ${text}`, final, voice, from, to: from + 5000 }] : [{ text: words.slice(0, word).join(" "), final, voice }]);
    return words.length;
  };
  const tick = () => {
    if (line >= session.script.length) return;
    word++;
    const all = word > session.script[line]![1].split(" ").length;
    say(all);
    if (all) { line++; word = 0; }
    timer = setTimeout(tick, all ? 650 : WORD);
  };
  timer = setTimeout(tick, 500);
  queueMicrotask(on.open);
  return {
    send() {},
    async finish() {
      clearTimeout(timer);
      if (word > 0 && line < session.script.length) say(true); // whole lines only
    },
    drop() { clearTimeout(timer); },
  };
}

export const transcribe = (session: SttSession, on: Events): Transcriber =>
  session.provider === "demo" ? demo(session, on) : soniox(session, on);
