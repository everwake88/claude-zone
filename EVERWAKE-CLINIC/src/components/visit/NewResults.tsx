import Link from "next/link";
import { dateOf, dayMonth, formatTime } from "@/lib/time";
import type { NewResult } from "@/lib/visit/load";

/** What the lab approved for this doctor's patients and the doctor hasn't opened yet. Absent when there is nothing. */
export function NewResults({ results, timezone }: { results: NewResult[]; timezone: string }) {
  if (results.length === 0) return null;
  return (
    <section aria-labelledby="new-results" className="max-w-2xl overflow-hidden rounded-panel bg-white">
      <h2 id="new-results" className="px-4 pt-4 pb-3 text-[18px] font-bold">نتايج جديدة من المعمل</h2>
      <ul>
        {results.map((r) => (
          <li key={r.visit} className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5">
            <div className="min-w-0 leading-snug">
              <p className="font-semibold"><bdi>{r.patient}</bdi></p>
              <p className="text-[15px]">{r.tests.join("، ")}</p>
              <p className="text-[15px] text-muted">{dayMonth(dateOf(r.at, timezone))}، {formatTime(r.at, timezone)}{r.left > 0 && "، والباقي لسه في المعمل"}</p>
            </div>
            <Link href={`/desk/visit/${r.visit}`} aria-label={`شوف نتيجة ${r.patient}`} className="btn btn-plain btn-sm">شوفها</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
