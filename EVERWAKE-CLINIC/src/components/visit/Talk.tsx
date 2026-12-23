"use client";

import { ArrowDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { whoSaid, type Interim, type Turn, type Voices } from "@/lib/visit/talk";

const NAMES = { doctor: "الدكتور", patient: "المريض" } as const;

/**
 * The talk as it is written down: settled words in ink, words still being heard in grey. Follows the
 * last line by itself, until someone scrolls up to read.
 */
export function Talk({ turns, interim, voices, live, marked, onVoice, empty }: {
  turns: Turn[]; interim: Interim[]; voices: Voices; live: boolean;
  /** Lines a report line came from. */
  marked: string[];
  /** The name beside a line was tapped: that voice is the other person's. */
  onVoice?: (turn: Turn, is: "doctor" | "patient") => void;
  empty: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const who = whoSaid(turns, voices);
  const last = turns.at(-1);
  // Grey words of whoever is talking go on in their own line; anyone else's start a new one.
  const [mine, ...others] = interim;
  const goesOn = last && mine && mine.voice === last.voice;
  const loose = goesOn ? others : interim;

  const toEnd = () => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; };
  useEffect(() => { if (live && !away) toEnd(); }, [turns, interim, live, away]);
  useEffect(() => {
    const line = marked[0] && document.getElementById(`t-${marked[0]}`);
    if (line) line.scrollIntoView({ block: "center" });
  }, [marked]);

  if (turns.length === 0 && interim.length === 0) return <div className="px-5 pb-5">{empty}</div>;
  return (
    <div className="relative min-h-0 lg:flex lg:flex-auto lg:flex-col">
      <div ref={box} tabIndex={0} role="log" aria-label="الكلام في الكشف" aria-live={live ? "polite" : "off"}
        onScroll={(e) => { const el = e.currentTarget; setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 80); }}
        className="max-h-[56dvh] overflow-y-auto overscroll-contain pb-3 lg:max-h-none lg:min-h-0 lg:flex-auto">
        <ol>
          {turns.map((t, i) => {
            const speaker = who(t);
            const same = i > 0 && who(turns[i - 1]!) === speaker;
            return (
              <Row key={t.id} id={`t-${t.id}`} speaker={speaker} same={same} marked={marked.includes(t.id)} onName={onVoice && (() => onVoice(t, speaker === "doctor" ? "patient" : "doctor"))}>
                {t.text}{goesOn && t === last && <span className="text-control"> {mine.text}</span>}
              </Row>
            );
          })}
          {loose.map((t, i) => <Row key={`i${i}`} speaker={who(t)} same={false}><span className="text-control">{t.text}</span></Row>)}
        </ol>
      </div>
      {live && away && (
        <button type="button" onClick={() => { setAway(false); toEnd(); }} className="btn btn-sm absolute inset-x-0 bottom-3 mx-auto w-fit bg-navy text-white">
          <ArrowDown aria-hidden size={16} /> آخر الكلام
        </button>
      )}
    </div>
  );
}

function Row({ id, speaker, same, marked, onName, children }: {
  id?: string; speaker: "doctor" | "patient"; same: boolean; marked?: boolean; onName?: () => void; children: React.ReactNode;
}) {
  const look = `text-start text-[15px] leading-[1.85] ${speaker === "doctor" ? "text-muted" : "font-semibold"}`;
  return (
    <li id={id} className={`grid grid-cols-[62px_1fr] gap-x-3 px-5 ${same ? "pt-0.5" : "pt-2.5"} ${marked ? "bg-tint" : ""}`}>
      {onName
        ? <button type="button" onClick={onName} title={`مش ${NAMES[speaker]}؟ دوس عشان تبدّل`} className={`${look} self-start hover:underline ${same ? "opacity-0 focus-visible:opacity-100" : ""}`}>{NAMES[speaker]}</button>
        : <span className={`${look} ${same ? "sr-only" : ""}`}>{NAMES[speaker]}</span>}
      <p className={`col-start-2 leading-relaxed [overflow-wrap:anywhere] ${speaker === "doctor" ? "text-muted" : ""}`}>{children}</p>
    </li>
  );
}
