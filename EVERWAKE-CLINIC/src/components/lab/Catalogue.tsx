"use client";

import { Plus, X } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { saveTest, showTest, type TestInput } from "@/app/desk/(app)/tests/actions";
import { toArabicDigits } from "@/lib/arabic";
import { turnaround, type Field } from "@/lib/lab";
import { StepButton } from "./StepButton";

export type Test = { id: string; name: string; code: string; price: number; prep_instructions: string | null; turnaround_hours: number; sensitive: boolean; active: boolean; fields: Field[] };

/** What the lab does. The owner and the lab doctor change it here; everyone else reads it. */
export function Catalogue({ tests, edits }: { tests: Test[]; edits: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      <div className="flex max-w-5xl flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-[26px] font-bold">تحاليل المعمل</h1>
          <p className="text-muted">السعر، والتحضير، والنتيجة بتطلع بعد قد إيه.</p>
        </div>
        {edits && open !== "new" && <button type="button" onClick={() => setOpen("new")} className={`btn ${open ? "btn-plain" : "btn-gold"}`}><Plus aria-hidden size={19} /> تحليل جديد</button>}
      </div>
      {open === "new" && <div className="mt-6 max-w-5xl rounded-panel bg-white p-4 sm:p-5"><h2 className="mb-4 text-[18px] font-bold">تحليل جديد</h2><Form test={null} close={close} /></div>}
      {tests.length === 0 ? <p className="mt-6 rounded-panel bg-white p-6 text-muted">مفيش تحاليل متسجلة لسه.</p> : (
        <ul className="mt-6 max-w-5xl overflow-hidden rounded-panel bg-white">
          {tests.map((t) => (
            <li key={t.id} className="border-t border-line px-4 py-3 first:border-t-0">
              {open === t.id ? <div className="py-2"><h2 className="mb-4 text-[18px] font-bold">{t.name}</h2><Form test={t} close={close} /></div> : (
                <div className={`grid gap-x-5 gap-y-0.5 md:items-baseline ${edits ? "md:grid-cols-[1.3fr_1.6fr_92px_96px_auto]" : "md:grid-cols-[1.3fr_1.6fr_92px_96px]"}`}>
                  <h2 className={`min-w-0 text-[16px] font-semibold ${t.active ? "" : "text-muted"}`}>
                    {t.name} <span dir="ltr" className="text-[14px] font-normal text-muted">{t.code}</span>
                    {t.sensitive && <span className="block text-[14px] font-normal text-caution">النتيجة بتتسلم في المعمل بس</span>}
                    {!t.active && <span className="block text-[14px] font-normal text-caution">متشال، والدكاترة مش بيشوفوه</span>}
                  </h2>
                  <p className="text-[15px] text-muted">{t.prep_instructions || "من غير تحضير."}</p>
                  <p className="text-[15px]"><span className="text-muted">بعد </span>{turnaround(t.turnaround_hours)}</p>
                  <p className="font-semibold whitespace-nowrap">{toArabicDigits(t.price)} جنيه</p>
                  {edits && (
                    <div className="flex flex-wrap gap-1 max-md:mt-2">
                      <button type="button" onClick={() => setOpen(t.id)} aria-label={`عدّل ${t.name}`} className="btn btn-plain btn-sm">عدّل</button>
                      <StepButton run={showTest.bind(null, t.id, !t.active)} busy="ثانية…" label={`${t.active ? "شيل" : "رجّع"} ${t.name}`} className={`btn btn-sm ${t.active ? "btn-quiet" : "btn-plain"}`}>{t.active ? "شيله" : "رجّعه"}</StepButton>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Form({ test, close }: { test: Test | null; close: () => void }) {
  const id = useId();
  const [t, setT] = useState<TestInput>({
    name: test?.name ?? "", code: test?.code ?? "", price: test ? String(test.price) : "", hours: test ? String(test.turnaround_hours) : "",
    prep: test?.prep_instructions ?? "", sensitive: test?.sensitive ?? false, fields: test?.fields.length ? test.fields : [{ label: "", unit: "", range: "" }],
  });
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const line = (at: number, part: Partial<Field>) => setT({ ...t, fields: t.fields.map((f, i) => (i === at ? { ...f, ...part } : f)) });
  const input = (key: "name" | "code" | "price" | "hours", label: string, extra: React.ComponentProps<"input"> = {}) => (
    <div>
      <label htmlFor={`${id}-${key}`} className="font-semibold">{label}</label>
      <input id={`${id}-${key}`} value={t[key]} onChange={(e) => setT({ ...t, [key]: e.target.value })} autoComplete="off" className="field mt-1 min-h-11 text-[16px]" {...extra} />
    </div>
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); start(async () => { const failed = await saveTest(test?.id ?? null, t).catch(() => "متحفظش. اتأكد من النت وجرب تاني."); setProblem(failed); if (!failed) close(); }); }}>
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr] lg:grid-cols-[2fr_1fr_1fr_1fr]">
        {input("name", "اسم التحليل", { maxLength: 80, autoFocus: true })}
        {input("code", "الكود", { dir: "ltr", maxLength: 20, placeholder: "CBC" })}
        {input("price", "السعر بالجنيه", { inputMode: "numeric", maxLength: 6 })}
        {input("hours", "النتيجة بعد كام ساعة", { inputMode: "numeric", maxLength: 4 })}
      </div>
      <div className="mt-4">
        <label htmlFor={`${id}-prep`} className="font-semibold">التحضير</label>
        <p id={`${id}-prep-about`} className="text-[15px] text-muted">بيوصل للمريض على واتساب زي ما هو مكتوب هنا. سيبه فاضي لو مفيش تحضير.</p>
        <textarea id={`${id}-prep`} aria-describedby={`${id}-prep-about`} value={t.prep} onChange={(e) => setT({ ...t, prep: e.target.value })} rows={2} maxLength={200} className="field mt-1 text-[16px]" />
      </div>
      <fieldset className="mt-4">
        <legend className="font-semibold">سطور النتيجة</legend>
        <p className="text-[15px] text-muted">بتطلع جاهزة وقت كتابة النتيجة، والمعمل يكتب الأرقام بس. لو التحليل رقم واحد، سيب اسم البند فاضي.</p>
        <ul className="mt-2 space-y-2">
          {t.fields.map((f, i) => (
            <li key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_40px]">
              <input value={f.label} onChange={(e) => line(i, { label: e.target.value })} aria-label={`اسم البند ${toArabicDigits(i + 1)}`} placeholder="البند" maxLength={80} dir="auto" className="field min-h-11 px-3 py-1.5 text-[16px] max-sm:col-span-2" />
              <input value={f.unit ?? ""} onChange={(e) => line(i, { unit: e.target.value })} aria-label={`وحدة البند ${toArabicDigits(i + 1)}`} placeholder="mg/dL" maxLength={30} dir="ltr" className="field min-h-11 px-3 py-1.5 text-[16px]" />
              <input value={f.range ?? ""} onChange={(e) => line(i, { range: e.target.value })} aria-label={`الطبيعي للبند ${toArabicDigits(i + 1)}`} placeholder="70-99" maxLength={60} dir="ltr" className="field min-h-11 px-3 py-1.5 text-[16px]" />
              <button type="button" onClick={() => setT({ ...t, fields: t.fields.filter((_, at) => at !== i) })} aria-label={`شيل البند ${toArabicDigits(i + 1)}`} className="btn btn-quiet px-2 max-sm:col-span-2 max-sm:justify-self-start"><X aria-hidden size={17} /> <span className="sm:hidden">شيل البند</span></button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setT({ ...t, fields: [...t.fields, { label: "", unit: "", range: "" }] })} className="btn btn-quiet btn-sm mt-2"><Plus aria-hidden size={16} /> بند كمان</button>
      </fieldset>
      <label className="mt-4 flex items-start gap-3">
        <input type="checkbox" checked={t.sensitive} onChange={(e) => setT({ ...t, sensitive: e.target.checked })} className="mt-1 size-5" />
        <span><span className="font-semibold">تحليل حساس.</span> <span className="text-muted">نتيجته بتتسلم في المعمل بس، واسمه مبيتكتبش في أي رسالة.</span></span>
      </label>
      {problem && <p role="alert" className="mt-4 rounded-control bg-critical-wash px-3 py-2 font-semibold text-critical">{problem}</p>}
      <div className="mt-4 flex gap-2">
        <button disabled={pending} className="btn btn-gold">{pending ? "بنحفظ…" : "احفظ"}</button>
        <button type="button" disabled={pending} onClick={close} className="btn btn-quiet">إلغاء</button>
      </div>
    </form>
  );
}
