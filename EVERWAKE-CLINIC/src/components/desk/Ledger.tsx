"use client";

import { ChevronDown, Phone } from "lucide-react";
import Link from "next/link";
import { Fragment, useState, useTransition } from "react";
import { setStatus, type DeskStatus } from "@/app/desk/(app)/appointments/actions";
import { startVisit } from "@/app/desk/(app)/visit/actions";
import { toArabicDigits } from "@/lib/arabic";
import type { DeskRow } from "@/lib/desk";
import { formatPhone } from "@/lib/phone";
import { dayMonth } from "@/lib/time";
import { AWAY, messageFate, SOURCES, STATUS } from "./words";

const COLUMNS = "grid grid-cols-[74px_1fr_auto] items-center gap-x-3 sm:grid-cols-[84px_1fr_auto_28px]";

/** The day as the clinic's appointment book: in time order, cancelled lines crossed out. */
export function Ledger({ rows, frontDesk, showDoctor, isToday, isFuture, closed }: {
  rows: DeskRow[]; frontDesk: boolean; showDoctor: boolean; isToday: boolean; isFuture: boolean;
  /** The whole clinic is off that day. */
  closed: boolean;
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-panel bg-white p-6 text-muted">
        {closed ? "العيادة إجازة اليوم ده." : frontDesk ? "اليوم ده فاضي. دوس «حجز جديد» لو مريض كلمك في التليفون." : "مفيش مواعيد عندك في اليوم ده."}
      </p>
    );
  }
  // Today only: where the clock is between the last appointment that started and the next.
  const now = isToday ? rows.findIndex((r) => !r.past) : -1;
  // The doctor's next step: whoever is inside, or the first one waiting outside.
  const lead = !frontDesk && isToday ? (rows.find((r) => r.status === "in_consultation") ?? rows.find((r) => r.status === "arrived"))?.id : undefined;
  return (
    <ul className="overflow-hidden rounded-panel bg-white">
      {rows.map((r, i) => (
        <Fragment key={r.id}>
          {i === now && i > 0 && (
            <li className="flex items-center gap-3 bg-gold-wash px-4 py-1 text-[14px] font-semibold text-gold-ink">دلوقتي</li>
          )}
          <Line r={r} first={i === 0 || i === now} frontDesk={frontDesk} showDoctor={showDoctor} isToday={isToday} isFuture={isFuture} lead={r.id === lead} />
        </Fragment>
      ))}
    </ul>
  );
}

function Line({ r, first, frontDesk, showDoctor, isToday, isFuture, lead }: {
  r: DeskRow; first: boolean; frontDesk: boolean; showDoctor: boolean; isToday: boolean; isFuture: boolean; lead: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const move = (status: DeskStatus) => start(async () => {
    setProblem(await setStatus(r.id, status));
    setAsking(false);
  });

  const cancelled = r.status === "cancelled";
  const waiting = r.status === "booked" || r.status === "confirmed";
  // Worth a call: they are still expected, and the last thing sent to them never arrived.
  const unreached = frontDesk && waiting && !r.past && r.messages.at(-1)?.status === "failed";
  const details = `d-${r.id}`;
  const begin = () => start(async () => setProblem(await startVisit(r.id)));
  const canStart = !frontDesk && isToday && (waiting || r.status === "arrived" || r.status === "in_consultation");
  const startHere = canStart && (!waiting || r.past); // the rest of the day keeps it inside the line
  const written = !frontDesk && r.status === "done" && r.visit;

  return (
    <li className={first ? "" : "border-t border-line"}>
      <div className={`${COLUMNS} relative min-h-16 px-4 py-2.5 hover:bg-gold-wash/60`}>
        <span className={`font-semibold whitespace-nowrap ${cancelled ? "crossed" : ""}`}>{r.time}</span>
        <div className="min-w-0 leading-snug">
          {/* The name is the button; ::after stretches it over the whole line. */}
          <button type="button" aria-expanded={open} aria-controls={details} onClick={() => setOpen(!open)}
            className={`block max-w-full truncate text-start font-semibold after:absolute after:inset-0 ${cancelled ? "crossed" : ""}`}>
            {r.patient}
          </button>
          <p className="truncate text-[15px] text-muted">
            {unreached && <span className="font-semibold text-critical">واتساب موصلش، كلمه. </span>}
            {showDoctor ? r.doctor : r.age === null ? SOURCES[r.source] : r.age < 1 ? "أقل من سنة" : `${toArabicDigits(r.age)} سنة`}
          </p>
        </div>
        <div className="relative flex items-center gap-2">
          <span className={`rounded-md px-2 py-0.5 text-[14px] whitespace-nowrap ${(r.away ? AWAY : STATUS[r.status]).look} ${(startHere && waiting) || written ? "max-sm:hidden" : ""}`}>{(r.away ? AWAY : STATUS[r.status]).label}</span>
          {startHere && (
            <button type="button" disabled={pending} onClick={begin} aria-label={`${r.patient}: ${r.visit ? "ارجع للكشف" : "ابدأ"}`} className={`btn btn-sm ${lead ? "btn-gold" : "btn-plain"}`}>
              {pending ? "بنفتح…" : r.visit && r.status === "in_consultation" ? "ارجع للكشف" : "ابدأ"}
            </button>
          )}
          {written && (
            <Link href={`/desk/visit/${written.id}`} aria-label={`تقرير ${r.patient}`} className={`btn btn-sm ${written.saved ? "btn-quiet" : "btn-plain"}`}>{written.saved ? "التقرير" : "راجع التقرير"}</Link>
          )}
          {frontDesk && r.status === "confirmed" && !r.away && !isFuture && (
            <button type="button" disabled={pending} onClick={() => move("arrived")} className="btn btn-plain btn-sm">وصل</button>
          )}
        </div>
        <ChevronDown aria-hidden size={18} className={`hidden text-control transition-transform duration-150 sm:block ${open ? "rotate-180" : ""}`} />
      </div>

      {problem && !open && <p role="alert" className="px-4 pb-3 font-semibold text-critical">{problem}</p>}
      {open && (
        <div id={details} className="space-y-4 bg-paper px-4 py-4 sm:ps-[112px]">
          {r.complaint && (
            <div>
              <h3 className="text-[15px] font-semibold text-muted">الشكوى زي ما المريض كتبها</h3>
              <p className="mt-0.5 max-w-prose whitespace-pre-wrap">{r.complaint}</p>
            </div>
          )}
          <dl className="grid gap-x-8 gap-y-2 text-[15px] sm:grid-cols-[auto_auto] sm:justify-start [&_dd]:font-semibold [&_div]:flex [&_div]:gap-2 [&_dt]:text-muted">
            <div><dt>الموبايل</dt><dd>{r.demo ? "رقم تجريبي" : <a href={`tel:${r.phone}`} dir="ltr" className="link">{formatPhone(r.phone)}</a>}</dd></div>
            {r.age !== null && <div><dt>السن</dt><dd>{r.age < 1 ? "أقل من سنة" : toArabicDigits(r.age)}</dd></div>}
            <div><dt>الحجز جه من</dt><dd>{SOURCES[r.source]}</dd></div>
            <div><dt>اتحجز</dt><dd>{dayMonth(r.bookedOn)} {r.bookedTime}</dd></div>
          </dl>

          {r.away && <p className="font-semibold">اليوم ده اتقفل بعد ما {r.patient} حجز. {frontDesk ? "لسه مختارش ميعاد تاني." : "الاستقبال بيشوفله ميعاد تاني."}</p>}
          {frontDesk && r.messages.length > 0 && (
            <div>
              <h3 className="text-[15px] font-semibold text-muted">رسايل واتساب</h3>
              <ul className="mt-1.5 space-y-2">
                {r.messages.map((m) => (
                  <li key={m.id} className="max-w-md rounded-control bg-white px-3 py-2 text-[15px]">
                    <p className="break-words whitespace-pre-wrap">{m.body}</p>
                    <p className={`mt-1 text-[14px] ${messageFate(m.status, m.error).look}`}>{messageFate(m.status, m.error).text}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {frontDesk && (waiting || r.status === "arrived" || r.status === "no_show") && (
            <div className="flex flex-wrap items-center gap-2">
              {asking ? (
                <>
                  <p className="basis-full font-semibold">تلغي حجز {r.patient}؟ الميعاد هيفضى لمريض تاني على طول.</p>
                  <button type="button" disabled={pending} onClick={() => move("cancelled")} className="btn btn-critical btn-sm">أيوه، الغي الحجز</button>
                  <button type="button" disabled={pending} onClick={() => setAsking(false)} className="btn btn-plain btn-sm">لا، سيبه</button>
                </>
              ) : (
                <>
                  {r.away && r.changeLink && <Link href={r.changeLink} prefetch={false} className="btn btn-gold btn-sm">اختارله ميعاد تاني</Link>}
                  {r.status === "booked" && !r.away && <button type="button" disabled={pending} onClick={() => move("confirmed")} className="btn btn-gold btn-sm">أكّد الحجز</button>}
                  {!isFuture && r.status !== "arrived" && (r.away || r.status !== "confirmed") && <button type="button" disabled={pending} onClick={() => move("arrived")} className="btn btn-plain btn-sm">وصل</button>}
                  {r.status === "arrived" && <button type="button" disabled={pending} onClick={() => move("confirmed")} className="btn btn-plain btn-sm">رجّعه: لسه موصلش</button>}
                  {r.past && !r.away && r.status !== "no_show" && <button type="button" disabled={pending} onClick={() => move("no_show")} className="btn btn-plain btn-sm">مجاش</button>}
                  {!r.demo && <a href={`tel:${r.phone}`} className="btn btn-plain btn-sm"><Phone aria-hidden size={16} /> اتصل</a>}
                  {r.confirmLink && !r.away && <a href={r.confirmLink} target="_blank" rel="noreferrer" className="btn btn-plain btn-sm">افتح واتساب</a>}
                  {r.changeLink && !r.away && <Link href={r.changeLink} prefetch={false} className="btn btn-plain btn-sm">غيّر الميعاد</Link>}
                  {waiting && <button type="button" onClick={() => setAsking(true)} className="btn btn-quiet btn-sm text-critical">إلغاء الحجز</button>}
                </>
              )}
            </div>
          )}
          {canStart && !startHere && <button type="button" disabled={pending} onClick={begin} className="btn btn-plain btn-sm">ابدأ الكشف</button>}
          {!frontDesk && !written && (r.status === "done" && isToday ? (
            <button type="button" disabled={pending} onClick={begin} className="btn btn-plain btn-sm">اكتب التقرير</button>
          ) : r.visit && !canStart && <Link href={`/desk/visit/${r.visit.id}`} className="btn btn-plain btn-sm">افتح الزيارة</Link>)}
          {problem && <p role="alert" className="font-semibold text-critical">{problem}</p>}
        </div>
      )}
    </li>
  );
}
