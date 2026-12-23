"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SttSession } from "../adapters/stt";
import { browserClient } from "../supabase/browser";
import type { Interim, Turn } from "../visit/talk";
import { Listener, type Heard, type ListenProblem, type ListenState } from "./listener";

export type Listening = { visit: string | null; state: ListenState; problem?: ListenProblem };

async function session(visit: string): Promise<SttSession | { problem: ListenProblem }> {
  const res = await fetch("/api/stt/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visit }) });
  return (await res.json()) as SttSession | { problem: ListenProblem };
}
async function save(visit: string, turns: Turn[]): Promise<boolean> {
  const { data, error } = await browserClient().rpc("put_turns", { p_visit: visit, p_turns: turns });
  if (error) throw new Error(error.message);
  return data === true;
}

/** This device as the microphone. `onHeard` gets settled lines at once, and grey words about four times a second. */
export function useListener(onHeard: (visit: string, h: Heard) => void) {
  const [now, setNow] = useState<Listening>({ visit: null, state: "off" });
  const listener = useRef<{ visit: string; it: Listener } | null>(null);
  const heard = useRef(onHeard);
  useEffect(() => { heard.current = onHeard; });

  const stop = useCallback(async () => { await listener.current?.it.stop(); }, []);
  const start = useCallback(async (visit: string, clean = false) => {
    if (listener.current && listener.current.it.state !== "off") {
      if (listener.current.visit === visit) return listener.current.it.resume();
      await listener.current.it.stop();
    }
    let waiting: { turns: Turn[]; interim: Interim[] } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pass = () => { timer = undefined; if (waiting) heard.current(visit, waiting); waiting = null; };
    const it: Listener = new Listener({
      visit, clean, session: () => session(visit), save: (turns) => save(visit, turns),
      on: {
        heard: ({ turns, interim }) => {
          const last = new Map([...(waiting?.turns ?? []), ...turns].map((t) => [t.id, t]));
          waiting = { turns: [...last.values()], interim };
          timer ??= setTimeout(pass, 250);
        },
        state: (state, problem) => {
          if (listener.current?.it !== it) return;
          if (state === "off") { clearTimeout(timer); pass(); }
          setNow({ visit, state, problem });
        },
      },
    });
    listener.current = { visit, it };
    await it.start();
  }, []);
  const pause = useCallback(async () => { await listener.current?.it.pause(); }, []);
  const resume = useCallback(async () => { await listener.current?.it.resume(); }, []);

  // Leaving the page lets go of the microphone and writes what was heard.
  useEffect(() => () => { void listener.current?.it.stop(); }, []);
  return { ...now, start, pause, resume, stop };
}
