"use client";

import { Mic, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDoctorChannel, type Say, type Word } from "@/lib/listen/channel";
import { MicError, openMicrophone, wakeAudio } from "@/lib/listen/microphone";
import type { ListenProblem } from "@/lib/listen/listener";
import { useListener } from "@/lib/listen/useListener";
import { PROBLEMS } from "./words";

type Visit = { id: string; patient: string };
const CLEAN = "clinic-mic-clean";

/**
 * The doctor's phone as the microphone (SPEC rule 8). One tap wakes it; from then on the desk starts
 * and stops it, patient after patient.
 */
export function MicPhone({ doctorId, open, expired }: { doctorId: string; open: Visit | null; expired: boolean }) {
  const [awake, setAwake] = useState(false);
  const [waking, setWaking] = useState(false);
  const [refused, setRefused] = useState<ListenProblem>();
  const [clean, setClean] = useState(false);
  const [device] = useState(() => crypto.randomUUID().slice(0, 8));
  const tell = useRef<Say>(() => {});
  const mic = useListener((visit, h) => tell.current({ kind: "heard", visit, ...h }));

  const listening = mic.visit !== null && mic.state !== "off";
  // The phone took a call for the microphone back: only a tap here opens it again.
  const needsTap = !awake || mic.problem === "tap";
  const state = listening ? mic.state : needsTap ? "asleep" : "ready";
  const problem = refused ?? (mic.state === "off" && mic.problem !== "not_active" ? mic.problem : undefined);
  const report = useCallback(() => tell.current({ kind: "mic", device, name: "phone", visit: listening ? mic.visit : null, state, problem }), [device, listening, mic.visit, state, problem]);

  const { say, joined } = useDoctorChannel(doctorId, (w: Word) => {
    if (w.kind === "who") report();
    if (w.kind === "mic" && w.device !== device && w.state === "starting" && w.visit === mic.visit) void mic.stop();
    if (w.kind !== "do") return;
    if (w.what === "start") { if (awake) void mic.start(w.visit, clean); else report(); }
    if (w.visit !== mic.visit) return;
    if (w.what === "pause") void mic.pause();
    if (w.what === "resume") void mic.resume();
    if (w.what === "stop") void mic.stop();
  });
  useEffect(() => { tell.current = say; });
  useEffect(() => {
    if (!joined) return;
    report();
    const beat = setInterval(report, 4000);
    return () => clearInterval(beat);
  }, [joined, report]);

  // The screen stays on while the page is in use: a locked phone hears nothing.
  useEffect(() => {
    if (!awake) return;
    let lock: WakeLockSentinel | undefined;
    const hold = () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      navigator.wakeLock.request("screen").then((l) => { lock = l; }, () => {});
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => { document.removeEventListener("visibilitychange", hold); void lock?.release(); };
  }, [awake]);
  // Coming straight from signing in, the address still holds the used code.
  useEffect(() => { if (location.pathname !== "/mic") history.replaceState(null, "", "/mic"); }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only this phone knows, and only after it opens
    setClean(localStorage.getItem(CLEAN) === "1");
  }, []);

  async function wake() {
    wakeAudio(); // inside the tap, or the phone refuses
    setRefused(undefined);
    setWaking(true);
    try {
      // Asks for the microphone once, so the desk can start it later without anyone touching the phone.
      (await openMicrophone({ sound() {}, lost() {}, muted() {} }, clean)).stop();
      setAwake(true);
      if (open) void mic.start(open.id, clean);
    } catch (e) {
      setRefused(e instanceof MicError ? e.reason : "unsupported");
    }
    setWaking(false);
  }

  const [title, text] = needsTap
    ? [open ? "الكشف شغال" : "موبايلك هو المايك", open ? `${open.patient} معاك دلوقتي. شغّل المايك وحط الموبايل على المكتب بينكم.` : expired ? "الكود اللي اتمسح كان خلص وقته. شغّل المايك، وابدأ الكتابة من شاشة الكشف." : "شغّله مرة واحدة، وبعد كده الكتابة بتبدأ وتقف من شاشة الكشف."]
    : ({
        ready: ["المايك جاهز", "سيب الموبايل على المكتب، ودوس «ابدأ على موبايلك» من شاشة الكشف."],
        asleep: ["", ""], off: ["", ""],
        starting: ["بنشغّل المايك…", "ثانية واحدة."],
        listening: ["بيكتب دلوقتي", "حط الموبايل على المكتب بينكم، والكلام بيظهر على شاشة الكشف."],
        quiet: ["مفيش صوت واصل", "قرّب الموبايل منكم، واتأكد إن مفيش حاجة مغطية المايك."],
        paused: ["الكتابة واقفة", "محدش سامع دلوقتي. كمّل من هنا أو من شاشة الكشف."],
        interrupted: ["المايك مشغول", "مكالمة أو تطبيق تاني ماسكه. هنكمّل لوحدنا أول ما يفضى."],
        reconnecting: ["النت ضعيف", "بنوصّل تاني، وآخر كلام هيتكتب أول ما يرجع."],
      } as const)[state];
  const hot = state === "listening";

  return (
    <main className="flex min-h-dvh flex-col bg-navy px-6 pt-6 pb-8 text-[17px] text-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/everwake-lockup.svg" alt="Everwake" width={132} height={22} />
      <div className="my-auto py-10" role="status">
        <span aria-hidden className={`grid size-20 place-items-center rounded-full ${hot ? "bg-gold text-navy-deep" : "bg-navy-soft text-on-navy"}`}><Mic size={34} strokeWidth={1.8} /></span>
        <h1 className="mt-6 text-[30px] leading-tight font-bold">{title}</h1>
        <p className="mt-2 max-w-[34ch] text-on-navy">{text}</p>
        {problem && <p role="alert" className="mt-5 max-w-[38ch] rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{PROBLEMS[problem]}</p>}
      </div>

      <div className="space-y-3">
        {needsTap && <button type="button" disabled={waking} onClick={wake} className="btn btn-gold min-h-14 w-full text-[18px]">{waking ? "بنشغّل…" : "شغّل المايك"}</button>}
        {!needsTap && (state === "paused" || state === "interrupted") && (
          <button type="button" onClick={() => { wakeAudio(); void mic.resume(); }} className="btn btn-gold min-h-14 w-full text-[18px]"><Play aria-hidden size={18} className="rtl:-scale-x-100" /> كمّل</button>
        )}
        {(state === "listening" || state === "quiet") && (
          <button type="button" onClick={() => void mic.pause()} className="btn min-h-14 w-full border border-navy-line text-[18px]"><Pause aria-hidden size={18} /> وقّف شوية</button>
        )}
        {(needsTap || state === "ready") && (
          <label className="flex min-h-11 items-center gap-3 text-[15px] text-on-navy">
            <input type="checkbox" checked={clean} className="size-5 accent-gold" onChange={(e) => { setClean(e.target.checked); localStorage.setItem(CLEAN, e.target.checked ? "1" : "0"); }} />
            الأوضة فيها دوشة (مروحة أو تكييف)
          </label>
        )}
        <p className="border-t border-navy-line pt-4 text-[15px] text-on-navy">مفيش صوت بيتسجل. الكلام بيتكتب بس.</p>
      </div>
    </main>
  );
}
