import Link from "next/link";
import { dateOf, dayMonth, formatTime } from "@/lib/time";
import type { Waiting } from "@/lib/visit/load";

/** The doctor's consultations whose report nobody has saved. Absent when there are none. */
export function Unsaved({ visits, timezone }: { visits: Waiting[]; timezone: string }) {
  if (visits.length === 0) return null;
  return (
    <section aria-labelledby="unsaved" className="max-w-2xl overflow-hidden rounded-panel bg-white">
      <div className="px-4 pt-4 pb-3">
        <h2 id="unsaved" className="text-[18px] font-bold">تقارير مستنية مراجعتك</h2>
        <p className="text-[15px] text-muted">مش هتدخل ملف المريض غير لما تراجعها وتحفظها.</p>
      </div>
      <ul>
        {visits.map((v) => (
          <li key={v.id} className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5">
            <div className="min-w-0 leading-snug">
              <p dir="auto" className="truncate font-semibold rtl:text-right">{v.patient}</p>
              <p className="text-[15px] text-muted">{dayMonth(dateOf(v.startedAt, timezone))}، {formatTime(v.startedAt, timezone)}</p>
            </div>
            <Link href={`/desk/visit/${v.id}`} aria-label={`راجع تقرير ${v.patient}`} className="btn btn-plain btn-sm">راجعه</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
