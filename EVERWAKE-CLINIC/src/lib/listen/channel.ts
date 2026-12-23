"use client";

import { useEffect, useRef, useState } from "react";
import { browserClient } from "../supabase/browser";
import type { Heard, ListenProblem, ListenState } from "./listener";

/** What a doctor's own screens say to each other. It passes through and is kept nowhere. */
export type Word =
  /** From whichever device holds the microphone, every few seconds and on every change. "ready": waiting for a start. "asleep": needs a tap first. */
  | { kind: "mic"; device: string; name: "phone" | "desk"; visit: string | null; state: ListenState | "ready" | "asleep"; problem?: ListenProblem }
  | ({ kind: "heard"; visit: string } & Heard)
  | { kind: "do"; what: "start" | "pause" | "resume" | "stop"; visit: string }
  | { kind: "who" };

export type Say = (word: Word) => void;

/** The doctor's private channel. `on` may change with every render. */
export function useDoctorChannel(doctorId: string, on: (word: Word) => void): { say: Say; joined: boolean } {
  const latest = useRef(on);
  useEffect(() => { latest.current = on; });
  const say = useRef<Say>(() => {});
  const [joined, setJoined] = useState(false);
  const [me] = useState(() => crypto.randomUUID());

  useEffect(() => {
    const db = browserClient();
    let stopped = false;
    const channel = db.channel(`doctor:${doctorId}`, { config: { private: true, broadcast: { self: false } } });
    channel.on("broadcast", { event: "word" }, ({ payload }) => {
      // Said before the channel has joined, a word goes over plain HTTP, where `self: false` means nothing: it
      // comes back here, and "a device is starting" would switch off this very microphone.
      const { from, ...word } = payload as Word & { from?: string };
      if (from !== me) latest.current(word as Word);
    });
    // The token goes first, or the database turns the channel away as a stranger's.
    void db.auth.getSession().then(async ({ data }) => {
      if (!data.session || stopped) return;
      await db.realtime.setAuth(data.session.access_token);
      if (!stopped) channel.subscribe((status) => { if (!stopped) setJoined(status === "SUBSCRIBED"); });
    });
    say.current = (word) => { if (!stopped) void channel.send({ type: "broadcast", event: "word", payload: { ...word, from: me } }); };
    return () => {
      stopped = true;
      void db.removeChannel(channel);
    };
  }, [doctorId, me]);

  return { say: (word) => say.current(word), joined };
}
