import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SttSession } from "../adapters/stt";
import { mergeTurns, type Turn } from "../visit/talk";
import { Listener, type ListenProblem, type ListenState } from "./listener";

const LINES: [("doctor" | "patient"), string][] = [["doctor", "إيه اللي تاعبك؟"], ["patient", "بقالي يومين بكح"], ["doctor", "في سخونية؟"], ["patient", "لا يا دكتور"], ["doctor", "الصدر نضيف."], ["doctor", "دور برد وهيعدي."]];

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function room(over: { session?: () => Promise<SttSession | { problem: ListenProblem }>; save?: (t: Turn[]) => Promise<boolean> } = {}) {
  const states: [ListenState, ListenProblem?][] = [];
  const db = { turns: [] as Turn[] };
  const save = vi.fn(over.save ?? (async (t: Turn[]) => { db.turns = mergeTurns(db.turns, t); return true; }));
  const it = new Listener({
    visit: "v", clean: false, save,
    session: over.session ?? (async () => ({ provider: "demo", script: LINES.slice(db.turns.length) })),
    on: { heard() {}, state: (s, p) => states.push(p ? [s, p] : [s]) },
  });
  return { it, db, save, states };
}

vi.mock("./microphone", async (real) => ({ ...(await real<typeof import("./microphone")>()), openMicrophone: async () => ({ stop() {} }) }));

describe("listening to a visit", () => {
  it("writes every line down once, in order", async () => {
    const { it, db, states } = room();
    await it.start();
    await vi.advanceTimersByTimeAsync(20_000);
    await it.stop();
    expect(db.turns.map((t) => t.text)).toEqual(LINES.map(([, t]) => t));
    expect(states).toEqual([["starting"], ["listening"], ["off"]]);
  });

  it("loses nothing when paused in the middle of a sentence, and goes on from there", async () => {
    const { it, db } = room();
    await it.start();
    await vi.advanceTimersByTimeAsync(2000);
    await it.pause();
    const paused = db.turns.length;
    expect(paused).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(db.turns).toHaveLength(paused); // nobody is listening
    await it.resume();
    await vi.advanceTimersByTimeAsync(20_000);
    await it.stop();
    expect(db.turns.map((t) => t.text)).toEqual(LINES.map(([, t]) => t));
  });

  it("keeps the lines while the network is away, and writes them when it is back", async () => {
    let online = false;
    const got: Turn[] = [];
    const { it } = room({ save: async (t) => { if (!online) throw new Error("offline"); got.push(...t); return true; } });
    await it.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(got).toEqual([]);
    online = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(got.map((t) => t.text)).toEqual(LINES.map(([, t]) => t));
    await it.stop();
  });

  it("tries again when the service can't be reached, and stops when it is refused", async () => {
    const answers: (SttSession | { problem: ListenProblem })[] = [{ problem: "offline" }, { problem: "offline" }, { problem: "service" }];
    const { it, states } = room({ session: async () => answers.shift()! });
    await it.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(states).toEqual([["starting"], ["reconnecting"], ["off", "service"]]);
  });

  it("says so when the browser won't open the connection at all", async () => {
    vi.stubGlobal("WebSocket", class { constructor() { throw new SyntaxError("subprotocol"); } });
    const { it, states } = room({ session: async () => ({ provider: "soniox", url: "wss://x", key: "not a key", config: {} }) });
    await it.start();
    expect(states).toEqual([["starting"], ["off", "service"]]);
    vi.unstubAllGlobals();
  });

  it("doesn't claim to be writing before the service is on the line", async () => {
    const lines: { onopen?: () => void; readyState: number; close(): void; send(): void }[] = [];
    vi.stubGlobal("WebSocket", class { static CONNECTING = 0; static OPEN = 1; readyState = 0; onopen?: () => void; constructor() { lines.push(this); } close() {} send() {} });
    const { it, states } = room({ session: async () => ({ provider: "soniox", url: "wss://x", key: "k", config: {} }) });
    await it.start();
    expect(states).toEqual([["starting"]]);
    await vi.advanceTimersByTimeAsync(10_000); // a network that lets nothing through
    expect(states).toEqual([["starting"], ["reconnecting"]]);
    lines.at(-1)!.readyState = 1;
    lines.at(-1)!.onopen!();
    expect(states.at(-1)).toEqual(["listening"]);
    void it.stop();
    vi.unstubAllGlobals();
  });

  it("stops by itself once the visit is over", async () => {
    const { it, states } = room({ save: async () => false });
    await it.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(states.at(-1)).toEqual(["off", "not_active"]);
  });
});
