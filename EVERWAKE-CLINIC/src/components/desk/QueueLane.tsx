"use client";

import { ChevronDown, Phone, Undo2 } from "lucide-react";
import { useState, useTransition, type ReactNode } from "react";
import { setStatus, type DeskStatus } from "@/app/desk/(app)/appointments/actions";
import { goBack, letIn, skip } from "@/app/desk/(app)/queue/actions";
import { startVisit } from "@/app/desk/(app)/visit/actions";
import { count, toArabicDigits } from "@/lib/arabic";
import type { Lane, Person } from "@/lib/desk-queue";
import { formatPhone } from "@/lib/phone";
import { messageFate } from "./words";

const MINUTES = ["دقيقة", "دقيقتين", "دقايق"] as const;
const PATIENTS = ["مريض", "مريضين", "مرضى"] as const;
/** The desk works on the next hour or so. Whoever is after that is folded away. */
const SHOWN = 6;

function summary({ line, late, inside, over, minutes }: Lane): string {
  const here = line.filter((p) => p.here).length;
  const done = over.filter((p) => !p.absent).length;
  if (!line.length && !inside) return done ? `خلص ${count(done, ["كشف", "كشفين", "كشوفات"])} النهارده.` : late.length ? "محدش وصل لسه." : "محدش عليه الدور.";
  if (!here && !inside && !done) return `${count(line.length, PATIENTS)} النهارده، أول ميعاد ${line[0]!.time}.`;
  const waiting = here === 0 ? "الاستقبال فاضي" : `${here === 1 ? "واحد" : here === 2 ? "اتنين" : toArabicDigits(here)} في الاستقبال`;
  return `${waiting}، والكشف بياخد حوالي ${count(minutes, MINUTES)}.`;
}

/** One doctor's line today: who is inside, who goes in next, and everyone after them. */
export function QueueLane({ lane, frontDesk, started = false }: {
  lane: Lane; frontDesk: boolean;
  /** The doctor already opened the consultation of whoever is inside. */
  started?: boolean;
}) {
  const { doctor, inside, line, late, over } = lane;
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (work: () => Promise<string | null>) => start(async () => setProblem(await work()));
  const mark = (id: string, status: DeskStatus) => run(() => setStatus(id, status));

  const next = line.find((p) => p.here);
  const cut = Math.max(SHOWN, line.findLastIndex((p) => p.here) + 1);
  const row = (p: Person) => {
    const hereAfter = line.slice(line.indexOf(p) + 1).some((x) => x.here);
    const pass = (
      <button type="button" disabled={pending} onClick={() => run(() => skip(p.id))} aria-label={`عدّي ${p.patient}`} className="btn btn-plain btn-sm">عدّيه</button>
    );
    return (
      <Row key={p.id} p={p} frontDesk={frontDesk}
        detail={[p.booked && `ميعاده ${p.booked}`, p.here ? `في الاستقبال ${p.since ?? ""}`.trim() : p.past && "لسه موصلش"].filter(Boolean).join("، ")}
        quick={p.here
          ? p === next && hereAfter && pass
          : frontDesk && <button type="button" disabled={pending} onClick={() => mark(p.id, "arrived")} aria-label={`${p.patient}: وصل`} className="btn btn-plain btn-sm">وصل</button>}>
        {p.here && p !== next && (
          frontDesk
            ? <button type="button" disabled={pending} onClick={() => run(() => letIn(doctor.id, inside?.id ?? null, p.id))} className="btn btn-plain btn-sm">دخّله دلوقتي</button>
            : <button type="button" disabled={pending} onClick={() => run(() => startVisit(p.id))} className="btn btn-plain btn-sm">ابدأ معاه دلوقتي</button>
        )}
        {p.here && p !== next && hereAfter && pass}
        {frontDesk && p.here && <button type="button" disabled={pending} onClick={() => mark(p.id, "confirmed")} className="btn btn-plain btn-sm">رجّعه: لسه موصلش</button>}
        {frontDesk && p.past && <button type="button" disabled={pending} onClick={() => mark(p.id, "no_show")} className="btn btn-plain btn-sm">{p.here ? "مشي من غير كشف" : "مجاش"}</button>}
      </Row>
    );
  };

  return (
    <section aria-labelledby={`l-${doctor.id}`} aria-busy={pending} className="overflow-hidden rounded-panel bg-white">
      <header className="px-4 pt-4 pb-3">
        <h2 id={`l-${doctor.id}`} className="text-[18px] font-bold">{doctor.name}</h2>
        <p className="text-[15px] text-muted">
          {summary(lane)}
        </p>
      </header>

      {(inside || next) && (
        <div className="bg-navy px-4 py-4 text-white">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 leading-snug">
              <span className="text-[15px] text-on-navy">{inside ? `جوه ${inside.since ?? "دلوقتي"}` : "مفيش حد جوه"}</span>
              {inside && <span className="mt-0.5 block text-[20px] font-bold [overflow-wrap:anywhere]">{inside.patient}</span>}
            </p>
            {lane.canGoBack && (
              <button type="button" disabled={pending} onClick={() => run(() => goBack(doctor.id, inside?.id ?? null))}
                className="btn btn-sm -me-2 shrink-0 px-2 text-on-navy"><Undo2 aria-hidden size={16} /> رجّع</button>
            )}
          </div>
          {lane.stopped && (
            <p className="mt-2 text-[15px] text-gold-bright">
              الدور واقف بقاله كتير، فالمرضى مش بيوصلهم وقت. {inside ? "لو الكشف خلص، دوس على اللي بعده." : "أول ما حد يدخل هيكمّل."}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!frontDesk && inside && (
              <button type="button" disabled={pending} onClick={() => run(() => startVisit(inside.id))} className="btn btn-gold flex-1 basis-40">{started ? "ارجع للكشف" : "ابدأ"}</button>
            )}
            {next && (
              <button type="button" disabled={pending} onClick={() => run(() => (frontDesk ? letIn(doctor.id, inside?.id ?? null, next.id) : startVisit(next.id)))}
                className={`btn min-w-0 flex-1 basis-40 ${!frontDesk && inside ? "border border-navy-line text-white" : "btn-gold"}`}>
                <span className="truncate">{frontDesk ? "دخّل" : "ابدأ مع"} <bdi>{next.patient}</bdi></span>
              </button>
            )}
            {inside && (frontDesk || !next) && (
              <button type="button" disabled={pending} onClick={() => run(() => letIn(doctor.id, inside.id, null))}
                className={`btn border border-navy-line text-white ${next ? "" : "flex-1"}`}>الكشف خلص</button>
            )}
          </div>
        </div>
      )}
      {!inside && !next && lane.canGoBack && (
        <div className="px-4 pb-3">
          <button type="button" disabled={pending} onClick={() => run(() => goBack(doctor.id, null))} className="btn btn-plain btn-sm">
            <Undo2 aria-hidden size={16} /> رجّع آخر خطوة
          </button>
        </div>
      )}
      {problem && <p role="alert" className="bg-critical-wash px-4 py-2.5 text-[15px] font-semibold text-critical">{problem}</p>}

      {line.length > 0 && (
        <ol>{(line.length > cut + 1 ? line.slice(0, cut) : line).map(row)}</ol>
      )}

      {line.length > cut + 1 && (
        <Fold label={`وبعدهم ${count(line.length - cut, PATIENTS)}، من ${line[cut]!.time}`}><ol>{line.slice(cut).map(row)}</ol></Fold>
      )}

      {late.length > 0 && (
        <>
          <h3 className="border-t border-line bg-caution-wash px-4 py-1.5 text-[15px] font-semibold text-caution">ميعادهم عدى وموصلوش</h3>
          <ul>
            {late.map((p) => (
              <Row key={p.id} p={p} frontDesk={frontDesk} detail=""
                quick={frontDesk && (
                  <>
                    <button type="button" disabled={pending} onClick={() => mark(p.id, "arrived")} aria-label={`${p.patient}: وصل`} className="btn btn-plain btn-sm">وصل</button>
                    <button type="button" disabled={pending} onClick={() => mark(p.id, "no_show")} aria-label={`${p.patient}: مجاش`} className="btn btn-quiet btn-sm">مجاش</button>
                  </>
                )} />
            ))}
          </ul>
        </>
      )}

      {over.length > 0 && (
        <Fold label={`اللي خلصوا النهارده، ${toArabicDigits(over.length)}`}>
          <ul className="px-4 pb-3 text-[15px]">
            {over.map((p) => (
              <li key={p.id} className="flex items-baseline gap-3 py-1">
                <span className="w-[62px] shrink-0 text-muted">{p.time}</span>
                <span dir="auto" className="min-w-0 truncate crossed">{p.patient}</span>
                {p.absent && <span className="ms-auto shrink-0 text-critical">مجاش</span>}
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </section>
  );
}

function Fold({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group border-t border-line">
      <summary className="flex min-h-12 list-none items-center justify-between px-4 text-[15px] text-muted hover:bg-gold-wash/60 [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown aria-hidden size={18} className="text-control transition-transform duration-150 group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}

function Row({ p, detail, quick, frontDesk, children }: { p: Person; detail: string; quick: ReactNode; frontDesk: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const details = `q-${p.id}`;
  const more = frontDesk || p.here;
  return (
    <li className="border-t border-line">
      <div className="relative grid min-h-16 grid-cols-[62px_1fr_auto] items-center gap-x-3 px-4 py-2.5 hover:bg-gold-wash/60">
        <span className={`whitespace-nowrap ${p.here ? "font-semibold" : "text-muted"}`}>{p.time}</span>
        <div className="min-w-0 leading-snug">
          {/* The name is the button; ::after stretches it over the whole line. */}
          {more ? (
            <button type="button" dir="auto" aria-expanded={open} aria-controls={details} onClick={() => setOpen(!open)}
              className={`block max-w-full truncate text-start after:absolute after:inset-0 ${p.here ? "font-semibold" : ""}`}>{p.patient}</button>
          ) : <p dir="auto" className="truncate rtl:text-right">{p.patient}</p>}
          {detail && <p className="text-[15px] text-muted">{detail}</p>}
        </div>
        <div className="relative flex items-center gap-1">{quick}</div>
      </div>
      {open && more && (
        <div id={details} className="space-y-3 bg-paper px-4 py-3.5">
          {frontDesk && p.told && (
            <div className="rounded-control bg-white px-3 py-2 text-[15px]">
              <p>{p.told.body}</p>
              <p className={`mt-1 text-[14px] ${messageFate(p.told.status, p.told.error).look}`}>{messageFate(p.told.status, p.told.error).text}</p>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {children}
            {frontDesk && p.phone && <a href={`tel:${p.phone}`} className="btn btn-plain btn-sm"><Phone aria-hidden size={16} /> <span dir="ltr">{formatPhone(p.phone)}</span></a>}
            {p.page && <a href={p.page} target="_blank" rel="noreferrer" className="btn btn-plain btn-sm">اللي المريض شايفه</a>}
          </div>
        </div>
      )}
    </li>
  );
}
