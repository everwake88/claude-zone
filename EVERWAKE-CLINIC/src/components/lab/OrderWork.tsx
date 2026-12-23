"use client";

import { Printer, Undo2 } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { approveResults, handOver, moveSamples, reopenResult } from "@/app/desk/(app)/lab/actions";
import { toArabicDigits } from "@/lib/arabic";
import { clockText, isLate, turnaround, type LabItemFull, type LabOrder, type SampleStatus } from "@/lib/lab";
import { ResultForm } from "./ResultForm";
import { ResultFile, ValueTable } from "./Values";

const STATUS: Record<SampleStatus, { label: string; look: string }> = {
  ordered: { label: "مستنية السحب", look: "bg-caution-wash text-caution" },
  collected: { label: "اتسحبت", look: "bg-sunk text-navy" },
  processing: { label: "تحت التحليل", look: "bg-sunk text-navy" },
  review: { label: "مستنية المراجعة", look: "bg-caution-wash text-caution" },
  ready: { label: "جاهزة", look: "bg-positive-wash text-positive" },
  delivered: { label: "اتسلمت", look: "bg-sunk text-muted" },
};
type Run = (work: () => Promise<string | null>, then?: () => void) => void;

/** One patient's samples, from the needle to the signed result. */
export function OrderWork({ order, about, doctor, timezone, now }: { order: LabOrder<LabItemFull>; about: string; doctor: boolean; timezone: string; now: number }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run: Run = (work, then) => start(async () => {
    const failed = await work().catch(() => "متمش. اتأكد من النت وجرب تاني.");
    setProblem(failed);
    if (!failed) then?.();
  });
  const having = (...s: SampleStatus[]) => order.items.filter((i) => s.includes(i.status));
  const [ordered, collected, review, ready] = [having("ordered"), having("collected"), having("review"), having("ready")];

  // One gold button on the screen: what comes next for the whole order, or else for its first test.
  const lead = ordered.length ? { label: ordered.length > 1 ? "العينات كلها اتسحبت" : "العينة اتسحبت", work: () => moveSamples(order.id, "collected") }
    : collected.length ? { label: "ابدأ التحليل", work: () => moveSamples(order.id, "processing") }
    : doctor && review.length > 1 ? { label: review.length === 2 ? "اعتمد النتيجتين" : `اعتمد الـ${toArabicDigits(review.length)} نتايج`, work: () => approveResults(order.id, review.map((i) => i.id)) }
    : order.status === "ready" && ready.length ? { label: "المريض استلم النتيجة", work: () => handOver(order.id) } : null;
  const next = lead ? null : (doctor && review[0]) || having("processing")[0] || null;

  return (
    <>
      <header className="flex max-w-4xl flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-bold"><bdi>{order.patient}</bdi></h1>
          <p className="text-muted">{about}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {having("ready", "delivered").length > 0 && <Link href={`/desk/lab/${order.id}/sheet`} className="btn btn-plain"><Printer aria-hidden size={18} /> ورقة النتيجة</Link>}
          {order.status !== "ready" && <Link href={`/desk/lab/${order.id}/labels`} className="btn btn-plain"><Printer aria-hidden size={18} /> الليبلات</Link>}
          {lead && <button type="button" disabled={pending} onClick={() => run(lead.work)} className="btn btn-gold">{lead.label}</button>}
        </div>
      </header>
      {problem && <p role="alert" className="mt-4 max-w-4xl rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{problem}</p>}
      <ul className="mt-6 max-w-4xl space-y-3">
        {order.items.map((i) => <Sample key={i.id} order={order} item={i} doctor={doctor} main={next?.id === i.id} timezone={timezone} now={now} busy={pending} run={run} />)}
      </ul>
    </>
  );
}

function Sample({ order, item, doctor, main, timezone, now, busy, run }: {
  order: LabOrder<LabItemFull>; item: LabItemFull; doctor: boolean; main: boolean; timezone: string; now: number; busy: boolean; run: Run;
}) {
  const [open, setOpen] = useState<"edit" | "return" | "reopen" | "redraw" | null>(null);
  const [note, setNote] = useState("");
  const at = (time: string) => clockText(time, timezone, now);
  const late = isLate(item, now);
  const { status, name } = item;
  const values = item.values.items ?? [];
  const finished = status === "ready" || status === "delivered";
  const close = () => setOpen(null);
  const move = (to: SampleStatus, why?: string) => run(() => moveSamples(order.id, to, [item.id], why), close);
  const when = finished ? `معتمدة من ${item.approved_by ?? "دكتور المعمل"}${item.approved_at ? `، ${at(item.approved_at)}` : ""}`
    : status === "ordered" ? `النتيجة بعد ${turnaround(item.hours)} من السحب`
    : `اتسحبت ${at(item.collected_at!)}، ${late ? "وكانت المفروض تطلع" : "والنتيجة على"} ${at(item.expected_at!)}`;

  return (
    <li className="rounded-panel bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 className="text-[18px] font-bold">{name} <span dir="ltr" className="text-[14px] font-normal text-muted">{item.code}</span></h2>
          <p className={`text-[15px] ${late ? "font-semibold text-critical" : "text-muted"}`}>{when}{status === "review" && item.entered_by && `، مكتوبة بإيد ${item.entered_by}`}</p>
        </div>
        <p className="flex items-center gap-2">
          <bdi dir="ltr" className="font-semibold">{item.sample}</bdi>
          <span className={`rounded-control px-2.5 py-0.5 text-[15px] font-semibold ${STATUS[status].look}`}>{STATUS[status].label}</span>
        </p>
      </div>
      {item.sensitive && <p className="mt-1 text-[15px] text-caution">النتيجة بتتسلم في المعمل بس، ومبتتبعتش على واتساب.</p>}
      {status === "ordered" && item.prep && <p className="mt-2 text-[15px]"><span className="text-muted">قبل السحب اسأل المريض: </span>{item.prep}</p>}
      {item.note && !finished && <p className="mt-3 rounded-control bg-caution-wash px-3 py-2 text-caution"><span className="font-semibold">دكتور المعمل رجّعها: </span>{item.note}</p>}

      {status === "processing" || (status === "review" && open === "edit") ? (
        <div className="mt-4">
          <ResultForm key={`${item.id}-${status}`} order={order.id} item={item} main={main} onDone={close}
            sendLabel={status === "review" ? "احفظ التصحيح" : "ابعتها للمراجعة"} onCancel={status === "review" ? close : undefined} />
        </div>
      ) : (values.length > 0 || item.file) && (
        <div className="mt-3 space-y-1.5">{values.length > 0 && <ValueTable values={values} name={name} />}{item.file && <p><ResultFile item={item.id} name={name} /></p>}</div>
      )}

      {open === "return" && (
        <form className="mt-4 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); move("processing", note); }}>
          <label htmlFor={`why-${item.id}`} className="font-semibold">إيه اللي محتاج يتراجع؟</label>
          <input id={`why-${item.id}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} autoFocus placeholder="مثلًا: أعد التحليل، القيمة عالية زيادة" className="field mt-1.5 min-h-11 text-[16px]" />
          <div className="mt-3 flex gap-2">
            <button disabled={busy || !note.trim()} className="btn btn-plain">رجّعها للمعمل</button>
            <button type="button" onClick={close} className="btn btn-quiet">سيبها</button>
          </div>
        </form>
      )}
      {(open === "reopen" || open === "redraw") && (
        <div className="mt-4 border-t border-line pt-4">
          <p className="max-w-prose font-semibold">
            {open === "reopen" ? "النتيجة هتختفي من عند الدكتور والمريض لحد ما تعتمدها تاني، وساعتها هيتبلغوا من جديد." : "هتاخد كود جديد وليبل جديد، واللي اتكتب في نتيجتها هيتمسح."}
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy} onClick={() => (open === "reopen" ? run(() => reopenResult(order.id, item.id), close) : move("ordered"))} className="btn btn-critical btn-sm">{open === "reopen" ? "أيوه، افتحها" : "أيوه، تتسحب تاني"}</button>
            <button type="button" onClick={close} className="btn btn-plain btn-sm">لا</button>
          </div>
        </div>
      )}

      {open === null && (
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
          {status === "ordered" && order.items.length > 1 && <button type="button" disabled={busy} onClick={() => move("collected")} className="btn btn-plain btn-sm">دي اتسحبت</button>}
          {status === "collected" && order.items.length > 1 && <button type="button" disabled={busy} onClick={() => move("processing")} className="btn btn-plain btn-sm">ابدأ تحليلها</button>}
          {status === "collected" && <button type="button" disabled={busy} onClick={() => move("ordered")} className="btn btn-quiet btn-sm"><Undo2 aria-hidden size={16} /> لسه متسحبتش</button>}
          {status === "processing" && <button type="button" onClick={() => setOpen("redraw")} className="btn btn-quiet btn-sm">العينة محتاجة تتسحب تاني</button>}
          {status === "review" && doctor && (
            <>
              <button type="button" disabled={busy} onClick={() => run(() => approveResults(order.id, [item.id]))} className={`btn ${main ? "btn-gold" : "btn-plain btn-sm"}`}>اعتمد النتيجة</button>
              <button type="button" onClick={() => setOpen("edit")} className={`btn btn-plain ${main ? "" : "btn-sm"}`}>عدّل</button>
              <button type="button" onClick={() => setOpen("return")} className={`btn btn-quiet ${main ? "" : "btn-sm"}`}>رجّعها للمعمل</button>
            </>
          )}
          {status === "review" && !doctor && <button type="button" disabled={busy} onClick={() => move("processing")} className="btn btn-quiet btn-sm"><Undo2 aria-hidden size={16} /> رجّعها أعدّل فيها</button>}
          {finished && doctor && <button type="button" onClick={() => setOpen("reopen")} className="btn btn-quiet btn-sm">فيها غلط، افتحها تاني</button>}
        </div>
      )}
    </li>
  );
}
