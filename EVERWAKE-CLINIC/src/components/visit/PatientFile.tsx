"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { count, toArabicDigits } from "@/lib/arabic";
import { dayMonth, spanText, type IsoDate } from "@/lib/time";
import type { LabOrder, LabResult, Past, Visit } from "@/lib/visit/load";
import type { Line } from "@/lib/visit/report";
import { FLAG, ResultFile, Values, ValueTable } from "../lab/Values";
import { ReportView } from "./ReportView";

const VISITS = ["زيارة", "زيارتين", "زيارات"] as const;
const text = (lines: Line[]) => lines.map((l) => l.text.replace(/[.\s]+$/, "")).join("، ");
/** "٢٣ نوفمبر", and the year once it isn't this one. */
const when = (d: IsoDate, today: IsoDate) => (d.slice(0, 4) === today.slice(0, 4) ? dayMonth(d) : `${dayMonth(d)} ${toArabicDigits(d.slice(0, 4))}`);

/** Everything this doctor knows about the patient, the newest and most needed first: a minute's reading. */
export function PatientFile({ visit, today, children }: { visit: Visit; today: IsoDate; children?: React.ReactNode }) {
  const { past, labs, summary, complaint, unsaved } = visit;
  const last = past[0];
  const fresh = last && !visit.saved ? labs.filter((o) => o.date >= last.date && o.items.some((i) => i.values.length || i.file)) : [];
  // An older visit, opened to be read: nothing to say about "since then".
  const quiet = visit.saved && !summary && !complaint && unsaved.length === 0;
  return (
    <div className="space-y-4">
      {!quiet && <section aria-labelledby="since" className="rounded-panel bg-white p-5">
        <h2 id="since" className="text-[18px] font-bold">{visit.saved ? (summary ? "اللي هتشوفه أول ما يرجعلك" : "قبل الكشف") : !last ? "أول زيارة عندك" : last.date === today ? "آخر زيارة كانت النهارده" : `آخر زيارة من ${spanText(last.date, today)}`}</h2>
        {last || visit.saved
          ? summary && <p className="mt-1.5 max-w-prose text-[18px] leading-[1.75]">{summary}</p>
          : <p className="mt-1 text-muted">مفيش زيارات قديمة ليه معاك. تقرير النهارده هيبقى أول صفحة في ملفه.</p>}
        {fresh.length > 0 && (
          <p className="mt-3 border-t border-line pt-3">
            <span className="font-semibold">نتايج طلعت من ساعتها: </span>
            {fresh.flatMap((o) => o.items).flatMap((i) => (i.values.length || !i.file ? i.values.map((v) => `${v.label || i.name} ${v.value}${v.flag ? ` (${FLAG[v.flag]})` : ""}`) : `${i.name} (ملف)`)).join("، ")}
          </p>
        )}
        {complaint && (
          <p className="mt-3 border-t border-line pt-3 whitespace-pre-wrap"><span className="font-semibold">كتب وهو بيحجز: </span>{complaint}</p>
        )}
        {unsaved.map((u) => (
          <p key={u.id} className="mt-3 border-t border-line pt-3">
            زيارة {when(u.date, today)} تقريرها لسه متحفظش. <Link href={`/desk/visit/${u.id}`} className="link font-semibold">راجعه</Link>
          </p>
        ))}
      </section>}
      {children}

      {past.length > 0 && (
        <section aria-labelledby="past" className="overflow-hidden rounded-panel bg-white">
          <h2 id="past" className="px-5 pt-4 pb-2 text-[18px] font-bold">{past.length === 1 ? "زيارة واحدة" : count(past.length, VISITS)} قبل كده</h2>
          <ul>{past.map((p) => <PastVisit key={p.id} p={p} today={today} />)}</ul>
        </section>
      )}
      {labs.length > 0 && <Labs orders={labs} today={today} />}
    </div>
  );
}

function PastVisit({ p, today }: { p: Past; today: IsoDate }) {
  const { report: r } = p;
  const rows = [["العلاج", r.plan], ["اتطلب", r.tests]] as const;
  return (
    <li className="border-t border-line">
      <details className="group">
        <summary className="grid list-none grid-cols-[84px_1fr_20px] gap-x-3 px-5 py-3 hover:bg-gold-wash/60 [&::-webkit-details-marker]:hidden">
          <span className="font-semibold">{when(p.date, today)}</span>
          <span className="min-w-0 leading-relaxed [overflow-wrap:anywhere]">
            <span className="block font-semibold">{text(r.diagnosis.length ? r.diagnosis : r.complaint) || "زيارة من غير تشخيص مكتوب"}</span>
            {rows.map(([label, lines]) => lines.length > 0 && (
              <span key={label} className="block text-[15px] text-muted group-open:hidden">{label}: {text(lines)}</span>
            ))}
          </span>
          <ChevronDown aria-hidden size={18} className="mt-1 text-control transition-transform duration-150 group-open:rotate-180" />
        </summary>
        <div className="border-t border-line bg-paper px-5 py-1">
          <ReportView report={r} />
          <p className="border-t border-line py-3 text-[15px] text-muted">
            {p.followUp && <>المتابعة اللي حددتها: {when(p.followUp, today)}. </>}
            <Link href={`/desk/visit/${p.id}`} className="link">افتح الزيارة بالكلام اللي اتقال</Link>
          </p>
        </div>
      </details>
    </li>
  );
}

const WAITING: Record<string, string> = { ordered: "لسه متسحبش", collected: "اتسحب", processing: "في المعمل", review: "بيتراجع في المعمل" };

/** One order's tests: the result when the lab has approved it, and where it is until then. */
export function LabLines({ items, prep }: { items: LabResult[]; prep?: boolean }) {
  return (
    <ul className="min-w-0 space-y-1.5">
      {items.map((i) => (
        <li key={i.id}>
          <div className="flex flex-wrap items-baseline gap-x-3">
            <span>{i.name}</span>
            {i.values.length === 0 && !i.file && <span className="text-[15px] text-muted">{WAITING[i.status] ?? "مفيش نتيجة مكتوبة"}</span>}
            {(!prep || i.values.length === 1) && <Values values={i.values} />}
            {i.file && <ResultFile item={i.id} name={i.name} />}
          </div>
          {prep && i.values.length > 1 && <ValueTable values={i.values} name={i.name} />}
          {prep && i.status === "ordered" && i.prep && <p className="text-[15px] text-muted">{i.prep}</p>}
        </li>
      ))}
    </ul>
  );
}

function Labs({ orders, today }: { orders: LabOrder[]; today: IsoDate }) {
  return (
    <section aria-labelledby="labs" className="overflow-hidden rounded-panel bg-white">
      <h2 id="labs" className="px-5 pt-4 pb-2 text-[18px] font-bold">تحاليل قبل كده</h2>
      <ul>
        {orders.map((o) => (
          <li key={o.id} className="grid grid-cols-[84px_1fr] gap-x-3 border-t border-line px-5 py-3">
            <span className="font-semibold">{when(o.date, today)}</span>
            <LabLines items={o.items} />
          </li>
        ))}
      </ul>
    </section>
  );
}
