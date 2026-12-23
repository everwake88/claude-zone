"use client";

import { useState, useTransition } from "react";
import { setStatus } from "@/app/desk/(app)/appointments/actions";
import { toArabicDigits } from "@/lib/arabic";
import type { DeskRow } from "@/lib/desk";
import { relativeDay } from "@/lib/time";
import { SOURCES } from "./words";

/** New bookings from every day, each one tap away from confirmed. */
export function Awaiting({ items, total, sendsItself, today, narrow }: {
  items: DeskRow[]; total: number; sendsItself: boolean; today: string;
  /** Above the conversations: one column, and one or two of them until more are asked for. */
  narrow?: boolean;
}) {
  const [all, setAll] = useState(false);
  return (
    <section aria-labelledby="awaiting" className={narrow ? "" : "xl:sticky xl:top-7"}>
      <h2 id="awaiting" className="text-[18px] font-bold">
        حجوزات جديدة {total > 0 && <span className="font-normal text-muted">{toArabicDigits(total)}</span>}
      </h2>
      {items.length === 0 ? (
        <p className="mt-2 rounded-panel bg-white p-4 text-muted">كل الحجوزات متأكدة. أي حجز جديد هيظهر هنا لوحده.</p>
      ) : (
        <ul className={`mt-2 grid gap-2 ${narrow ? "" : "sm:grid-cols-2 xl:grid-cols-1"}`}>
          {/* Phones start with two, so the day itself is never far down the page. */}
          {items.map((a, i) => (
            <Item key={a.id} a={a} sendsItself={sendsItself} today={today} hide={all || i < (narrow ? 1 : 2) ? "" : narrow ? (i < 2 ? "hidden lg:grid" : "hidden") : i < 5 ? "hidden sm:grid" : "hidden"} />
          ))}
        </ul>
      )}
      {items.length > (narrow ? 1 : 2) && (
        <button type="button" onClick={() => setAll(!all)} className={`btn btn-quiet mt-1 w-full ${narrow ? (items.length > 2 ? "" : "lg:hidden") : items.length > 5 ? "" : "sm:hidden"}`}>
          {all ? "اعرض أقل" : items.length < total ? `اعرض أقرب ${toArabicDigits(items.length)}` : "اعرض الباقي"}
        </button>
      )}
    </section>
  );
}

function Item({ a, sendsItself, today, hide }: { a: DeskRow; sendsItself: boolean; today: string; hide: string }) {
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = () => start(async () => setProblem(await setStatus(a.id, "confirmed")));
  const look = "btn btn-plain btn-sm";

  return (
    <li className={`${hide || "grid"} grid-cols-[1fr_auto] items-center gap-x-3 rounded-panel bg-white px-4 py-3`}>
      <div className="min-w-0 leading-snug">
        <p className="truncate font-semibold">{a.patient}</p>
        <p className="text-[15px]">{relativeDay(a.day, today)} {a.time}</p>
        <p className="truncate text-[15px] text-muted">{a.doctor}، {a.demo ? "مريض تجريبي" : `من ${SOURCES[a.source]}`}</p>
      </div>
      {/* Until WhatsApp is connected, a real patient gets the message from the secretary's own
          WhatsApp: this link opens it already written, and the tap also marks the booking. */}
      {!sendsItself && a.confirmLink ? (
        <a href={a.confirmLink} target="_blank" rel="noreferrer" onClick={confirm} aria-disabled={pending}
          className={look}>{pending ? "بنأكد…" : "أكّد على واتساب"}</a>
      ) : (
        <button type="button" onClick={confirm} disabled={pending} className={look}>{pending ? "بنأكد…" : sendsItself && !a.demo ? "أكّد على واتساب" : "أكّد"}</button>
      )}
      {problem && <p role="alert" className="col-span-2 mt-2 text-[15px] font-semibold text-critical">{problem}</p>}
    </li>
  );
}
