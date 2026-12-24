"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { MoveState } from "@/app/c/[clinic]/actions";
import { OtherTimes, type Option } from "./OtherTimes";

/**
 * The last step for someone the clinic already knows: nothing to fill in, only the time. Moving a
 * booking, the old time is crossed out above the new one.
 */
export function ConfirmTime({ run, at: firstAt, firstLabel, day, from, taken, others, otherDays, keep, words }: {
  run: (at: string) => Promise<MoveState>;
  at: string; firstLabel: string; day: string; from?: { label: string; text: string };
  taken: boolean; others: Option[]; otherDays: string; keep?: { href: string; label: string };
  words: { time: string; lost: string; picked: string; next: string; go: string; going: string };
}) {
  const [at, setAt] = useState(firstAt);
  const [state, setState] = useState<MoveState>(null);
  const [pending, start] = useTransition();
  const choices = state?.others ?? (taken ? others : null);
  const same = (o: Option) => Date.parse(o.at) === Date.parse(at);
  const lost = choices !== null && !choices.some(same);
  const label = choices?.find(same)?.label ?? firstLabel;

  return (
    <div className="space-y-6">
      {choices && (
        <OtherTimes choices={choices} lost={lost} at={at} onPick={setAt} otherDays={otherDays}
          title={lost ? "الميعاد ده اتحجز قبلك بلحظات" : words.picked} note={lost ? words.lost : words.next} />
      )}
      {(from || !lost) && (
        <dl className="rounded-panel bg-white p-5">
          {from && (
            <>
              <dt className="text-[15px] text-muted">{from.label}</dt>
              <dd className={`text-[18px] ${lost ? "font-semibold" : "crossed"}`}>{from.text}</dd>
            </>
          )}
          {!lost && (
            <>
              <dt className={`text-[15px] text-muted ${from ? "mt-4" : ""}`}>{words.time}</dt>
              <dd className="text-[24px] leading-snug font-bold">{day}، {label}</dd>
            </>
          )}
        </dl>
      )}
      {state?.problem && <p role="alert" className="rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{state.problem}</p>}
      <div>
        <button type="button" disabled={pending || lost} className="btn btn-gold min-h-14 w-full text-[18px]"
          onClick={() => start(async () => setState(await run(at)))}>
          {pending ? words.going : lost ? "اختار ميعاد الأول" : words.go}
        </button>
        {keep && <Link href={keep.href} className="btn btn-quiet mt-2 w-full">{keep.label}</Link>}
      </div>
    </div>
  );
}
