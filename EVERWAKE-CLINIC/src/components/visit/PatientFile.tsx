"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { count, toArabicDigits } from "@/lib/arabic";
import { dayMonth, spanText, type IsoDate } from "@/lib/time";
import type { LabOrder, Past, Visit } from "@/lib/visit/load";
import type { Line } from "@/lib/visit/report";
import { ReportView } from "./ReportView";

const FLAG = { high: "عالي", low: "واطي" } as const;
const VISITS = ["زيارة", "زيارتين", "زيارات"] as const;
const text = (lines: Line[]) => lines.map((l) => l.text.replace(/[.\s]+$/, "")).join("، ");
/** "٢٣ نوفمبر", and the year once it isn't this one. */
const when = (d: IsoDate, today: IsoDate) => (d.slice(0, 4) === today.slice(0, 4) ? dayMonth(d) : `${dayMonth(d)} ${toArabicDigits(d.slice(0, 4))}`);

/** Everything this doctor knows about the patient, the newest and most needed first: a minute's reading. */
export function PatientFile({ visit, today }: { visit: Visit; today: IsoDate }) {
  const { past, labs, summary, complaint, unsaved } = visit;
  const last = past[0];
  const fresh = last && !visit.saved ? labs.filter((o) => o.date >= last.date && o.items.some((i) => i.values.length)) : [];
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
            {fresh.flatMap((o) => o.items).flatMap((i) => i.values.map((v) => `${v.label || i.name} ${v.value}${v.flag ? ` (${FLAG[v.flag]})` : ""}`)).join("، ")}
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

function Labs({ orders, today }: { orders: LabOrder[]; today: IsoDate }) {
  return (
    <section aria-labelledby="labs" className="overflow-hidden rounded-panel bg-white">
      <h2 id="labs" className="px-5 pt-4 pb-2 text-[18px] font-bold">التحاليل</h2>
      <ul>
        {orders.map((o) => (
          <li key={o.id} className="grid grid-cols-[84px_1fr] gap-x-3 border-t border-line px-5 py-3">
            <span className="font-semibold">{when(o.date, today)}</span>
            <ul className="min-w-0 space-y-1">
              {o.items.map((i) => (
                <li key={i.name} className="flex flex-wrap items-baseline gap-x-3">
                  <span>{i.name}</span>
                  {i.values.length === 0 && <span className="text-[15px] text-muted">{WAITING[i.status] ?? "مفيش نتيجة مكتوبة"}</span>}
                  {i.values.map((v) => (
                    <span key={v.label}>
                      {v.label && <span className="text-[15px] text-muted">{v.label} </span>}
                      <bdi dir="ltr" className={`font-semibold ${v.flag ? "text-critical" : ""}`}>{v.value}{v.unit && ` ${v.unit}`}</bdi>
                      {v.flag && <span className="text-critical"> {FLAG[v.flag]}</span>}
                      {v.range && <span className="text-[15px] text-muted"> الطبيعي <bdi dir="ltr">{v.range}</bdi></span>}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
