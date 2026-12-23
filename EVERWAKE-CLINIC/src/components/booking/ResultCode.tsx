"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { askForCode, askForNewLink, openWithCode, type Answer } from "@/app/c/[clinic]/r/[token]/actions";
import { toWesternDigits } from "@/lib/arabic";

const failed = (): Answer => ({ problem: "متمش. اتأكد من النت وجرب تاني." });

/** Six digits, sent to the patient's own number, open their result on this phone. */
export function ResultCode({ clinic, token, waiting }: { clinic: string; token: string; waiting: boolean }) {
  const [sent, setSent] = useState(waiting);
  const [again, setAgain] = useState(0); // seconds until another one may be asked for
  const [code, setCode] = useState("");
  const [answer, setAnswer] = useState<Answer>({});
  const [busy, setBusy] = useState<"ask" | "open" | null>(null);
  const [, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (again <= 0) return;
    const timer = setTimeout(() => setAgain(again - 1), 1000);
    return () => clearTimeout(timer);
  }, [again]);

  const ask = () => { setBusy("ask"); start(async () => {
    const said = await askForCode(clinic, token).catch(failed);
    setBusy(null);
    setAnswer(said);
    if (!said.ok) return;
    setSent(true);
    setAgain(60);
    setCode("");
    input.current?.focus();
  }); };
  const open = (typed: string) => { setBusy("open"); start(async () => {
    const said = await openWithCode(clinic, token, typed).catch(failed);
    setBusy(null);
    if (said.ok) return; // the page comes back with the result in it
    setAnswer((a) => ({ ...said, shown: a.shown }));
    input.current?.select();
  }); };

  if (!sent) {
    return (
      <div className="mt-6">
        <button type="button" disabled={busy !== null} onClick={ask} className="btn btn-gold min-h-13 w-full">{busy ? "بنبعت الكود…" : "ابعتلي الكود"}</button>
        {answer.problem && <Problem text={answer.problem} />}
      </div>
    );
  }
  return (
    <form className="mt-6" onSubmit={(e) => { e.preventDefault(); open(code); }}>
      <label htmlFor="code" className="font-semibold">الكود اللي وصلك</label>
      <input ref={input} id="code" value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} dir="ltr" autoFocus aria-invalid={Boolean(answer.problem)}
        onChange={(e) => {
          const typed = toWesternDigits(e.target.value).replace(/\D/g, "").slice(0, 6);
          setCode(typed);
          if (typed.length === 6 && typed !== code && busy === null) open(typed);
        }}
        className="field mt-1.5 min-h-16 text-center text-[28px] font-semibold tracking-[0.3em]" />
      {answer.shown && <p className="mt-3 rounded-control bg-sunk px-4 py-3">مريض تجريبي، فالكود بيظهر هنا بدل واتساب: <bdi dir="ltr" className="font-semibold">{answer.shown}</bdi></p>}
      {answer.problem && <Problem text={answer.problem} />}
      <button disabled={busy !== null || code.length !== 6} className="btn btn-gold mt-4 min-h-13 w-full">{busy === "open" ? "بنفتحها…" : "افتح النتيجة"}</button>
      {again > 0
        ? <p className="mt-4 text-center text-muted">الكود اتبعت. لو موصلش بعد دقيقة، تقدر تطلب غيره من هنا.</p>
        : <button type="button" disabled={busy !== null} onClick={ask} className="btn btn-quiet mt-2 w-full">{busy === "ask" ? "بنبعت كود جديد…" : "موصلش؟ ابعتلي كود جديد"}</button>}
    </form>
  );
}

export function NewLink({ clinic, token }: { clinic: string; token: string }) {
  const [answer, setAnswer] = useState<Answer>({});
  const [pending, start] = useTransition();
  if (answer.ok) {
    return (
      <div role="status" className="mt-6 rounded-panel bg-white p-5">
        <p className="font-semibold">بعتنالك لينك جديد على واتساب.</p>
        {answer.shown && <p className="mt-1 text-muted">مريض تجريبي، فاللينك هنا بدل واتساب: <Link href={`/c/${clinic}/r/${answer.shown}`} className="link">افتحه</Link></p>}
      </div>
    );
  }
  return (
    <div className="mt-6">
      <button type="button" disabled={pending} onClick={() => start(async () => setAnswer(await askForNewLink(clinic, token).catch(failed)))} className="btn btn-gold min-h-13 w-full">{pending ? "بنبعته…" : "ابعتلي لينك جديد"}</button>
      {answer.problem && <Problem text={answer.problem} />}
    </div>
  );
}

const Problem = ({ text }: { text: string }) => <p role="alert" className="mt-3 rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{text}</p>;
