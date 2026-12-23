"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { writeAsPatient } from "@/app/desk/(app)/inbox/actions";
import type { Channel } from "@/lib/adapters/automation";
import { ChannelIcon } from "./ChannelIcon";
import { Composer } from "./Composer";
import { CHANNELS } from "./words";

const STARTERS = ["عايز احجز كشف قلب", "بكام تحليل صورة الدم؟", "العيادة فين؟", "عندي شكوى"];

/** The first line of a pretend patient. From then on it is a conversation like any other. */
export function Trial({ back, real }: { back: string; real: boolean }) {
  const router = useRouter();
  const [id] = useState(() => crypto.randomUUID());
  const [channel, setChannel] = useState<Channel>("whatsapp");
  const [problem, setProblem] = useState<string>();
  const [pending, start] = useTransition();
  const write = (text: string) => new Promise<boolean>((done) => start(async () => {
    const r = await writeAsPatient(id, channel, text);
    if ("problem" in r) setProblem(r.problem);
    else router.replace(`/desk/inbox?view=all&c=${r.id}`, { scroll: false });
    done(!("problem" in r));
  }));
  return (
    <section aria-labelledby="trial" className="flex min-h-0 flex-1 flex-col bg-white" data-fill="">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
        <h2 id="trial" className="text-[22px] font-bold">جرّب المساعد</h2>
        <p className="mt-1 max-w-prose">
          اكتب كأنك مريض وشوف هيرد إزاي. الأسعار والمواعيد من بيانات العيادة، ولو كمّلت حجز هياخد ميعاد فعلي مكتوب عليه «مريض تجريبي»، فالغيه لما تخلص.
          {!real && " دلوقتي اللي بيرد نسخة تجريبية بترد على كلمات معينة، لحد ما المساعد الحقيقي يتوصل."}
        </p>
        <fieldset className="mt-6">
          <legend className="font-semibold">المريض بيكتب من</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(CHANNELS) as Channel[]).map((c) => (
              <label key={c} className={`btn has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-gold ${c === channel ? "bg-navy text-white" : "btn-plain"}`}>
                <input type="radio" name="channel" value={c} checked={c === channel} onChange={() => setChannel(c)} className="sr-only" />
                <span aria-hidden><ChannelIcon channel={c} /></span> {CHANNELS[c]}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="mt-6 font-semibold">أو ابدأ بواحدة من دول</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {STARTERS.map((s) => <button key={s} type="button" disabled={pending} onClick={() => void write(s)} className="btn btn-plain">{s}</button>)}
        </div>
        <a href={back} className="link mt-8 inline-block font-semibold lg:hidden">رجوع للمحادثات</a>
      </div>
      {pending && <p role="status" className="px-4 pb-2 text-[15px] text-muted sm:px-8">المساعد بيكتب…</p>}
      {problem && <p role="alert" className="px-4 pb-2 text-[15px] font-semibold text-critical sm:px-8">{problem}</p>}
      <Composer label="رسالة المريض" placeholder="اكتب كأنك المريض" button="اكتب" busy={pending} gold={false} onSend={write} />
    </section>
  );
}
