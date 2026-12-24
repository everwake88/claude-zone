"use client";

import { Plus, Star, X } from "lucide-react";
import { useRef } from "react";
import { addDays, longDate, spanText, type IsoDate } from "@/lib/time";
import { worksOn, type Hours } from "@/lib/visit/follow-up";
import { SECTIONS, type Answer, type Line, type Report, type Section } from "@/lib/visit/report";

type Key = Section | "answers";
const REVEAL = "[@media(hover:hover)]:[&_[data-quiet]]:opacity-0 [@media(hover:hover)]:group-hover/line:[&_[data-quiet]]:opacity-100 [@media(hover:hover)]:group-focus-within/line:[&_[data-quiet]]:opacity-100";

/** The draft, ready to be corrected in place. Nothing in it is the patient's file until the doctor saves. */
export function ReportEditor({ report, followUp, today, hours, onChange, onFollowUp, onSource }: {
  report: Report; followUp: IsoDate | null; today: IsoDate; hours: Hours;
  onChange: (r: Report) => void; onFollowUp: (d: IsoDate | null) => void; onSource: (turns: string[]) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const set = (key: Key, lines: Line[]) => onChange({ ...report, [key]: lines });
  const edit = (key: Key, i: number, more: Partial<Answer>) => set(key, report[key].map((l, n) => (n === i ? { ...l, ...more } : l)));
  const add = (key: Key) => {
    set(key, [...report[key], key === "answers" ? { question: "", text: "", turns: [] } as Answer : { text: "", turns: [] }]);
    requestAnimationFrame(() => {
      const rows = root.current?.querySelectorAll<HTMLElement>(`[data-section="${key}"] [data-line]`);
      rows?.[rows.length - 1]?.querySelector("textarea")?.focus();
    });
  };

  return (
    <div ref={root}>
      {SECTIONS.map(({ key, title, empty }) => (
        <section key={key} data-section={key} aria-label={title} className="gap-x-4 border-t border-line px-5 py-3 first:border-t-0 sm:grid sm:grid-cols-[132px_1fr]">
          <h3 className="flex items-center justify-between text-[15px] leading-9 font-semibold text-muted sm:block">
            {title}
          </h3>
          <div className="min-w-0">
            {report[key].map((l, i) => {
              const asked = "question" in l ? (l as Answer).question : null;
              return (
                <div key={i} data-line className="group/line flex items-start gap-x-1 max-sm:flex-wrap">
                  <div className="min-w-0 flex-1 max-sm:basis-full">
                    {asked !== null && <Text value={asked} label="السؤال" placeholder="السؤال" onChange={(question) => edit(key, i, { question })} className="text-[15px] text-muted" />}
                    <Text value={l.text} label={asked !== null ? "الإجابة" : title} placeholder={asked !== null ? "الإجابة" : empty}
                      onChange={(text) => edit(key, i, { text, check: undefined })} onEnter={() => add(key)} className={l.bold ? "font-semibold" : ""} />
                    {l.check && <p className="px-2 pb-1 text-[14px] text-caution">فيه رقم أو اسم مش مكتوب كده في الكلام. راجعه.</p>}
                  </div>
                  {/* A phone shows these under the line being edited; a mouse finds them on hover. Pressing one must not end the editing. */}
                  <div onMouseDown={(e) => e.preventDefault()} className={`flex shrink-0 items-center text-muted max-sm:hidden max-sm:group-focus-within/line:flex ${REVEAL}`}>
                    {l.turns.length > 0 && <button type="button" onClick={() => onSource(l.turns)} className="h-9 rounded-control px-2 text-[14px] underline decoration-line decoration-[1.5px] underline-offset-4 hover:decoration-gold">من الكلام</button>}
                    <button type="button" aria-pressed={Boolean(l.bold)} aria-label="مهم" title="مهم" onClick={() => edit(key, i, { bold: !l.bold })} data-quiet={l.bold ? undefined : ""} className="grid size-9 place-items-center rounded-control hover:bg-sunk">
                      <Star aria-hidden size={17} className={l.bold ? "fill-navy text-navy" : "text-control"} />
                    </button>
                    <button type="button" aria-label={`امسح السطر: ${l.text}`} title="امسح السطر" onClick={() => set(key, report[key].filter((_, n) => n !== i))} data-quiet="" className="grid size-9 place-items-center rounded-control text-control hover:bg-sunk hover:text-critical"><X aria-hidden size={17} /></button>
                  </div>
                </div>
              );
            })}
            {report[key].length === 0 && key !== "answers"
              ? <Text value="" label={title} placeholder={empty} onChange={(text) => set(key, [{ text, turns: [] }])} />
              : <button type="button" onClick={() => add(key)} className="flex h-9 items-center gap-1.5 rounded-control px-2 text-[14px] text-muted hover:bg-sunk"><Plus aria-hidden size={15} /> {key === "answers" ? "سؤال" : "سطر"}</button>}
          </div>
        </section>
      ))}

      <section aria-label="المتابعة" className="gap-x-4 border-t border-line px-5 py-3 sm:grid sm:grid-cols-[132px_1fr]">
        <h3 className="text-[15px] leading-9 font-semibold text-muted">المتابعة</h3>
        <div className="min-w-0">
          {report.follow_up && (
            <p className="px-2 leading-9">قلت: «{report.follow_up.said}» {report.follow_up.turns.length > 0 && <button type="button" onClick={() => onSource(report.follow_up!.turns)} className="text-[14px] text-muted underline decoration-line decoration-[1.5px] underline-offset-4 hover:decoration-gold">من الكلام</button>}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-2 py-1">
            <input type="date" aria-label="تاريخ المتابعة" dir="ltr" value={followUp ?? ""} min={addDays(today, 1)} max={addDays(today, 800)}
              onChange={(e) => onFollowUp(e.target.value || null)} className="field min-h-11 w-44 px-3 py-1.5 text-[16px]" />
            {followUp
              ? <><p>{longDate(followUp)}{followUp > today && `، بعد ${spanText(today, followUp)}`}</p><button type="button" onClick={() => onFollowUp(null)} className="btn btn-quiet btn-sm">من غير متابعة</button></>
              : <p className="text-[15px] text-muted">من غير ميعاد متابعة.</p>}
          </div>
          {followUp && followUp > today && !worksOn(hours, followUp) && (
            <p role="status" className="px-2 pb-1 text-[15px] text-caution">مالكش مواعيد في اليوم ده. لو سبته كده، المريض هيختار يوم من مواعيدك.</p>
          )}
        </div>
      </section>
    </div>
  );
}

/** A line that looks like text until it is touched, and grows with what is in it. */
function Text({ value, label, placeholder, className = "", onChange, onEnter }: {
  value: string; label: string; placeholder: string; className?: string; onChange: (v: string) => void; onEnter?: () => void;
}) {
  return (
    <div className="grid">
      {/* The hidden copy gives the row its height, in browsers that can't size a textarea by its text. */}
      <span aria-hidden className={`invisible col-start-1 row-start-1 min-h-9 px-2 py-1 leading-7 [overflow-wrap:anywhere] whitespace-pre-wrap ${className}`}>{value || placeholder} </span>
      {/* Never dir="auto": a line that begins with a drug's Latin name would read back to front. */}
      <textarea rows={1} aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value.replace(/\n+/g, " "))}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); if (value.trim()) onEnter?.(); } }}
        className={`col-start-1 row-start-1 h-full resize-none overflow-hidden rounded-control bg-transparent px-2 py-1 leading-7 [overflow-wrap:anywhere] placeholder:text-[#61757e] hover:bg-paper focus:bg-paper focus:outline-2 focus:outline-offset-0 focus:outline-navy ${className}`} />
    </div>
  );
}
