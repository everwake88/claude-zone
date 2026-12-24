"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { saveDoctorPhone, saveMessageSettings, savePrices, type Saved } from "@/app/desk/(app)/settings/actions";
import { toWesternDigits } from "@/lib/arabic";
import { formatPhone, parseEgyptianMobile } from "@/lib/phone";

function Outcome({ state }: { state: Saved }) {
  if (!state) return null;
  return "ok" in state
    ? <p role="status" className="text-[15px] font-semibold text-positive">اتحفظ.</p>
    : <p role="alert" className="text-[15px] font-semibold text-critical">{state.problem}</p>;
}

/** What is on the form, and whether it is what was last saved. Not judged by the page's own data, which can arrive a moment out of date. */
function useSaving(action: (was: Saved, data: FormData) => Promise<Saved>, start: () => Record<string, string>) {
  const [values, setValues] = useState(start);
  const [kept, setKept] = useState(start);
  const [state, save, pending] = useActionState(async (was: Saved, sent: { data: FormData; values: Record<string, string> }): Promise<Saved> => {
    const result = await action(was, sent.data);
    if (result && "ok" in result) setKept(sent.values);
    return result;
  }, null);
  return {
    values, state, pending,
    saved: Object.keys(kept).every((k) => values[k] === kept[k]),
    set: (name: string, value: string) => setValues((v) => ({ ...v, [name]: value })),
    // By hand, not `action`: React would put the old choices back after saving.
    onSubmit: (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      startTransition(() => save({ data, values }));
    },
  };
}

export function ReminderSettings({ first, second, back, queue, morning, mornings }: {
  first: number; second: number; back: number; queue: boolean; morning: string; mornings: { value: string; label: string }[];
}) {
  const { values, set, state, pending, saved, onSubmit } = useSaving(saveMessageSettings, () => (
    { first: String(first), second: String(second), back: String(back), queue: queue ? "on" : "off", morning }));
  const select = (name: "first" | "second" | "back" | "queue" | "morning", label: string, options: { value: string; label: string }[]) => (
    <label className="block">
      <span className="font-semibold">{label}</span>
      <select name={name} value={values[name]} onChange={(e) => set(name, e.target.value)} className="field mt-1.5">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  return (
    <form className="space-y-4" onSubmit={onSubmit}>
      {select("first", "التذكير الأول للمريض", [
        { value: "24", label: "قبل الميعاد بيوم" }, { value: "48", label: "قبل الميعاد بيومين" }, { value: "0", label: "من غير" }])}
      {select("second", "التذكير الأخير", [
        { value: "1", label: "قبل الميعاد بساعة" }, { value: "2", label: "قبل الميعاد بساعتين" },
        { value: "3", label: "قبل الميعاد بـ٣ ساعات" }, { value: "0", label: "من غير" }])}
      {select("back", "المتابعة اللي الدكتور حدد يومها", [
        { value: "1", label: "نفكّر المريض قبلها بيوم" }, { value: "2", label: "نفكّر المريض قبلها بيومين" }, { value: "3", label: "نفكّر المريض قبلها بـ٣ أيام" },
        { value: "7", label: "نفكّر المريض قبلها بأسبوع" }, { value: "0", label: "من غير" }])}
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

type Price = { id: string; name: string; fee: number; followUp: number | null };

/** What each doctor charges. The owner's income is counted from these, so they live beside each other. */
export function PriceSettings({ doctors, days }: { doctors: Price[]; days: number }) {
  const { values, set, state, pending, saved, onSubmit } = useSaving(savePrices, () => ({
    days: String(days), ...Object.fromEntries(doctors.flatMap((d) => [[`fee-${d.id}`, String(d.fee)], [`back-${d.id}`, d.followUp === null ? "" : String(d.followUp)]])),
  }));
  const input = (name: string, label: string, placeholder?: string) => (
    <input name={name} aria-label={label} placeholder={placeholder} inputMode="numeric" maxLength={5} autoComplete="off" value={values[name]}
      onChange={(e) => set(name, toWesternDigits(e.target.value))} className="field min-h-11 w-full px-2.5 py-1.5 text-center placeholder:text-[14px]" />
  );
  return (
    <form onSubmit={onSubmit}>
      <table className="w-full">
        <thead className="text-[15px] text-muted">
          <tr>
            <th scope="col" className="pb-2 text-start font-normal">بالجنيه</th>
            <th scope="col" className="w-23 pb-2 font-normal sm:w-27">الكشف</th>
            <th scope="col" className="w-23 pb-2 font-normal sm:w-27">المتابعة</th>
          </tr>
        </thead>
        <tbody>
          {doctors.map((d) => (
            <tr key={d.id} className="border-t border-line">
              <th scope="row" className="py-2 pe-2 text-start leading-snug font-semibold">{d.name}<input type="hidden" name="doctor" value={d.id} /></th>
              <td className="px-1 py-2">{input(`fee-${d.id}`, `سعر الكشف، ${d.name}`)}</td>
              <td className="py-2 ps-1">{input(`back-${d.id}`, `سعر المتابعة، ${d.name}`, "زي الكشف")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="mt-3 block border-t border-line pt-4">
        <span className="font-semibold">سعر المتابعة بيتحسب</span>
        <select name="days" value={values.days} onChange={(e) => set("days", e.target.value)} className="field mt-1.5">
          <option value="7">لحد أسبوع من الكشف</option>
          <option value="14">لحد أسبوعين من الكشف</option>
          <option value="30">لحد شهر من الكشف</option>
          <option value="0">في أي وقت</option>
        </select>
      </label>
      <div className="mt-4 flex min-h-11 flex-wrap items-center gap-3">
        <button type="submit" disabled={pending || saved} className="btn btn-plain">{pending ? "بنحفظ…" : "احفظ الأسعار"}</button>
        {(saved ? !pending : state && "problem" in state) && <Outcome state={state} />}
      </div>
    </form>
  );
}

export function DoctorPhone({ profile, name, phone }: { profile: string; name: string; phone: string | null }) {
  const [typed, setTyped] = useState(phone ? formatPhone(phone) : "");
  const number = parseEgyptianMobile(typed);
  const [kept, setKept] = useState(phone);
  const same = number === kept && (number !== null || !typed.trim());
  const [state, save, pending] = useActionState(async (): Promise<Saved> => {
    const result = await saveDoctorPhone(profile, typed);
    if (result && "ok" in result) {
      setTyped(number ? formatPhone(number) : "");
      setKept(number);
    }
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
