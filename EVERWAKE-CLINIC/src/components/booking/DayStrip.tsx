"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

export type StripDay = { date: string; href: string; name: string; number: string; note: string; open: boolean };

/** The bookable days, side by side, each with how much room it has. */
export function DayStrip({ days, selected }: { days: StripDay[]; selected: string }) {
  const current = useRef<HTMLLIElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ inline: "center", block: "nearest", behavior: "instant" });
  }, [selected]);

  return (
    <nav aria-label="اختار اليوم" className="sticky top-0 z-10 border-b border-line bg-paper">
      <ul className="mx-auto flex max-w-4xl snap-x gap-2 overflow-x-auto px-5 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {days.map((d) => {
          const on = d.date === selected;
          const box = "flex min-h-19 w-22 flex-col items-center justify-center rounded-control px-1 text-center leading-snug";
          const body = (
            <>
              <span className="text-[16px] font-semibold">{d.name}</span>
              <span className={`text-[14px] ${on ? "text-white" : "text-muted"}`}>{d.number}</span>
              <span className={`text-[14px] ${on ? "text-gold-bright" : d.open ? "text-positive" : "text-muted"}`}>{d.note}</span>
            </>
          );
          return (
            <li key={d.date} ref={on ? current : undefined} className="snap-center">
              {d.open || on ? (
                <Link href={d.href} replace scroll={false} aria-current={on ? "date" : undefined}
                  className={`${box} transition-transform duration-150 active:scale-[0.97] ${on ? "bg-navy text-white" : "bg-white"}`}>
                  {body}
                </Link>
              ) : <span className={`${box} text-muted`}>{body}</span>}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
