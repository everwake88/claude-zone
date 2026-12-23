"use client";

import { FileUp, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { saveResult, uploadTicket } from "@/app/desk/(app)/lab/actions";
import { flagOf, type Flag, type LabItemFull, type Value } from "@/lib/lab";
import { browserClient } from "@/lib/supabase/browser";
import { FLAG } from "./Values";

const LIMIT = 10 * 1024 * 1024; // the store refuses more
type Row = { label: string; value: string; unit: string; range: string; flag: "" | Flag; /** A line of this test's own: its name isn't typed again. */ own: boolean };
const row = (v: Partial<Value>, own = false): Row => ({ label: v.label ?? "", value: v.value ?? "", unit: v.unit ?? "", range: v.range ?? "", flag: v.flag ?? "", own });

/** What was already typed; and the test's own lines, so that only the numbers are left to type. */
function start(item: LabItemFull): Row[] {
  const typed = item.values.items ?? [];
  const own = item.fields.map((f) => row({ ...f, value: "", ...typed.find((v) => (v.label ?? "") === f.label) }, true));
  const more = typed.filter((v) => !item.fields.some((f) => f.label === (v.label ?? ""))).map((v) => row(v));
  return own.length + more.length ? [...own, ...more] : [row({})];
}

/** Typing one test's result, or attaching the machine's own PDF. */
export function ResultForm({ order, item, main, sendLabel, onDone, onCancel }: {
  order: string; item: LabItemFull; main: boolean; sendLabel: string; onDone: () => void; onCancel?: () => void;
}) {
  const [rows, setRows] = useState(() => start(item));
  const [file, setFile] = useState<{ path: string; name: string } | null>(item.file ? { path: item.file, name: "ملف النتيجة" } : null);
  const [busy, setBusy] = useState<"file" | "draft" | "send" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!dirty) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [dirty]);

  const change = (at: number, part: Partial<Row>) => {
    setDirty(true);
    setSaved(false);
    setRows((all) => all.map((r, i) => {
      if (i !== at) return r;
      const next = { ...r, ...part };
      // The mark follows the number and its range, until the lab sets it by hand.
      return "value" in part || "range" in part ? { ...next, flag: flagOf(next.value, next.range) ?? "" } : next;
    }));
  };
  /** Enter goes to the next number, as on the machine's own keypad. */
  const next = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const all = [...form.current!.querySelectorAll<HTMLElement>("[data-value], [data-send]")];
    all[all.indexOf(e.currentTarget) + 1]?.focus();
  };

  async function upload(picked: File | undefined) {
    if (!picked) return;
    setProblem(null);
    if (picked.type !== "application/pdf") return setProblem("الملف لازم يكون PDF.");
    if (picked.size > LIMIT) return setProblem("الملف أكبر من ١٠ ميجا. صغّره وجرب تاني.");
    setBusy("file");
    const ticket = await uploadTicket(order, item.id).catch(() => null);
    const { error } = ticket
      ? await browserClient().storage.from("lab-results").uploadToSignedUrl(ticket.path, ticket.token, picked, { contentType: "application/pdf" })
      : { error: true };
    setBusy(null);
    if (error || !ticket) return setProblem("الملف مترفعش. اتأكد من النت وجرب تاني.");
    setFile({ path: ticket.path, name: picked.name });
    setDirty(true);
    setSaved(false);
  }

  async function save(send: boolean) {
    setBusy(send ? "send" : "draft");
    const failed = await saveResult(order, item.id, rows.map((r) => ({ label: r.label, value: r.value, unit: r.unit, range: r.range, ...(r.flag && { flag: r.flag }) })), file?.path ?? null, send).catch(() => "متمش. اتأكد من النت وجرب تاني.");
    setProblem(failed);
    setBusy(null);
    if (failed) return;
    setDirty(false);
    setSaved(!send);
    if (send) onDone();
  }

  const several = rows.length > 1 || rows[0]?.label !== "" || !rows[0]?.own;
  return (
    <form ref={form} onSubmit={(e) => { e.preventDefault(); void save(true); }} aria-label={`نتيجة ${item.name}`}>
      <div className="hidden gap-2 pb-1 text-[14px] text-muted sm:grid sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,.8fr)_minmax(0,1fr)_104px_32px]" aria-hidden>
        <span>{several ? "البند" : ""}</span><span>القيمة</span><span>الوحدة</span><span>الطبيعي</span><span>العلامة</span>
      </div>
      <ul className="space-y-2 max-sm:divide-y max-sm:divide-line">
        {rows.map((r, i) => {
          const about = r.label || item.name;
          return (
            <li key={i} className="grid grid-cols-2 items-center gap-2 max-sm:py-3 max-sm:first:pt-0 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,.8fr)_minmax(0,1fr)_104px_32px]">
              {r.own
                ? <span className="font-semibold max-sm:col-span-2">{r.label || item.name}</span>
                : <input value={r.label} onChange={(e) => change(i, { label: e.target.value })} aria-label="اسم البند" placeholder="البند" maxLength={80} dir="auto" className="field min-h-11 px-3 py-1.5 text-[16px] max-sm:col-span-2" />}
              <input data-value value={r.value} onChange={(e) => change(i, { value: e.target.value })} onKeyDown={next} aria-label={`قيمة ${about}`} placeholder="القيمة" maxLength={200} dir="ltr" autoComplete="off" enterKeyHint="next"
                className={`field min-h-11 px-3 py-1.5 text-[16px] font-semibold ${r.flag ? "text-critical" : ""}`} />
              <input value={r.unit} onChange={(e) => change(i, { unit: e.target.value })} aria-label={`وحدة ${about}`} placeholder="الوحدة" maxLength={30} dir="ltr" autoComplete="off" className="field min-h-11 px-3 py-1.5 text-[16px]" />
              <input value={r.range} onChange={(e) => change(i, { range: e.target.value })} aria-label={`الطبيعي لـ ${about}`} placeholder="70-99" maxLength={60} dir="ltr" autoComplete="off" className="field min-h-11 px-3 py-1.5 text-[16px]" />
              <select value={r.flag} onChange={(e) => change(i, { flag: e.target.value as Row["flag"] })} aria-label={`علامة ${about}`} className={`field min-h-11 py-1.5 ps-3 pe-9 text-[16px] ${r.flag ? "font-semibold text-critical" : ""}`}>
                <option value="">عادي</option><option value="high">{FLAG.high}</option><option value="low">{FLAG.low}</option>
              </select>
              {!r.own && rows.length > 1 && (
                <button type="button" onClick={() => { setRows((all) => all.filter((_, at) => at !== i)); setDirty(true); }} aria-label={`شيل سطر ${about}`} className="btn btn-quiet btn-sm px-1.5 max-sm:col-span-2 max-sm:justify-self-start"><X aria-hidden size={17} /> <span className="sm:hidden">شيل السطر</span></button>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setRows((all) => [...all, row({})])} className="btn btn-quiet btn-sm"><Plus aria-hidden size={16} /> سطر كمان</button>
        {file ? (
          <span className="inline-flex max-w-full items-center gap-1 rounded-control bg-sunk ps-3 text-[15px]">
            <bdi className="truncate">{file.name}</bdi>
            <button type="button" onClick={() => { setFile(null); setDirty(true); setSaved(false); }} aria-label="شيل الملف" className="btn btn-quiet btn-sm px-2"><X aria-hidden size={16} /></button>
          </span>
        ) : (
          <label className="btn btn-quiet btn-sm focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-gold">
            <FileUp aria-hidden size={16} /> {busy === "file" ? "بيترفع…" : "ارفع ملف PDF"}
            <input type="file" accept="application/pdf,.pdf" disabled={busy !== null} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} className="sr-only" />
          </label>
        )}
      </div>

      {problem && <p role="alert" className="mt-3 rounded-control bg-critical-wash px-3 py-2 text-[15px] font-semibold text-critical">{problem}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="submit" data-send disabled={busy !== null} className={`btn ${main ? "btn-gold" : "btn-plain"}`}>{busy === "send" ? "بنبعتها…" : sendLabel}</button>
        {onCancel
          ? <button type="button" disabled={busy !== null} onClick={onCancel} className="btn btn-quiet">سيبها زي ما هي</button>
          : <button type="button" disabled={busy !== null} onClick={() => save(false)} className="btn btn-quiet">{busy === "draft" ? "بنحفظ…" : "احفظ وكمّل بعدين"}</button>}
        {saved && <p role="status" className="text-[15px] text-positive">اتحفظت.</p>}
      </div>
    </form>
  );
}
