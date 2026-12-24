"use client";

import { useEffect, useRef, useState } from "react";
import { openDays, type Opening } from "@/app/desk/(app)/appointments/days-off/actions";
import { formatPhone } from "@/lib/phone";
import { dateOf, formatTime, longDate, relativeDay, type IsoDate } from "@/lib/time";

export type ClosedLine = { doctor_id: string | null; doctor: string | null; from: IsoDate; to: IsoDate; reason: string | null };

/** What is closed from today on. The answer to opening one stays here after its line is gone. */
export function ClosedDays({ lines, today, timezone }: { lines: ClosedLine[]; today: IsoDate; timezone: string }) {
  const [result, setResult] = useState<Opening>();
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => { if (result) answer.current?.focus(); }, [result]);
  return (
    <section aria-labelledby="closed">
      <h2 id="closed" className="text-[18px] font-bold">الأيام المقفولة</h2>
      <div ref={answer} tabIndex={-1} aria-live="polite" className="outline-none">
        {result?.at === "problem" && <p className="mt-2 font-semibold text-critical">{result.problem}</p>}
        {result?.at === "opened" && (
          <div className="mt-2 rounded-panel bg-white p-4">
            <p className="font-semibold text-positive">اتفتح للحجز تاني.</p>
            {result.told.length > 0 && (
              <>
                <p className="mt-2">كنا اعتذرنا للمرضى دول ولسه حاجزين. كلمهم قولهم إن ميعادهم زي ما هو:</p>
                <ul className="mt-1.5 space-y-1.5">
                  {result.told.map((p) => (
                    <li key={p.id}>
                      <span className="font-semibold">{p.patient}</span>، {p.doctor}، {relativeDay(dateOf(p.starts_at, timezone), today)} {formatTime(p.starts_at, timezone)}،{" "}
                      {p.is_demo ? "مريض تجريبي" : <a href={`tel:${p.phone}`} dir="ltr" className="link">{formatPhone(p.phone)}</a>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="mt-2 rounded-panel bg-white p-5 text-muted">مفيش أيام مقفولة. الدكاترة موجودين في مواعيدهم الأسبوعية.</p>
      ) : (
        <ul className="mt-2 overflow-hidden rounded-panel bg-white">
          {lines.map((l) => <Line key={`${l.doctor_id}${l.from}${l.to}`} l={l} onResult={setResult} />)}
        </ul>
      )}
    </section>
  );
}

function Line({ l, onResult }: { l: ClosedLine; onResult: (r: Opening) => void }) {
  const [asking, setAsking] = useState(false);
  const [from, setFrom] = useState(l.from);
  const [to, setTo] = useState(l.to);
  const [busy, setBusy] = useState(false);
  const who = l.doctor ?? "العيادة كلها";
  const one = l.from === l.to;
  const open = async () => {
    setBusy(true);
    onResult(await openDays(l.doctor_id, from, to).catch((): Opening => ({ at: "problem", problem: "متفتحش. اتأكد من النت وجرب تاني." })));
    setBusy(false);
    setAsking(false);
  };
  return (
    <li className="border-t border-line px-4 py-3 first:border-t-0">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 leading-snug">
          <p className="font-semibold">{who}</p>
          <p className="text-[15px]">{one ? longDate(l.from) : `من ${longDate(l.from)} لحد ${longDate(l.to)}`}</p>
          {l.reason && <p className="text-[15px] text-muted [overflow-wrap:anywhere]">{l.reason}</p>}
        </div>
        {!asking && <button type="button" onClick={() => setAsking(true)} aria-label={`افتح ${who} ${longDate(l.from)}`} className="btn btn-quiet btn-sm -me-2 shrink-0">افتحه تاني</button>}
      </div>
      {asking && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          {one ? <p className="basis-full font-semibold">تفتح {longDate(l.from)} للحجز؟</p> : (
            <>
              <label><span className="text-[15px] font-semibold">افتح من</span><input type="date" dir="ltr" min={l.from} max={l.to} value={from} onChange={(e) => setFrom(e.target.value)} className="field mt-1 min-h-11 px-3 py-1.5" /></label>
              <label><span className="text-[15px] font-semibold">لحد</span><input type="date" dir="ltr" min={from} max={l.to} value={to} onChange={(e) => setTo(e.target.value)} className="field mt-1 min-h-11 px-3 py-1.5" /></label>
            </>
          )}
          <button type="button" disabled={busy || !from || !to} onClick={open} className="btn btn-plain">{busy ? "بنفتح…" : "افتح للحجز"}</button>
          <button type="button" disabled={busy} onClick={() => setAsking(false)} className="btn btn-quiet">سيبه مقفول</button>
        </div>
      )}
    </li>
  );
}
