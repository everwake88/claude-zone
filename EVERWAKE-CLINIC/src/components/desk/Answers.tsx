"use client";

import { useState, useTransition } from "react";
import { saveAnswer, showAnswer } from "@/app/desk/(app)/settings/answers/actions";
import { toArabicDigits } from "@/lib/arabic";

export type Faq = { id: string; question: string; answer: string; active: boolean };
export type Service = { id: string; name: string; description: string | null; price: number | null; active: boolean };
type Entry = { kind: "faqs"; item: Faq | null } | { kind: "services"; item: Service | null };

/** One list the assistant reads from. Every line opens in its own place to be changed. */
export function Answers({ title, about, add, kind, items }: { title: string; about: string; add: string } & (
  { kind: "faqs"; items: Faq[] } | { kind: "services"; items: Service[] })) {
  const [adding, setAdding] = useState(false);
  return (
    <section aria-label={title}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div>
          <h2 className="text-[18px] font-bold">{title}</h2>
          <p className="text-muted">{about}</p>
        </div>
        {!adding && <button type="button" onClick={() => setAdding(true)} className="btn btn-plain btn-sm">{add}</button>}
      </div>
      <ul className="mt-3 overflow-hidden rounded-panel bg-white">
        {adding && <li className="p-4"><Fields entry={{ kind, item: null }} close={() => setAdding(false)} /></li>}
        {items.length === 0 && !adding && <li className="p-4 text-muted">لسه مفيش حاجة هنا، فالمساعد هيحوّل الأسئلة دي ليك.</li>}
        {items.map((item) => <Line key={item.id} entry={{ kind, item } as Entry & { item: Faq | Service }} />)}
      </ul>
    </section>
  );
}

function Line({ entry }: { entry: Entry & { item: Faq | Service } }) {
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [pending, start] = useTransition();
  const { kind, item } = entry;
  if (editing) return <li className="border-t border-line p-4 first:border-t-0"><Fields entry={entry} close={() => setEditing(false)} /></li>;
  const [name, text] = "question" in item ? [item.question, item.answer] : [item.name, item.description];
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 border-t border-line px-4 py-3 first:border-t-0">
      <div className={`min-w-0 flex-1 basis-64 ${item.active ? "" : "text-muted"}`}>
        <h3 className="font-semibold">
          {name}{"price" in item && <span className="font-normal">، {item.price === null ? "من غير سعر" : item.price === 0 ? "من غير رسوم" : `${toArabicDigits(item.price)} جنيه`}</span>}
        </h3>
        {text && <p className="max-w-prose text-[15px] whitespace-pre-line">{text}</p>}
        {!item.active && <p className="text-[15px] text-caution">متشالة، والمساعد مش بيقولها.</p>}
        {problem && <p role="alert" className="text-[15px] font-semibold text-critical">{problem}</p>}
      </div>
      <div className="flex gap-1">
        {item.active && <button type="button" onClick={() => setEditing(true)} aria-label={`عدّل ${name}`} className="btn btn-plain btn-sm">عدّل</button>}
        <button type="button" disabled={pending} aria-label={`${item.active ? "شيل" : "رجّع"} ${name}`} className={`btn btn-sm ${item.active ? "btn-quiet" : "btn-plain"}`}
          onClick={() => start(async () => setProblem((await showAnswer(kind, item.id, !item.active))?.problem))}>{item.active ? "شيلها" : "رجّعها"}</button>
      </div>
    </li>
  );
}

function Fields({ entry: { kind, item }, close }: { entry: Entry; close: () => void }) {
  const [problem, setProblem] = useState<string>();
  const [pending, start] = useTransition();
  const field = "field mt-1.5 text-[16px]";
  return (
    <form className="max-w-2xl space-y-4" onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      start(async () => {
        const result = await saveAnswer(kind, item?.id ?? null, data);
        if (result && "problem" in result) setProblem(result.problem); else close();
      });
    }}>
      {kind === "faqs" ? (
        <>
          <label className="block"><span className="font-semibold">السؤال</span>
            <input name="question" required autoFocus maxLength={300} defaultValue={item?.question} placeholder="بتاخدوا تأمين؟" className={field} /></label>
          <label className="block"><span className="font-semibold">الإجابة</span>
            <textarea name="answer" required rows={3} maxLength={1500} defaultValue={item?.answer} className={`${field} field-sizing-content min-h-24`} /></label>
        </>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
            <label className="block"><span className="font-semibold">الخدمة</span>
              <input name="name" required autoFocus maxLength={120} defaultValue={item?.name} placeholder="رسم قلب" className={field} /></label>
            <label className="block"><span className="font-semibold">السعر بالجنيه</span>
              <input name="price" inputMode="numeric" maxLength={9} defaultValue={item?.price == null ? "" : toArabicDigits(item.price)} className={field} /></label>
          </div>
          <label className="block"><span className="font-semibold">تفاصيل <span className="font-normal text-muted">لو فيه</span></span>
            <textarea name="description" rows={2} maxLength={500} defaultValue={item?.description ?? ""} className={`${field} field-sizing-content min-h-20`} /></label>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending} className="btn btn-gold">{pending ? "بنحفظ…" : "احفظ"}</button>
        <button type="button" onClick={close} className="btn btn-quiet">{item ? "سيبها زي ما هي" : "مش دلوقتي"}</button>
        {problem && <p role="alert" className="text-[15px] font-semibold text-critical">{problem}</p>}
      </div>
    </form>
  );
}
