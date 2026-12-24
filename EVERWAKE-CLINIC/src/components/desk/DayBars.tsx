"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { count, toArabicDigits } from "@/lib/arabic";
import { axisTop, type Day } from "@/lib/numbers";
import { dayMonth, longDate, weekday, type IsoDate } from "@/lib/time";

const BOOKINGS = ["حجز", "حجزين", "حجوزات"] as const;
const [PLOT, GAP] = [168, 2];
const absent = (n: number) => (n === 1 ? "واحد مجاش" : n === 2 ? "اتنين مجوش" : `${toArabicDigits(n)} مجوش`);

/** Bookings day by day, the oldest on the right. The red foot of a bar is the people who didn't come. */
export function DayBars({ days, today }: { days: Day[]; today: IsoDate }) {
  const [open, setOpen] = useState<number | null>(null);
  const [stop, setStop] = useState(days.length - 1); // the one bar Tab reaches; the arrows do the rest
  const bars = useRef<(HTMLButtonElement | null)[]>([]);
  const top = axisTop(Math.max(...days.map((d) => d.bookings)));
  const height = (n: number) => (n / top) * PLOT;
  const every = days.length > 10 ? 7 : 1;
  const at = open === null ? null : days[open];

  function walk(e: KeyboardEvent) {
    const by = { ArrowLeft: 1, ArrowRight: -1 }[e.key];
    if (e.key === "Escape") setOpen(null);
    if (!by) return;
    e.preventDefault();
    const to = Math.min(days.length - 1, Math.max(0, stop + by));
    setStop(to);
    bars.current[to]?.focus();
  }

  return (
    <section aria-labelledby="daily" className="min-w-0 rounded-panel bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="daily" className="text-[18px] font-bold">الحجوزات كل يوم</h2>
        <ul className="flex gap-4 text-[14px] text-muted">
          <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[3px] bg-data" />حجوزات</li>
          <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[3px] bg-critical" />منهم مجوش</li>
        </ul>
      </div>

      <div className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5">
        <div aria-hidden className="relative w-6 text-[13px] text-muted tabular-nums" style={{ height: PLOT }}>
          {[top, top / 2, 0].map((n) => <span key={n} className="absolute end-0 translate-y-1/2 leading-none" style={{ bottom: height(n) }}>{toArabicDigits(n)}</span>)}
        </div>
        <div className="relative" onPointerLeave={() => setOpen(null)}>
          <div aria-hidden className="absolute inset-x-0 top-0" style={{ height: PLOT }}>
            {[top, top / 2, 0].map((n) => <span key={n} className="absolute inset-x-0 h-px bg-line" style={{ bottom: height(n) }} />)}
          </div>
          <div role="group" aria-label="الأيام، اتنقل بينها بالأسهم" onKeyDown={walk} className="relative flex" style={{ height: PLOT }}>
            {days.map((d, i) => {
              const missed = d.missed ? Math.max(3, height(d.missed)) : 0;
              const rest = Math.max(0, height(d.bookings) - missed - (missed ? GAP : 0));
              return (
                <button key={d.day} ref={(el) => { bars.current[i] = el; }} type="button" tabIndex={i === stop ? 0 : -1}
                  aria-label={`${longDate(d.day)}: ${d.bookings ? count(d.bookings, BOOKINGS) : "مفيش حجوزات"}${d.missed ? `، ${absent(d.missed)}` : ""}`}
                  onPointerEnter={() => setOpen(i)} onFocus={() => { setStop(i); setOpen(i); }} onBlur={() => setOpen(null)} onClick={() => setOpen(i)}
                  className={`flex h-full min-w-0 flex-1 flex-col items-center justify-end rounded-t-[4px] ${open === i ? "bg-paper" : ""}`}>
                  {rest > 0 && <span className="w-[calc(100%-2px)] max-w-6 rounded-t-[4px] bg-data" style={{ height: rest }} />}
                  {missed > 0 && <span className={`w-[calc(100%-2px)] max-w-6 bg-critical ${rest > 0 ? "" : "rounded-t-[4px]"}`} style={{ height: missed, marginTop: rest > 0 ? GAP : 0 }} />}
                </button>
              );
            })}
          </div>
          <div aria-hidden className="relative flex h-7 pt-1.5 text-[13px] leading-tight text-muted">
            {days.map((d, i) => (
              <span key={d.day} className="relative min-w-0 flex-1">
                {(days.length - 1 - i) % every === 0 && (
                  <span className={`absolute whitespace-nowrap ${every > 1 && i === days.length - 1 ? "end-0" : "start-1/2 translate-x-1/2"} ${d.day === today ? "font-semibold text-navy" : ""}`}>
                    {d.day === today ? "النهارده" : every > 1 ? dayMonth(d.day) : weekday(d.day)}
                  </span>
                )}
              </span>
            ))}
          </div>
          {at && (
            <div aria-hidden className="pointer-events-none absolute z-10 rounded-control bg-navy px-3 py-2 leading-snug whitespace-nowrap text-white"
              style={{
                bottom: `calc(100% - ${PLOT}px + ${Math.min(PLOT - 44, height(at.bookings)) + 8}px)`,
                insetInlineStart: `${((open! + 0.5) / days.length) * 100}%`,
                translate: `${open! < days.length * 0.2 ? 12 : open! > days.length * 0.8 ? 88 : 50}% 0`,
              }}>
              <p className="font-semibold">{at.bookings ? count(at.bookings, BOOKINGS) : "مفيش حجوزات"}</p>
              <p className="text-[14px] text-on-navy">{longDate(at.day)}{at.missed > 0 && `، ${absent(at.missed)}`}</p>
            </div>
          )}
        </div>
      </div>

      <details className="mt-2">
        <summary className="inline-flex min-h-9 items-center text-[15px] text-muted underline decoration-control underline-offset-4">الأيام في جدول</summary>
        <div className="mt-2 max-h-72 overflow-y-auto">
          <table className="w-full tabular-nums">
            <thead className="text-[14px] text-muted">
              <tr><th scope="col" className="py-1 text-start font-normal">اليوم</th><th scope="col" className="py-1 text-end font-normal">الحجوزات</th><th scope="col" className="py-1 ps-4 text-end font-normal">مجوش</th></tr>
            </thead>
            <tbody>
              {days.toReversed().map((d) => (
                <tr key={d.day} className="border-t border-line">
                  <th scope="row" className="py-1.5 text-start font-normal">{longDate(d.day)}</th>
                  <td className="py-1.5 text-end">{toArabicDigits(d.bookings)}</td><td className="py-1.5 ps-4 text-end">{toArabicDigits(d.missed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
