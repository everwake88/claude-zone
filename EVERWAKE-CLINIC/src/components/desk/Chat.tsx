"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { askPatientBack, assign, continueTrial, markRead, reply, setMode, setTag } from "@/app/desk/(app)/inbox/actions";
import { setStatus } from "@/app/desk/(app)/appointments/actions";
import type { Chat as ChatData, ChatBooking, ChatItem, Tag } from "@/lib/desk-inbox";
import { ChannelIcon } from "./ChannelIcon";
import { Composer } from "./Composer";
import { CHANNELS, messageFate, MESSAGES, REASONS, STATUS, TAGS } from "./words";

type Props = {
  chat: ChatData; back: string; staff: { id: string; name: string }[]; owner: boolean; assistantOn: boolean;
  /** Real messages leave this conversation. Otherwise everything here is only written down. */
  sends: boolean; sendsItself: boolean; bookHref: string;
};

export function Chat({ chat, back, staff, owner, assistantOn, sends, sendsItself, bookHref }: Props) {
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string>();
  const [side, setSide] = useState(false);
  const [asPatient, setAsPatient] = useState(chat.trial && chat.mode === "bot");
  const [items, add] = useOptimistic(chat.items, (all, item: ChatItem) => [...all, item]);

  // Read once it is on screen, and again if they write while it is open.
  useEffect(() => {
    if (chat.unread > 0 && document.visibilityState === "visible") void markRead(chat.id);
  }, [chat.id, chat.unread]);

  const run = (action: () => Promise<{ problem: string } | null>) => start(async () => setProblem((await action())?.problem));
  const send = (from: "staff" | "patient", action: (text: string) => Promise<{ problem: string } | null>) => (text: string) =>
    new Promise<boolean>((done) => start(async () => {
      const last = chat.items.at(-1);
      add({ id: "sending", at: "", day: last?.day ?? "", dayLabel: "النهارده", time: "", from, by: from === "staff" ? "إنت" : null, text, file: null, status: "queued", error: null });
      const failed = await action(text);
      setProblem(failed?.problem);
      done(!failed);
    }));

  const typing = chat.mode === "bot" && (chat.waiting !== null || (pending && items.at(-1)?.id === "sending" && items.at(-1)?.from === "patient"));
  const playing = chat.trial && asPatient;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 bg-white xl:grid xl:grid-cols-[minmax(0,1fr)_296px]" data-fill="">
      <section aria-label={`المحادثة مع ${chat.who}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-3 py-2.5 sm:px-5">
          <Link href={back} aria-label="رجوع للمحادثات" className="btn btn-quiet -ms-1 px-2 lg:hidden"><ArrowRight aria-hidden size={21} /></Link>
          <div className="min-w-0 flex-1 basis-40 leading-snug">
            <h2 className="flex items-center gap-2 text-[18px] font-bold">
              <span className="text-muted"><ChannelIcon channel={chat.channel} /></span>
              <span className="truncate"><bdi>{chat.who}</bdi></span>
            </h2>
            <p className="truncate text-[14px] text-muted">
              {chat.phone && chat.phone !== chat.who && <><span dir="ltr">{chat.phone}</span>، </>}
              {chat.mode === "bot" ? "المساعد بيرد" : chat.mode === "closed" ? "المحادثة خلصت" : (chat.handler ?? "مع العيادة")}
              {chat.demo && "، تجربة"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setSide(!side)} aria-expanded={side} className="btn btn-quiet btn-sm xl:hidden">
              {side ? "ارجع للرسايل" : "بيانات المريض"}
            </button>
            {chat.mode === "bot" && <button type="button" disabled={pending} onClick={() => run(() => setMode(chat.id, "human"))} className="btn btn-plain btn-sm">أنا هرد</button>}
            {chat.mode === "human" && (
              <>
                {assistantOn && <button type="button" disabled={pending} onClick={() => run(() => setMode(chat.id, "bot"))} className="btn btn-quiet btn-sm">رجّعها للمساعد</button>}
                <button type="button" disabled={pending} onClick={() => run(() => setMode(chat.id, "closed"))} className="btn btn-plain btn-sm">خلصت</button>
              </>
            )}
          </div>
        </header>

        {side ? (
          <div className="min-h-0 flex-1 overflow-y-auto xl:hidden">
            <Side chat={chat} staff={staff} sendsItself={sendsItself} bookHref={bookHref} pending={pending} run={run} />
          </div>
        ) : null}
        <div className={`min-h-0 flex-1 flex-col ${side ? "hidden xl:flex" : "flex"}`}>
          {chat.reason && chat.mode === "human" && (
            <div className={`px-3 py-2.5 sm:px-5 ${chat.reason === "emergency" || chat.reason === "complaint" ? "bg-critical-wash" : "bg-caution-wash"}`}>
              <h3 className={`font-semibold ${chat.reason === "emergency" || chat.reason === "complaint" ? "text-critical" : "text-caution"}`}>{REASONS[chat.reason]}</h3>
              {chat.note && <p className="max-h-24 overflow-y-auto text-[15px]">{chat.note}</p>}
              {chat.reason === "unknown" && owner && (
                <p className="text-[15px]">لو السؤال بيتكرر، <Link href="/desk/settings/answers" className="link font-semibold">ضيف إجابته للمساعد</Link>.</p>
              )}
            </div>
          )}
          <Thread items={items} earlier={chat.earlier} typing={typing} demo={!sends} />
          {problem && <p role="alert" className="px-3 pb-2 text-[15px] font-semibold text-critical sm:px-5">{problem}</p>}
          <Reply key={`${chat.id}-${playing}`} chat={chat} sends={sends} pending={pending} playing={playing}
            onPlay={setAsPatient} onReply={send("staff", (t) => reply(chat.id, t))} onPatient={send("patient", (t) => continueTrial(chat.id, t))}
            onAsk={() => run(() => askPatientBack(chat.id))} />
        </div>
      </section>

      <aside aria-label="بيانات المريض" className="hidden min-h-0 overflow-y-auto border-s border-line xl:block">
        <Side chat={chat} staff={staff} sendsItself={sendsItself} bookHref={bookHref} pending={pending} run={run} />
      </aside>
    </div>
  );
}

function Reply({ chat, sends, pending, playing, onPlay, onReply, onPatient, onAsk }: {
  chat: ChatData; sends: boolean; pending: boolean; playing: boolean; onPlay: (on: boolean) => void;
  onReply: (text: string) => Promise<boolean>; onPatient: (text: string) => Promise<boolean>; onAsk: () => void;
}) {
  const asked = chat.items.some((i) => i.by === "reply_waiting" && i.at > (chat.items.findLast((x) => x.from === "patient")?.at ?? ""));
  if (chat.window === "closed" && !playing) {
    return (
      <div className="border-t border-line px-3 py-3 sm:px-5">
        {chat.channel === "whatsapp" ? (
          <>
            <p>فات أكتر من يوم على آخر رسالة من المريض، وواتساب مش بيسمح بالكتابة بعدها غير لما يكتب هو أو يدوس على زرار.</p>
            {asked
              ? <p className="mt-1 font-semibold">بعتناله زرار «كمّل المحادثة». أول ما يدوس عليه هتقدر ترد.</p>
              : <button type="button" disabled={pending} onClick={onAsk} className="btn btn-gold mt-2">ابعتله زرار «كمّل المحادثة»</button>}
          </>
        ) : (
          <p>فات أسبوع على آخر رسالة، و{CHANNELS[chat.channel]} مش بيسمح بالرد بعدها. لما المريض يكتب تاني هتقدر ترد.</p>
        )}
      </div>
    );
  }
  const hint = playing ? "بتكتب كأنك المريض، ومفيش حاجة بتتبعت لحد."
    : chat.mode === "bot" ? "المساعد بيرد دلوقتي. لو كتبت، المحادثة هتبقى معاك."
    : chat.window === "person" ? "فات يوم على آخر رسالة. ردك هيوصل كرد من موظف، وده مسموح لحد أسبوع."
    : !sends && !chat.demo ? `${CHANNELS[chat.channel]} لسه متوصلش، فردك هيتكتب هنا بس.` : undefined;
  return (
    <Composer hint={hint} gold={!playing} onSend={playing ? onPatient : onReply} button={playing ? "اكتب" : "ابعت"}
      label={playing ? "رسالة المريض" : "ردك على المريض"} placeholder={playing ? "اكتب كأنك المريض" : "اكتب ردك"}
      before={chat.trial && (
        <div role="group" aria-label="بتكتب باسم مين" className="mb-2 flex gap-2">
          {[[true, "كأني المريض"] as const, [false, "رد من العيادة"] as const].map(([on, label]) => (
            <button key={label} type="button" aria-pressed={playing === on} onClick={() => onPlay(on)}
              className={`btn btn-sm ${playing === on ? "bg-navy text-white" : "bg-paper"}`}>{label}</button>
          ))}
        </div>
      )} />
  );
}

/** Their words on the grey of the page, the clinic's on its blue, and anything automatic in outline. */
const LOOKS: Record<ChatItem["from"], string> = {
  patient: "bg-paper", assistant: "bg-tint", staff: "bg-tint", clinic: "border border-line",
};

function Thread({ items, earlier, typing, demo }: { items: ChatItem[]; earlier: boolean; typing: boolean; demo: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const last = items.at(-1);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [last?.id, last?.at, typing]);
  const lastOut = items.findLast((i) => i.from !== "patient")?.id;
  return (
    <div ref={box} tabIndex={0} role="log" aria-label="الرسايل" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-2 pb-4 sm:px-5">
      {earlier && <p className="py-2 text-center text-[14px] text-muted">دي آخر ٨٠ رسالة.</p>}
      <ol>
        {items.map((m, i) => {
          const before = items[i - 1];
          const newDay = m.dayLabel !== before?.dayLabel;
          const sameHand = !newDay && before?.from === m.from && before.by === m.by;
          const mine = m.from !== "patient";
          const who = m.from === "assistant" ? "المساعد" : m.from === "clinic" ? `رسالة تلقائية، ${MESSAGES[m.by ?? ""] ?? ""}` : m.by;
          const fate = messageFate(m.status, m.error);
          const say = mine && !demo && m.id !== "sending" && (m.id === lastOut || m.status === "failed");
          return (
            <li key={m.id}>
              {newDay && <p className="pt-4 pb-1 text-center text-[14px] text-muted">{m.dayLabel}</p>}
              <div className={`flex flex-col ${mine ? "items-end" : "items-start"} ${sameHand ? "mt-1" : "mt-3"}`}>
                {!sameHand && who && <p className="mb-0.5 text-[14px] text-muted">{who}</p>}
                <div className={`max-w-[min(34rem,88%)] rounded-panel px-3.5 py-2 ${LOOKS[m.from]} ${m.id === "sending" ? "opacity-70" : ""}`}>
                  {m.file && (
                    <p className="font-semibold">
                      {m.file.href ? <a href={m.file.href} target="_blank" rel="noreferrer" className="link">افتح {m.file.label}</a> : m.file.label}
                    </p>
                  )}
                  {m.text && <p className="wrap-anywhere whitespace-pre-wrap" dir="auto"><Linked text={m.text} /></p>}
                </div>
                <p className="mt-0.5 text-[14px] text-muted">
                  {m.id === "sending" ? "بتتبعت" : m.time}{say && <span className={fate.look}>، {fate.text}</span>}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {typing && <p role="status" className="mt-3 text-end text-[15px] text-muted">المساعد بيكتب…</p>}
    </div>
  );
}

/** Links in a message open; everything else stays the text it is. */
function Linked({ text }: { text: string }) {
  return text.split(/(https?:\/\/[^\s]+)/).map((part, i) =>
    i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer nofollow" dir="ltr" className="link">{part}</a> : part);
}

function Side({ chat, staff, sendsItself, bookHref, pending, run }: {
  chat: ChatData; staff: Props["staff"]; sendsItself: boolean; bookHref: string; pending: boolean;
  run: (action: () => Promise<{ problem: string } | null>) => void;
}) {
  return (
    <div className="space-y-6 p-5">
      <section>
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="font-bold">حجوزاته</h3>
          <a href={bookHref} target="_blank" rel="noreferrer" className="link text-[15px] font-semibold">احجزله</a>
        </div>
        {chat.bookings.length === 0
          ? <p className="mt-1 text-[15px] text-muted">{chat.phone ? "مفيش حجوزات بالرقم ده." : "مفيش حجز من المحادثة دي."}</p>
          : <ul className="mt-1">{chat.bookings.map((b) => <Booking key={b.id} b={b} sendsItself={sendsItself} pending={pending} run={run} />)}</ul>}
      </section>

      <section>
        <label htmlFor="handler" className="font-bold">مين معاه المحادثة</label>
        <select id="handler" value={chat.assignee ?? ""} disabled={pending} className="field mt-1.5 min-h-11 py-1.5 text-[16px]"
          onChange={(e) => { const to = e.target.value || null; run(() => assign(chat.id, to)); }}>
          <option value="">{chat.mode === "bot" ? "المساعد" : "محدش بعينه"}</option>
          {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </section>

      <section>
        <h3 className="font-bold">نوعها</h3>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {(["question", "booking", "lab", "complaint"] satisfies Tag[]).map((t) => {
            const on = chat.tags.includes(t);
            return (
              <button key={t} type="button" aria-pressed={on} disabled={pending} onClick={() => run(() => setTag(chat.id, t, !on))}
                className={`btn btn-sm px-2.5 ${on ? "bg-navy text-white" : "btn-plain"}`}>{TAGS[t]}</button>
            );
          })}
        </div>
        {chat.tags.includes("from_assistant") && <p className="mt-2 text-[15px] text-muted">المساعد حوّلها للعيادة.</p>}
      </section>
    </div>
  );
}

function Booking({ b, sendsItself, pending, run }: {
  b: ChatBooking; sendsItself: boolean; pending: boolean; run: (action: () => Promise<{ problem: string } | null>) => void;
}) {
  const confirm = () => run(async () => {
    const failed = await setStatus(b.id, "confirmed");
    return failed ? { problem: failed } : null;
  });
  const open = !b.past && (b.status === "booked" || b.status === "confirmed");
  return (
    <li className="border-t border-line py-3 leading-snug first:border-t-0">
      <p className={`font-semibold ${b.status === "cancelled" ? "crossed" : ""}`}>{b.when}</p>
      <p className="text-[15px]">{b.patient}، <span className="text-muted">{b.doctor}</span></p>
      {!(open && b.status === "booked") && (
        <p className={`text-[15px] ${b.status === "confirmed" ? "text-positive" : "text-muted"}`}>{STATUS[b.status].label}</p>
      )}
      {open && (
        <div className="mt-2 flex flex-wrap gap-2">
          {b.status === "booked" && (!sendsItself && b.confirmLink
            ? <a href={b.confirmLink} target="_blank" rel="noreferrer" onClick={confirm} className="btn btn-plain btn-sm">أكّد على واتساب</a>
            : <button type="button" disabled={pending} onClick={confirm} className="btn btn-plain btn-sm">أكّد الحجز</button>)}
          {b.changeLink && <a href={b.changeLink} target="_blank" rel="noreferrer" className="btn btn-quiet btn-sm">غيّر الميعاد</a>}
        </div>
      )}
    </li>
  );
}
