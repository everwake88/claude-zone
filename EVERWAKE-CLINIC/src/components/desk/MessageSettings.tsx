"use client";

import { startTransition, useActionState, useState } from "react";
import { saveDoctorPhone, saveMessageSettings, type Saved } from "@/app/desk/(app)/settings/actions";
import { formatPhone, parseEgyptianMobile } from "@/lib/phone";

function Outcome({ state }: { state: Saved }) {
  if (!state) return null;
  return "ok" in state
    ? <p role="status" className="text-[15px] font-semibold text-positive">اتحفظ.</p>
    : <p role="alert" className="text-[15px] font-semibold text-critical">{state.problem}</p>;
}

export function ReminderSettings({ first, second, queue, morning, mornings }: {
  first: number; second: number; queue: boolean; morning: string; mornings: { value: string; label: string }[];
}) {
  const current = { first: String(first), second: String(second), queue: queue ? "on" : "off", morning };
  const [values, setValues] = useState(current);
  const [state, save, pending] = useActionState(saveMessageSettings, null);
  const saved = (Object.keys(current) as (keyof typeof current)[]).every((k) => values[k] === current[k]);
  const select = (name: keyof typeof values, label: string, options: { value: string; label: string }[]) => (
    <label className="block">
      <span className="font-semibold">{label}</span>
      <select name={name} value={values[name]} onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))} className="field mt-1.5">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  return (
    // By hand, not `action`: React would put the old choices back after saving.
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      startTransition(() => save(data));
    }}>
      {select("first", "التذكير الأول للمريض", [
        { value: "24", label: "قبل الميعاد بيوم" }, { value: "48", label: "قبل الميعاد بيومين" }, { value: "0", label: "من غير" }])}
      {select("second", "التذكير الأخير", [
        { value: "1", label: "قبل الميعاد بساعة" }, { value: "2", label: "قبل الميعاد بساعتين" },
        { value: "3", label: "قبل الميعاد بـ٣ ساعات" }, { value: "0", label: "من غير" }])}
      {select("queue", "يوم الكشف، قدامه كام واحد", [
        { value: "on", label: "يوصله كل ما دوره يقرب" }, { value: "off", label: "من غير" }])}
      {select("morning", "جدول اليوم يوصل للدكاترة الساعة", mornings)}
      <div className="flex min-h-11 flex-wrap items-center gap-3">
        <button type="submit" disabled={pending || saved} className="btn btn-gold">{pending ? "بنحفظ…" : "احفظ"}</button>
        {saved && !pending && <Outcome state={state} />}
        {!saved && state && "problem" in state && <Outcome state={state} />}
      </div>
    </form>
  );
}

export function DoctorPhone({ profile, name, phone }: { profile: string; name: string; phone: string | null }) {
  const [typed, setTyped] = useState(phone ? formatPhone(phone) : "");
  const number = parseEgyptianMobile(typed);
  const same = number === phone && (number !== null || !typed.trim());
  const [state, save, pending] = useActionState(async (): Promise<Saved> => {
    const result = await saveDoctorPhone(profile, typed);
    if (result && "ok" in result) setTyped(number ? formatPhone(number) : "");
    return result;
  }, null);
  return (
    <form className="border-t border-line py-3 first:border-t-0" onSubmit={(e) => { e.preventDefault(); startTransition(save); }}>
      <label htmlFor={`p-${profile}`} className="font-semibold">{name}</label>
      <div className="mt-1.5 flex flex-wrap gap-2">
        <input id={`p-${profile}`} type="tel" inputMode="tel" dir="ltr" autoComplete="off" maxLength={20} value={typed}
          aria-invalid={(state && "problem" in state) || undefined} aria-describedby={`s-${profile}`}
          onChange={(e) => setTyped(e.target.value)} placeholder="01x xxxx xxxx" className="field min-h-11 min-w-0 flex-1 basis-44 text-start" />
        <button type="submit" disabled={pending || same} className="btn btn-plain">{pending ? "بنحفظ…" : "احفظ"}</button>
      </div>
      <div id={`s-${profile}`}>
        {state && ("problem" in state || same) ? <div className="mt-1"><Outcome state={state} /></div> : null}
      </div>
    </form>
  );
}
