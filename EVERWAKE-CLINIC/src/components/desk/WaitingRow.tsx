"use client";

import { useState, useTransition } from "react";
import { removeFromWaitlist } from "@/app/desk/(app)/waitlist/actions";
import { formatPhone } from "@/lib/phone";

export type Waiting = {
  id: string; patient: string; phone: string | null; doctor: string; wants: string; since: string;
  held: string | null; offers: string[];
};

export function WaitingRow({ w }: { w: Waiting }) {
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <li className="border-t border-line px-4 py-3.5 first:border-t-0">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 leading-snug">
          <p className="font-semibold [overflow-wrap:anywhere]">{w.patient}</p>
          <p className="mt-0.5">{w.doctor}، {w.wants}</p>
          <p className="mt-0.5 text-[15px] text-muted">
            {w.phone ? <a href={`tel:${w.phone}`} dir="ltr" className="link">{formatPhone(w.phone)}</a> : "مريض تجريبي"}، مستني من {w.since}
          </p>
          {w.held && <p className="mt-0.5 text-[15px] text-muted">محجوزله {w.held}، وهيتنقل لو أخد ميعاد من هنا.</p>}
          {w.offers.length > 0 && <p className="mt-1 text-[15px] font-semibold text-caution">اتعرض عليه {w.offers.join("، و")}، ولسه مردش.</p>}
        </div>
        {!asking && <button type="button" onClick={() => setAsking(true)} aria-label={`شيل ${w.patient} من القايمة`} className="btn btn-quiet btn-sm -me-2 shrink-0">شيله</button>}
      </div>
      {asking && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="basis-full font-semibold">تشيل {w.patient} من القايمة؟ مش هيوصله أي عرض تاني.</p>
          <button type="button" disabled={pending} className="btn btn-critical btn-sm"
            onClick={() => start(async () => setProblem((await removeFromWaitlist(w.id))?.problem))}>{pending ? "بنشيله…" : "أيوه، شيله"}</button>
          <button type="button" disabled={pending} onClick={() => setAsking(false)} className="btn btn-plain btn-sm">لا، سيبه</button>
        </div>
      )}
      {problem && <p role="alert" className="mt-2 text-[15px] font-semibold text-critical">{problem}</p>}
    </li>
  );
}
