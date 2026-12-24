"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { closeDays, type Closing } from "@/app/desk/(app)/appointments/days-off/actions";
import { count } from "@/lib/arabic";
import { dateOf, formatTime, relativeDay } from "@/lib/time";

const PATIENTS = ["مريض", "مريضين", "مرضى"] as const;

/** Closes at once when nobody is booked; otherwise it says who is, and asks. */
export function CloseDays({ doctors, today, timezone, sendsItself }: {
  doctors: { id: string; name: string }[]; today: string; timezone: string; sendsItself: boolean;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [result, setResult] = useState<Closing>();
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => { if (result) answer.current?.focus(); }, [result]);

  const send = async (sure: boolean) => {
    setBusy(true);
    let next: Closing;
    try {
      next = await closeDays(sure, new FormData(form.current!));
    } catch {
      next = { at: "problem", problem: "متحفظش. اتأكد من النت وجرب تاني." };
    }
    setResult(next);
    setBusy(false);
    if (next.at === "closed") { form.current?.reset(); setFrom(""); setTo(""); }
  };
  // Changed after the question was asked: the names under it are no longer the right ones.
  const changed = () => { if (result) setResult(undefined); };
  const asking = result?.at === "ask" ? result.people : null;

  return (
    <form ref={form} onChange={changed} onSubmit={(e: FormEvent) => { e.preventDefault(); void send(false); }} className="space-y-4 rounded-panel bg-white p-5">
      <h2 className="text-[18px] font-bold">اقفل يوم أو أكتر</h2>
      <label className="block">
        <span className="font-semibold">مين إجازة؟</span>
        <select name="doctor" className="field mt-1.5">
          <option value="">العيادة كلها</option>
          {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="font-semibold">من يوم</span>
          <input type="date" name="from" required dir="ltr" min={today} value={from} className="field mt-1.5 px-3"
            onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value || to === from) setTo(e.target.value); }} />
        </label>
        <label className="block">
          <span className="font-semibold">لحد يوم</span>
          <input type="date" name="to" required dir="ltr" min={from || today} value={to} onChange={(e) => setTo(e.target.value)} className="field mt-1.5 px-3" />
        </label>
      </div>
      <label className="block">
        <span className="font-semibold">السبب</span> <span className="text-[15px] text-muted">اختياري، بيظهر للعيادة بس</span>
        <input name="reason" maxLength={80} className="field mt-1.5" />
      </label>

      <div ref={answer} tabIndex={-1} aria-live="polite" className="outline-none">
        {asking ? (
          <div className="rounded-control bg-caution-wash px-4 py-3">
            <p className="font-semibold">{count(asking.length, PATIENTS)} {asking.length === 1 ? "حاجز" : "حاجزين"} في الأيام دي:</p>
            <ul className="mt-1.5 max-h-56 space-y-1 overflow-y-auto text-[15px]">
              {asking.map((p) => <li key={p.id}><span className="font-semibold">{p.patient}</span>، {p.doctor}، {relativeDay(dateOf(p.starts_at, timezone), today)} {formatTime(p.starts_at, timezone)}</li>)}
            </ul>
            <p className="mt-2 text-[15px]">
              {sendsItself ? asking.length === 1 ? "هيوصله اعتذار على واتساب، ومنه يختار ميعاد تاني." : "هيوصلهم اعتذار على واتساب، ومنه يختاروا ميعاد تاني." : "واتساب لسه مش متوصل، فالأسماء هتفضل في الصفحة دي عشان تبلّغهم بنفسك."}
            </p>
          </div>
        ) : result?.at === "problem" ? (
          <p className="font-semibold text-critical">{result.problem}</p>
        ) : result?.at === "closed" && (
          <p className="font-semibold text-positive">اتقفل.{result.people.length > 0 && ` ${count(result.people.length, PATIENTS)} ${result.people.length === 1 ? "محتاج" : "محتاجين"} ميعاد تاني.`}</p>
        )}
      </div>

      {asking ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => send(true)} className="btn btn-gold grow">{busy ? "بنقفل…" : !sendsItself ? "اقفل" : asking.length === 1 ? "اقفل وبلّغه" : "اقفل وبلّغهم"}</button>
          <button type="button" disabled={busy} onClick={() => setResult(undefined)} className="btn btn-quiet">سيبه مفتوح</button>
        </div>
      ) : <button type="submit" disabled={busy} className="btn btn-gold w-full">{busy ? "لحظة…" : "اقفل الأيام دي"}</button>}
    </form>
  );
}
