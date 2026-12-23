"use client";

import { useState, useTransition } from "react";
import { acceptOffer, declineOffer } from "@/app/c/[clinic]/actions";

export type FreedTime = { opening: string; day: string; time: string };

/** The times that came free. Stays on the page when they are gone, to say so. */
export function Offers({ clinic, token, times, held }: {
  clinic: string; token: string; times: FreedTime[];
  /** The time they already have with this clinic, which moves if they accept. */
  held: string | null;
}) {
  const [taken, setTaken] = useState(false);
  return (
    <>
      {taken && (
        <p role="alert" className="mt-5 rounded-panel bg-caution-wash p-4">
          <b className="block text-[18px]">الميعاد ده حد سبقك وخده</b>
          اسمك لسه في القايمة، وهنبلّغك باللي بعده.
        </p>
      )}
      {times.map((t) => <Offer key={t.opening} clinic={clinic} token={token} freed={t} held={held} onTaken={() => setTaken(true)} />)}
    </>
  );
}

function Offer({ clinic, token, freed, held, onTaken }: {
  clinic: string; token: string; freed: FreedTime; held: string | null; onTaken: () => void;
}) {
  const [problem, setProblem] = useState<string>();
  const [doing, setDoing] = useState<"accept" | "decline">();
  const [pending, start] = useTransition();
  const run = (what: "accept" | "decline") => {
    setDoing(what);
    start(async () => {
      if (what === "decline") return void (await declineOffer(clinic, token, freed.opening));
      const result = await acceptOffer(clinic, token, freed.opening);
      if (result?.taken) onTaken();
      setProblem(result?.problem);
    });
  };
  return (
    <section aria-label={`ميعاد فاضي ${freed.day} ${freed.time}`} className="mt-5 rounded-panel bg-navy p-6 text-white">
      <p className="text-[22px] leading-snug">{freed.day}</p>
      <p className="text-[60px] leading-[1.25] font-bold">{freed.time}</p>
      {held && <p className="mt-2 text-[16px] text-on-navy">لو خدته، ميعادك اللي يوم {held} هيتنقل هنا.</p>}
      <div className="mt-5 grid gap-2">
        <button type="button" disabled={pending} className="btn btn-gold min-h-14 text-[18px]" onClick={() => run("accept")}>
          {pending && doing === "accept" ? "بنحجزهولك…" : "احجزهولي"}
        </button>
        <button type="button" disabled={pending} className="btn text-on-navy hover:text-white" onClick={() => run("decline")}>
          مش مناسب، سيبني في القايمة
        </button>
      </div>
      {problem && <p role="alert" className="mt-3 rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{problem}</p>}
    </section>
  );
}
