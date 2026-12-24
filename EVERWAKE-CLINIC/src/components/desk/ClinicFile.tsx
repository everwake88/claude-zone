"use client";

import { Download, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { checkFile, saveFile, type FileResult } from "@/app/desk/(app)/settings/clinic/actions";
import { count, toArabicDigits } from "@/lib/arabic";
import type { Change } from "@/lib/clinic-file/changes";

const BOOKINGS = ["حجز", "حجزين", "حجوزات"] as const;
const LOST: FileResult = { at: "problems", problems: [{ tab: "", text: "الملف موصلش. لو عدّلت فيه بعد ما اخترته اختاره تاني، أو اتأكد من النت." }], more: 0 };

/** Down with the clinic's data in it, back up with the changes, and nothing is changed until they have been read. */
export function ClinicFile() {
  const [file, setFile] = useState<File>();
  const [result, setResult] = useState<FileResult>();
  const [busy, setBusy] = useState<"check" | "save">();
  const picker = useRef<HTMLInputElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => { if (result) answer.current?.focus(); }, [result]);

  const send = async (what: "check" | "save", from: File) => {
    setBusy(what);
    try {
      const form = new FormData();
      form.set("file", from);
      setResult(what === "save" && result?.at === "review" ? await saveFile(form, JSON.stringify(result.changes)) : await checkFile(form));
    } catch {
      setResult(LOST);
    }
    setBusy(undefined);
  };
  const review = result?.at === "review" ? result : null;

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <a href="/desk/settings/clinic/file" className="btn btn-plain"><Download aria-hidden size={18} /> نزّل الملف</a>
        <button type="button" disabled={Boolean(busy)} onClick={() => picker.current?.click()} className="btn btn-plain">
          <Upload aria-hidden size={18} /> {busy === "check" ? "بنقرا الملف…" : result ? "ارفعه تاني" : "ارفعه بعد ما تكتب فيه"}
        </button>
        <input ref={picker} type="file" className="sr-only" tabIndex={-1} aria-label="ملف بيانات العيادة" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = ""; // so that the same file, corrected, can be picked again
            if (picked) { setFile(picked); void send("check", picked); }
          }} />
        {file && result && <span className="min-w-0 truncate text-[15px] text-muted">{file.name}</span>}
      </div>

      <div ref={answer} tabIndex={-1} aria-live="polite" className="outline-none">
        {result?.at === "same" && <p className="mt-4 font-semibold">الملف زي البيانات اللي عندنا بالظبط، مفيش حاجة تتحفظ.</p>}
        {result?.at === "saved" && (
          <div className="mt-4 rounded-control bg-positive-wash px-4 py-3">
            <p className="font-semibold text-positive">اتحفظ. المرضى والمساعد شايفين البيانات الجديدة من دلوقتي.</p>
            <Calls calls={result.calls} />
          </div>
        )}
        {result?.at === "problems" && <Problems {...result} />}
        {review && (
          <div className="mt-5 border-t border-line pt-5">
            <h3 className="text-[18px] font-bold">{review.moved ? "فيه حاجة اتغيّرت وإنت بتراجع. بص عليها تاني" : "ده اللي هيتغيّر"}</h3>
            <div className="mt-3 space-y-5">{review.changes.map((c) => <Part key={c.tab} change={c} />)}</div>
            {review.calls.length > 0 && <div className="mt-5 rounded-control bg-caution-wash px-4 py-3"><Calls calls={review.calls} /></div>}
            <div className="mt-6 flex flex-wrap gap-2">
              <button type="button" disabled={Boolean(busy)} onClick={() => file && send("save", file)} className="btn btn-gold">{busy === "save" ? "بنحفظ…" : "احفظ التغييرات"}</button>
              <button type="button" disabled={Boolean(busy)} onClick={() => setResult(undefined)} className="btn btn-quiet">سيب كل حاجة زي ما هي</button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function Calls({ calls }: { calls: { doctor: string; n: number }[] }) {
  if (!calls.length) return null;
  return (
    <p>
      فيه حجوزات جاية برا المواعيد الجديدة: {calls.map((c) => `${count(c.n, BOOKINGS)} مع ${c.doctor}`).join("، ")}. هتفضل زي ما هي،
      فكلّموا المرضى يختاروا ميعاد تاني من <Link href="/desk/appointments" className="link font-semibold">المواعيد</Link>.
    </p>
  );
}

function Problems({ problems, more }: Extract<FileResult, { at: "problems" }>) {
  const tabs = [...new Set(problems.map((p) => p.tab))];
  if (tabs.length === 1 && tabs[0] === "") return <p className="mt-4 font-semibold text-critical">{problems[0]!.text}</p>;
  return (
    <div className="mt-5 border-t border-line pt-5">
      <h3 className="text-[18px] font-bold">صلّح دول في الملف وارفعه تاني</h3>
      <p className="text-muted">مفيش حاجة اتغيّرت لسه.</p>
      {tabs.map((tab) => (
        <section key={tab} aria-label={tab} className="mt-4">
          <h4 className="font-semibold">صفحة {tab}</h4>
          <ul className="mt-1">
            {problems.filter((p) => p.tab === tab).map((p, i) => (
              <li key={i} className="flex gap-3 border-t border-line py-2 first:border-t-0">
                <span className="w-16 shrink-0 text-muted">{p.row ? `سطر ${toArabicDigits(p.row)}` : ""}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{p.text}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {more > 0 && <p className="mt-3 text-muted">وفيه {toArabicDigits(more)} تاني، هيظهروا لما تصلّح دول.</p>}
    </div>
  );
}

/** Long lists are read as a number and opened on demand. */
function Names({ label, names, look }: { label: string; names: string[]; look: string }) {
  if (!names.length) return null;
  const shown = names.join("، ");
  return names.length > 12
    ? <details className="mt-1.5"><summary className={look}>{label}: {toArabicDigits(names.length)}</summary><p className="mt-1 text-muted">{shown}</p></details>
    : <p className="mt-1.5"><span className={look}>{label}:</span> {shown}</p>;
}

function Part({ change }: { change: Change }) {
  return (
    <section aria-label={change.tab}>
      <h4 className="font-semibold">{change.tab}</h4>
      <Names label="جديد" names={change.added} look="font-semibold text-positive" />
      <Names label="هيتشال" names={change.removed} look="font-semibold text-critical" />
      {change.changed.length > 0 && (
        <ul className="mt-1.5 rounded-control bg-paper px-4">
          {change.changed.map((item, i) => (
            <li key={i} className="border-t border-line py-2.5 first:border-t-0">
              <p className="font-semibold">{item.name}</p>
              <dl className="text-[15px]">
                {item.what.map((w) => (
                  <div key={w.field} className="flex flex-wrap gap-x-2">
                    <dt className="text-muted">{w.field}:</dt>
                    <dd className="min-w-0 [overflow-wrap:anywhere]"><del className="crossed">{w.was}</del> <ins className="ms-1 font-semibold no-underline">{w.now}</ins></dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
      {change.order && <Names label="الترتيب الجديد" names={change.order} look="font-semibold" />}
      <Names label="مش في الملف، وهيفضل زي ما هو" names={change.kept} look="text-muted" />
    </section>
  );
}
