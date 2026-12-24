"use client";

import { Pause, Play, Smartphone, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { discardWords, endVisit, resumeVisit, saveReport, saveVoices } from "@/app/desk/(app)/visit/actions";
import { useDoctorChannel, type Say, type Word } from "@/lib/listen/channel";
import type { Heard, ListenProblem, ListenState } from "@/lib/listen/listener";
import { useListener } from "@/lib/listen/useListener";
import { wakeAudio } from "@/lib/listen/microphone";
import { browserClient } from "@/lib/supabase/browser";
import type { IsoDate } from "@/lib/time";
import type { Visit } from "@/lib/visit/load";
import { emptyReport, type Draft, type Report, SECTIONS } from "@/lib/visit/report";
import { mergeTurns, type Interim, type Turn, type Voices } from "@/lib/visit/talk";
import { OrderTests } from "./OrderTests";
import { PatientFile } from "./PatientFile";
import { PhoneCode } from "./PhoneCode";
import { ReportEditor } from "./ReportEditor";
import { ReportView } from "./ReportView";
import { Talk } from "./Talk";
import { PROBLEMS } from "./words";

/** Another device of this doctor's that has a microphone page, or this visit, open. */
type Other = { visit: string | null; state: ListenState | "ready" | "asleep"; problem?: ListenProblem; at: number };
/** Whether talk can be written down here: yes, a sample conversation for a sample patient, or not connected. */
export type Listens = "yes" | "sample" | "no";
type Tab = "file" | "talk" | "report";
const TALKING: ReadonlySet<string> = new Set(["starting", "listening", "quiet", "interrupted", "reconnecting"]);
const GONE = 11_000;
const idle = (o: Other | undefined) => !o || o.state === "off" || o.state === "ready" || o.state === "asleep";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const NO_REPORT: Record<string, string> = {
  not_connected: "ترتيب الكلام في تقرير لسه متوصلش في العيادة. اكتب التقرير بنفسك، والكلام قدامك.",
  no_words: "مفيش كلام اتكتب في الكشف ده. اكتب التقرير بنفسك.",
  failed: "الكلام متكتبش في تقرير المرة دي. جرب تاني، أو اكتب التقرير بنفسك.",
};

/** One consultation, from «ابدأ» to the saved report. */
export function VisitScreen({ visit, about, today, listens }: { visit: Visit; about: string; today: IsoDate; listens: Listens }) {
  const router = useRouter();
  const id = visit.id;
  const [turns, setTurns] = useState<Turn[]>(visit.transcript);
  const [interim, setInterim] = useState<Interim[]>([]);
  const [voices, setVoices] = useState<Voices>(visit.voices);
  const [report, setReport] = useState<Report>(visit.report ?? emptyReport());
  const [followUp, setFollowUp] = useState<IsoDate | null>(visit.followUp ?? (visit.report as Draft | null)?.date ?? null);
  const [marked, setMarked] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>(visit.ended ? "report" : "file");
  const [busy, setBusy] = useState<"ending" | "organizing" | "saving" | "other" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [picked, setPicked] = useState<string[] | null>(null); // the tests being chosen; kept here, as the card moves when the visit ends

  // ---------------------------------------------------------------- who is listening
  const [others, setOthers] = useState<{ phone?: Other; desk?: Other }>({});
  const [clock, setClock] = useState(0);
  const now = useRef({ turns, others });
  useEffect(() => { now.current = { turns, others }; });
  const hear = useCallback((h: Heard) => { setTurns((have) => mergeTurns(have, h.turns)); setInterim(h.interim); }, []);

  const tell = useRef<Say>(() => {});
  const here = useListener((v, h) => {
    if (v !== id) return;
    hear(h);
    tell.current({ kind: "heard", visit: v, ...h }); // another screen of the same doctor may be open
  });
  const hereState = here.visit === id ? here.state : "off";
  const { say, joined } = useDoctorChannel(visit.doctor.id, (w: Word) => {
    if (w.kind === "heard" && w.visit === id) hear(w);
    if (w.kind === "do" && w.visit === id) {
      if (w.what === "pause") void here.pause();
      if (w.what === "resume") void here.resume();
      if (w.what === "stop") void here.stop();
    }
    if (w.kind === "who" && hereState !== "off") tell.current({ kind: "mic", device: "desk", name: "desk", visit: id, state: hereState });
    if (w.kind !== "mic") return;
    if (w.visit === id && w.state === "starting") { setPairing(false); setTab("talk"); }
    setOthers((o) => ({ ...o, [w.name]: { visit: w.visit, state: w.state, problem: w.problem, at: Date.now() } }));
    // A phone still on the patient before must not write this one's words into that one's file.
    if (w.visit && w.visit !== id && TALKING.has(w.state) && !visit.ended) tell.current({ kind: "do", what: "stop", visit: w.visit });
    // One microphone at a time: whoever started last keeps it.
    if (w.visit === id && w.state === "starting") void here.stop();
  });
  useEffect(() => { tell.current = say; });
  useEffect(() => {
    if (!joined) return;
    say({ kind: "who" });
    // Whatever was said while this screen was away is in the visit's own row.
    void browserClient().from("visits").select("transcript").eq("id", id).maybeSingle<{ transcript: Turn[] }>()
      .then(({ data }) => { if (data) setTurns((have) => mergeTurns(data.transcript, have)); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per join
  }, [joined, id]);
  useEffect(() => {
    if (visit.ended) return;
    const timer = setInterval(() => setClock(Date.now()), 2000);
    return () => clearInterval(timer);
  }, [visit.ended]);
  const spoke = useRef(false);
  useEffect(() => {
    if (hereState === "off" && !spoke.current) return;
    spoke.current = hereState !== "off";
    const tellOthers = () => tell.current({ kind: "mic", device: "desk", name: "desk", visit: id, state: hereState });
    tellOthers();
    if (hereState === "off") return;
    const beat = setInterval(tellOthers, 4000);
    return () => clearInterval(beat);
  }, [hereState, id]);

  const { phone, desk } = others;
  const near = (o: Other | undefined): o is Other => o !== undefined && clock - o.at < GONE;
  // Who holds the microphone, when it isn't this screen. Another desk that went quiet was simply closed.
  const by = hereState !== "off" ? "here" : phone?.visit === id && !idle(phone) ? "phone" : near(desk) && desk.visit === id && !idle(desk) ? "desk" : "here";
  const away = by !== "here";
  const holder = by === "phone" ? phone : by === "desk" ? desk : undefined;
  const state: ListenState | "gone" = holder ? (near(holder) ? (holder.state as ListenState) : "gone") : hereState;
  const on = TALKING.has(state) || state === "paused" || state === "gone";
  // One gold button at a time: ending the visit, or the microphone when that comes first.
  const ending = listens === "no" || visit.passedOn || TALKING.has(state) || state === "gone" || (state === "off" && turns.length > 0);
  const why = hereState === "off" && here.visit === id && here.problem ? here.problem : near(phone) ? phone.problem : undefined;

  const startHere = () => { wakeAudio(); setPairing(false); setTab("talk"); if (away) say({ kind: "do", what: "stop", visit: id }); void here.start(id); };
  const startPhone = () => {
    if (near(phone) && phone.state === "ready") say({ kind: "do", what: "start", visit: id });
    else setPairing(true);
  };
  const pause = () => (away ? say({ kind: "do", what: "pause", visit: id }) : void here.pause());
  const resume = () => { if (away) say({ kind: "do", what: "resume", visit: id }); else { wakeAudio(); void here.resume(); } };

  // The desk let the next patient in while this one was still open: whatever is said now isn't theirs.
  const passed = useRef(visit.passedOn);
  useEffect(() => {
    if (visit.passedOn && !passed.current && TALKING.has(state)) pause();
    passed.current = visit.passedOn;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on the change alone
  }, [visit.passedOn]);

  // ---------------------------------------------------------------- the end, and the report
  async function organize() {
    setBusy("organizing");
    setProblem(null);
    setTab("report");
    try {
      const res = await fetch(`/api/visits/${id}/organize`, { method: "POST" });
      const data = (await res.json()) as { draft?: Draft; transcript?: Turn[]; problem?: string };
      if (data.draft && data.transcript) {
        setReport(data.draft);
        setFollowUp(data.draft.date);
        setTurns(data.transcript);
        setDirty(false);
      } else setProblem(NO_REPORT[data.problem ?? ""] ?? NO_REPORT.failed!);
    } catch {
      setProblem(NO_REPORT.failed!);
    }
    setBusy(null);
  }

  async function finish() {
    setBusy("ending");
    setProblem(null);
    if (hereState !== "off") await here.stop();
    if (by !== "here" && state !== "gone") {
      say({ kind: "do", what: "stop", visit: id });
      // The other device lets the last words settle and writes them down first.
      for (let i = 0; i < 24 && !idle(now.current.others[by]) && now.current.others[by]?.visit === id; i++) await wait(250);
    }
    await wait(300);
    const words = now.current.turns;
    // Anything that reached this screen and not the visit, should the phone have died in between.
    if (words.length) await browserClient().rpc("put_turns", { p_visit: id, p_turns: words });
    const failed = await endVisit(id);
    if (failed) { setProblem(failed); setBusy(null); return; }
    setInterim([]);
    if (words.length) await organize(); else { setBusy(null); setTab("report"); }
    router.refresh();
  }

  async function run(work: () => Promise<string | null>, then?: () => void) {
    setBusy("other");
    const failed = await work();
    setProblem(failed);
    if (!failed) { then?.(); router.refresh(); }
    setBusy(null);
  }
  async function save() {
    setBusy("saving");
    const failed = await saveReport(id, report, followUp);
    setProblem(failed);
    if (!failed) { setEditing(false); setDirty(false); window.scrollTo({ top: 0 }); router.refresh(); }
    setBusy(null);
  }
  useEffect(() => {
    if (!dirty) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [dirty]);

  const flip = (turn: Turn, is: "doctor" | "patient") => {
    const next = { ...voices, [turn.voice]: is };
    // In a talk between two, the other voice is the other person.
    const session = turn.voice.split(":")[0]!;
    if (is === "doctor") for (const t of turns) if (t.voice !== turn.voice && t.voice.startsWith(`${session}:`)) next[t.voice] = "patient";
    setVoices(next);
    void saveVoices(id, next).then((p) => p && setProblem(p));
  };
  const source = (ids: string[]) => { setMarked([...ids]); setTab("talk"); };

  const arranged = SECTIONS.some(({ key }) => report[key].some((l) => l.turns.length > 0));
  const stage = visit.saved && !editing ? "saved" : visit.ended || busy === "organizing" ? "review" : "talk";
  const tabs: [Tab, string][] = stage === "talk" ? [["file", "الملف"], ["talk", "الكلام"]] : [["report", "التقرير"], ["talk", "الكلام"], ["file", "الملف"]];
  const shown = tabs.some(([t]) => t === tab) ? tab : tabs[0]![0];
  const pane = (t: Tab) => (shown === t ? "" : "max-lg:hidden");

  const main = stage === "talk"
    ? <button type="button" disabled={busy !== null} onClick={finish} className={`btn ${ending ? "btn-gold" : "btn-plain"}`}>{busy === "ending" ? "بنقفل الكشف…" : "خلّص الكشف"}</button>
    : stage === "review"
      ? <button type="button" disabled={busy !== null} onClick={save} className="btn btn-gold">{busy === "saving" ? "بنحفظ…" : "احفظ في ملف المريض"}</button>
      : visit.day === today ? <Link href="/desk/queue" className="btn btn-gold">المريض اللي بعده</Link> : <Link href="/desk/queue" className="btn btn-plain">ارجع للدور</Link>;

  const order = (visit.tests || visit.order) && <OrderTests visit={visit} named={report.tests.map((l) => l.text)} picked={picked} onPick={setPicked} />;

  return (
    <div className="print:hidden">
      <Watermark name={visit.doctor.name} />
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-bold"><bdi>{visit.patient.name}</bdi></h1>
          <p className="text-muted">{about}</p>
        </div>
        <div className="hidden items-center gap-2 lg:flex">
          {stage === "review" && editing && <button type="button" disabled={busy !== null} onClick={() => { setReport(visit.report ?? emptyReport()); setFollowUp(visit.followUp); setEditing(false); setDirty(false); }} className="btn btn-plain">من غير حفظ</button>}
          {main}
        </div>
      </header>

      {problem && <p role="alert" className="mt-4 rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{problem}</p>}
      {stage === "talk" && visit.passedOn && (
        <p role="status" className="mt-4 rounded-control bg-caution-wash px-4 py-3 text-caution">
          المريض ده مش جوه دلوقتي، {on ? "فالكتابة وقفت عشان كلام اللي بعده ميتكتبش هنا" : "والاستقبال كمّل الدور"}. خلّص الكشف، أو كمّل لو لسه معاك.
        </p>
      )}

      <nav aria-label="أجزاء الكشف" className="mt-4 flex gap-2 lg:hidden">
        {tabs.map(([t, label]) => (
          <button key={t} type="button" aria-pressed={shown === t} onClick={() => setTab(t)} className={`btn btn-sm min-h-11 flex-1 ${shown === t ? "bg-navy text-white" : "bg-white"}`}>
            {label}{t === "talk" && TALKING.has(state) && <Dot />}
          </button>
        ))}
      </nav>

      <div className="mt-4 grid items-start lg:mt-6 lg:gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(360px,42%)]">
        <div className="min-w-0 space-y-4">
          {stage !== "talk" && (
            <section aria-label="التقرير" aria-busy={busy === "organizing"} className={`rounded-panel bg-white ${pane("report")}`}>
              {busy === "organizing" ? <Organizing /> : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-2">
                    <div>
                      <h2 className="text-[18px] font-bold">{stage === "saved" ? "التقرير" : arranged || editing ? "راجع التقرير" : "اكتب التقرير"}</h2>
                      <p className="text-[15px] text-muted">
                        {stage === "saved" ? "محفوظ في ملف المريض، ومحدش غيرك بيشوفه." : editing ? "التعديل هيتحفظ مكان القديم." : arranged ? "اترتب من الكلام اللي اتقال بس. عدّل اللي محتاج، ومش هيدخل الملف غير لما تحفظ." : "اكتب اللي عايز تفتكره المرة الجاية."}
                      </p>
                    </div>
                    {stage === "saved" && <button type="button" onClick={() => setEditing(true)} className="btn btn-plain btn-sm">عدّل</button>}
                  </div>
                  {stage === "saved" ? (
                    <div className="px-5 pb-2">
                      <ReportView report={report} onSource={source} />
                      {visit.followUp && (
                        <div className="border-t border-line py-3">
                          <p><span className="font-semibold">المتابعة: </span>{visit.followUpText}</p>
                          {visit.followUpNews && <p className={`text-[15px] ${visit.followUpNews.look}`}>{visit.followUpNews.text}</p>}
                        </div>
                      )}
                    </div>
                  ) : (
                    <ReportEditor report={report} followUp={followUp} today={today} hours={visit.hours} onSource={source}
                      onChange={(r) => { setReport(r); setDirty(true); }} onFollowUp={(d) => { setFollowUp(d); setDirty(true); }} />
                  )}
                  {stage === "review" && !editing && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
                      {asking ? (
                        <>
                          <p className="basis-full font-semibold">تمسح الكلام والتقرير؟ مش هيرجعوا تاني.</p>
                          <button type="button" disabled={busy !== null} onClick={() => run(() => discardWords(id), () => { setTurns([]); setReport(emptyReport()); setFollowUp(null); setDirty(false); setAsking(false); })} className="btn btn-critical btn-sm">أيوه، امسح</button>
                          <button type="button" onClick={() => setAsking(false)} className="btn btn-plain btn-sm">لا، سيبهم</button>
                        </>
                      ) : (
                        <>
                          {visit.day === today && <button type="button" disabled={busy !== null} onClick={() => run(() => resumeVisit(id), () => setTab("talk"))} className="btn btn-plain btn-sm"><Undo2 aria-hidden size={16} /> المريض لسه معايا</button>}
                          {turns.length > 0 && <button type="button" disabled={busy !== null} onClick={organize} className="btn btn-plain btn-sm">رتّب من جديد</button>}
                          {turns.length > 0 && <button type="button" onClick={() => setAsking(true)} className="btn btn-quiet btn-sm text-critical">امسح الكلام</button>}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          )}
          {stage !== "talk" && order && <div className={pane("report")}>{order}</div>}
          <div className={pane("file")}><PatientFile visit={visit} today={today}>{stage === "talk" && order}</PatientFile></div>
        </div>

        <section aria-label="الكلام" className={`min-w-0 rounded-panel bg-white lg:sticky lg:top-7 lg:flex lg:max-h-[calc(100dvh-141px)] lg:flex-col ${stage === "talk" && turns.length + interim.length ? "lg:h-[calc(100dvh-141px)]" : ""} ${pane("talk")}`}>
          <div className="px-5 pt-4 pb-3">
            <h2 className="text-[18px] font-bold">الكلام في الكشف</h2>
            {stage === "talk" ? (
              <Mic state={state} by={by} on={on} main={ending ? "btn-plain" : "btn-gold"} problem={why} listens={listens} pairing={pairing} phoneReady={near(phone) && phone.state === "ready"} asleep={near(phone) && phone.state === "asleep"}
                started={turns.length > 0} busy={busy !== null} onHere={startHere} onPhone={startPhone} onPause={pause} onResume={resume} onClose={() => setPairing(false)} visit={id} />
            ) : turns.length > 0 && <p className="text-[15px] text-muted">{stage === "saved" ? "اللي اتقال زي ما هو." : "لو اسم المتكلم غلط، دوس عليه يتبدّل."}</p>}
          </div>
          <Talk turns={turns} interim={interim} voices={voices} live={TALKING.has(state)} marked={marked} onVoice={visit.saved ? undefined : flip}
            empty={stage === "talk" ? null : <p className="text-muted">مفيش كلام اتكتب في الكشف ده.</p>} />
          {stage === "talk" && (state === "listening" || state === "quiet") && (
            <p className="flex items-center gap-2 rounded-b-panel bg-gold-wash px-5 py-1.5 text-[14px] font-semibold text-gold-ink"><Dot /> {state === "quiet" ? "مفيش صوت واصل. قرّب المايك منكم." : listens === "sample" ? "محادثة تجريبية، مش كلام حقيقي" : "بيكتب دلوقتي"}</p>
          )}
        </section>
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 mt-5 flex gap-2 border-t border-line bg-paper px-4 py-3 sm:-mx-6 sm:px-6 lg:hidden [&>.btn]:flex-1">
        {stage === "review" && editing && <button type="button" disabled={busy !== null} onClick={() => { setReport(visit.report ?? emptyReport()); setFollowUp(visit.followUp); setEditing(false); setDirty(false); }} className="btn btn-plain">من غير حفظ</button>}
        {main}
      </div>
    </div>
  );
}

const Dot = () => <span aria-hidden className="size-2 shrink-0 rounded-full bg-gold" />;

function Mic({ state, by, on, main, problem, listens, pairing, phoneReady, asleep, started, busy, visit, onHere, onPhone, onPause, onResume, onClose }: {
  state: ListenState | "gone"; by: "phone" | "desk" | "here"; on: boolean; main: "btn-gold" | "btn-plain"; problem?: ListenProblem; listens: Listens; pairing: boolean; phoneReady: boolean; asleep: boolean; started: boolean; busy: boolean; visit: string;
  onHere: () => void; onPhone: () => void; onPause: () => void; onResume: () => void; onClose: () => void;
}) {
  if (on) {
    const from = { phone: "من مايك موبايلك", here: "من مايك الجهاز ده", desk: "من جهازك التاني" }[by];
    const [text, look] = ({
      starting: ["بنشغّل المايك…", "text-muted"], listening: [from, "text-muted"], quiet: [from, "text-muted"], paused: ["الكتابة واقفة.", "font-semibold text-caution"],
      interrupted: ["المايك مشغول بمكالمة أو تطبيق تاني. هنكمّل لوحدنا أول ما يفضى.", "font-semibold text-caution"],
      reconnecting: ["النت ضعيف. بنوصّل تاني، وآخر كلام هيتكتب أول ما يرجع.", "font-semibold text-caution"],
      gone: ["موبايلك مش بيرد. افتحه على صفحة المايك، أو كمّل من مايك الجهاز ده.", "font-semibold text-caution"], off: ["", ""],
    } as const)[state];
    return (
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <p role="status" className={`min-w-0 flex-1 basis-40 ${look}`}>{text}</p>
        {(state === "listening" || state === "quiet") && <button type="button" onClick={onPause} className="btn btn-plain btn-sm"><Pause aria-hidden size={15} /> وقّف شوية</button>}
        {state === "paused" && <button type="button" onClick={onResume} className={`btn ${main} btn-sm`}><Play aria-hidden size={15} className="rtl:-scale-x-100" /> كمّل</button>}
        {(state === "gone" || (state === "interrupted" && by === "phone")) && <button type="button" onClick={onHere} className="btn btn-plain btn-sm">مايك الجهاز ده</button>}
      </div>
    );
  }
  if (listens === "no") {
    return <p className="mt-1 max-w-prose text-muted">{PROBLEMS.not_connected}</p>;
  }
  return (
    <div className="mt-1">
      <p className="max-w-prose text-muted">{started ? "الكتابة وقفت. اللي اتكتب محفوظ مع الكشف." : "كل سؤال وكل إجابة بيتكتبوا وانتوا بتتكلموا. الصوت نفسه مبيتسجلش."}</p>
      {listens === "sample" && <p className="mt-1 text-[15px] text-muted">مريض تجريبي: لحد ما خدمة الكتابة تتوصل، هتشوف محادثة جاهزة.</p>}
      {problem && <p role="alert" className="mt-2 rounded-control bg-critical-wash px-3 py-2 text-[15px] font-semibold text-critical">{PROBLEMS[problem]}</p>}
      {asleep && !pairing && <p className="mt-2 text-[15px] text-caution">صفحة المايك مفتوحة على موبايلك. دوس فيها «شغّل المايك».</p>}
      {pairing ? (
        <div className="mt-3 border-t border-line pt-4">
          <PhoneCode visit={visit} />
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onHere} className="btn btn-plain btn-sm">استخدم مايك الجهاز ده</button>
            <button type="button" onClick={onClose} className="btn btn-quiet btn-sm">اقفل الكود</button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {/* On a phone the microphone is already in the doctor's hand. */}
          <button type="button" disabled={busy} onClick={onHere} className={`btn ${main} lg:hidden`}><Play aria-hidden size={17} className="rtl:-scale-x-100" /> {started ? "كمّل الكتابة" : "ابدأ الكتابة"}</button>
          <button type="button" disabled={busy} onClick={onPhone} className={`btn ${main} max-lg:hidden`}><Smartphone aria-hidden size={18} /> {phoneReady ? (started ? "كمّل على موبايلك" : "ابدأ على موبايلك") : "وصّل موبايلك"}</button>
          <button type="button" disabled={busy} onClick={onHere} className="btn btn-plain max-lg:hidden">مايك الجهاز ده</button>
        </div>
      )}
    </div>
  );
}

function Organizing() {
  return (
    <div role="status" className="px-5 py-5">
      <p className="text-[18px] font-bold">بنرتّب الكلام في تقرير…</p>
      <p className="text-muted">ثواني، وتقدر تدخّل المريض اللي بعده وترجعله بعدين.</p>
      <div aria-hidden className="mt-5 space-y-5">
        {["w-3/5", "w-4/5", "w-2/5", "w-3/4"].map((w) => (
          <div key={w} className="gap-x-5 sm:grid sm:grid-cols-[132px_1fr]"><div className="skeleton h-5 w-20" /><div className={`skeleton mt-2 h-5 sm:mt-0 ${w}`} /></div>
        ))}
      </div>
    </div>
  );
}

/** The doctor's own name, faint, across everything here: a photo of this screen says whose it was (SPEC rule 3). */
function Watermark({ name }: { name: string }) {
  const safe = name.replace(/[<>&"']/g, "");
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='340' height='220'><text x='170' y='120' text-anchor='middle' transform='rotate(-24 170 110)' font-family='IBM Plex Sans Arabic, Tahoma, sans-serif' font-size='21' fill='#0b222e' fill-opacity='0.055'>${safe}</text></svg>`;
  return <div aria-hidden className="pointer-events-none fixed inset-0 z-30" style={{ backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` }} />;
}
