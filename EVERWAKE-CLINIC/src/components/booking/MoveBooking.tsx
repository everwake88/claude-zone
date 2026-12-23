"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { moveBooking, type MoveState } from "@/app/c/[clinic]/actions";
import { OtherTimes, type Option } from "./OtherTimes";

/** The last step of changing a time: nothing to fill in, only the old time and the new one. */
export function MoveBooking({ clinic, token, doctor, at: firstAt, firstLabel, day, from, source, taken, others, otherDays, forDesk, keep }: {
  clinic: string; token: string; doctor: string; at: string; firstLabel: string; day: string; from: string; source: string | null;
  taken: boolean; others: Option[]; otherDays: string; forDesk: boolean; keep: string;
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
          title={lost ? "الميعاد ده اتحجز قبلك بلحظات" : "تمام، ده الميعاد الجديد"}
          note={lost ? "الميعاد القديم لسه زي ما هو. اختار ميعاد تاني من نفس اليوم." : "دوس «انقل الميعاد» عشان نثبته."} />
      )}
      <dl className="rounded-panel bg-white p-5">
        <dt className="text-[15px] text-muted">{forDesk ? "الميعاد دلوقتي" : "ميعادك دلوقتي"}</dt>
        <dd className={`text-[18px] ${lost ? "font-semibold" : "crossed"}`}>{from}</dd>
        {!lost && (
          <>
            <dt className="mt-4 text-[15px] text-muted">الميعاد الجديد</dt>
            <dd className="text-[24px] leading-snug font-bold">{day}، {label}</dd>
          </>
        )}
      </dl>
      {state?.problem && <p role="alert" className="rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{state.problem}</p>}
      <div>
        <button type="button" disabled={pending || lost} className="btn btn-gold min-h-14 w-full text-[18px]"
          onClick={() => start(async () => setState(await moveBooking(clinic, token, doctor, at, source)))}>
          {pending ? "بننقل الميعاد…" : lost ? "اختار ميعاد الأول" : "انقل الميعاد"}
        </button>
        <Link href={keep} className="btn btn-quiet mt-2 w-full">{forDesk ? "لا، سيب الميعاد القديم" : "لا، سيب ميعادي القديم"}</Link>
      </div>
    </div>
  );
}
