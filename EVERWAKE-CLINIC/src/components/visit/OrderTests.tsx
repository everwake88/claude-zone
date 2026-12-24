"use client";

import { Search } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { orderTests } from "@/app/desk/(app)/visit/actions";
import { count, matchesQuery } from "@/lib/arabic";
import { testsNamed, turnaround } from "@/lib/lab";
import type { Visit } from "@/lib/visit/load";
import { LabLines } from "./PatientFile";

/** What became of the instructions on the patient's phone. */
const TOLD: Record<string, { text: string; look: string }> = {
  queued: { text: "تعليمات التحضير في الطريق للمريض على واتساب.", look: "text-muted" },
  sending: { text: "تعليمات التحضير في الطريق للمريض على واتساب.", look: "text-muted" },
  sent: { text: "تعليمات التحضير اتبعتت للمريض على واتساب.", look: "text-muted" },
  delivered: { text: "تعليمات التحضير وصلت للمريض على واتساب.", look: "text-positive" },
  read: { text: "المريض قرا تعليمات التحضير.", look: "text-positive" },
  mock: { text: "تجربة: تعليمات التحضير اتكتبت، ومتبعتتش على واتساب.", look: "text-muted" },
  failed: { text: "تعليمات التحضير موصلتش للمريض. قولهاله قبل ما يمشي.", look: "font-semibold text-critical" },
};
const TESTS = ["تحليل", "تحليلين", "تحاليل"] as const;

/** Asking the lab for tests without leaving the consultation; and then, where they have got to. */
export function OrderTests({ visit, named, picked, onPick }: { visit: Visit; named: string[]; picked: string[] | null; onPick: (tests: string[] | null) => void }) {
  const id = useId();
  const [find, setFind] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { order, tests } = visit;
  const have = order?.items.map((i) => i.test) ?? [];
  const drawn = new Set(order?.items.filter((i) => i.status !== "ordered").map((i) => i.test));
  const heard = order || !tests ? [] : testsNamed(named, tests);
  if (!order && !tests) return null;

  if (picked && tests) {
    // A test that was put away after it was ordered is still in this order, and still in the list.
    const all = [...tests, ...(order?.items ?? []).filter((i) => !tests.some((t) => t.id === i.test)).map((i) => ({ id: i.test, name: i.name, code: "", prep: i.prep, hours: 0 }))];
    const shown = all.filter((t) => !find.trim() || matchesQuery(`${t.name} ${t.code}`, find));
    const chosen = new Set(picked);
    const same = picked.length === have.length && picked.every((t) => have.includes(t));
    const send = () => start(async () => {
      const failed = await orderTests(visit.id, picked).catch(() => "الطلب متبعتش. اتأكد من النت وجرب تاني.");
      setProblem(failed);
      if (!failed) { onPick(null); setFind(""); }
    });
    return (
      <section aria-labelledby={id} className="rounded-panel bg-white p-5">
        <h2 id={id} className="text-[18px] font-bold">{order ? "غيّر التحاليل" : "اطلب تحاليل"}</h2>
        {heard.length > 0 && <p className="text-[15px] text-muted">اخترنالك اللي مكتوب في التقرير. راجعهم قبل ما تطلب.</p>}
        <div className="relative mt-3">
          <Search aria-hidden size={18} className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label="دوّر على تحليل" placeholder="اسم التحليل أو كوده" className="field min-h-11 ps-10 text-[16px]" />
        </div>
        <ul className="relative mt-3 max-h-[340px] overflow-y-auto rounded-control border border-line">
          {shown.map((t) => (
            <li key={t.id} className="border-t border-line first:border-t-0">
              <label className="flex items-start gap-3 px-3 py-2.5 has-checked:bg-gold-wash has-focus-visible:bg-gold-wash">
                <input type="checkbox" checked={chosen.has(t.id)} disabled={drawn.has(t.id)} className="mt-1 size-5 shrink-0"
                  onChange={(e) => onPick(e.target.checked ? [...picked, t.id] : picked.filter((p) => p !== t.id))} />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{t.name}</span> <span dir="ltr" className="text-[14px] text-muted">{t.code}</span>
                  <span className="block text-[15px] text-muted">{drawn.has(t.id) ? "عينته اتسحبت خلاص." : t.prep || "من غير تحضير."}</span>
                </span>
                {t.hours > 0 && <span className="shrink-0 text-[15px] text-muted">{turnaround(t.hours)}</span>}
              </label>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-4 text-muted">المعمل معندوش تحليل بالاسم ده.</li>}
        </ul>
        {problem && <p role="alert" className="mt-3 rounded-control bg-critical-wash px-3 py-2 font-semibold text-critical">{problem}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" disabled={pending || same || (!order && !picked.length)} onClick={send} className="btn btn-plain">
            {pending ? "بنبعت الطلب…" : order ? (picked.length ? "ابعت التغيير للمعمل" : "الغي الطلب كله") : picked.length ? `اطلب ${count(picked.length, TESTS)}` : "اختار تحليل"}
          </button>
          <button type="button" disabled={pending} onClick={() => { onPick(null); setFind(""); setProblem(null); }} className="btn btn-quiet">{order ? "سيبه زي ما هو" : "مش دلوقتي"}</button>
        </div>
      </section>
    );
  }

  const open = () => onPick(order ? have : heard.map((t) => t.id));
  const preparing = order?.items.some((i) => i.status === "ordered");
  const told = order?.told && preparing ? TOLD[order.told] : null;
  return (
    <section aria-labelledby={id} className="rounded-panel bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <h2 id={id} className="text-[18px] font-bold">تحاليل الزيارة دي</h2>
          {!order && <p className="text-muted">{heard.length ? `في التقرير: ${heard.map((t) => t.name).join("، ")}. لسه متطلبتش من المعمل.` : "الطلب بيظهر في المعمل على طول، والتعليمات بتوصل للمريض على واتساب."}</p>}
        </div>
        {tests && <button type="button" onClick={open} className="btn btn-plain btn-sm">{order ? "غيّر" : "اطلب تحاليل"}</button>}
      </div>
      {order && (
        <div className="mt-3">
          <LabLines items={order.items} prep />
          {told && <p className={`mt-3 border-t border-line pt-3 text-[15px] ${told.look}`}>{told.text}</p>}
        </div>
      )}
    </section>
  );
}
