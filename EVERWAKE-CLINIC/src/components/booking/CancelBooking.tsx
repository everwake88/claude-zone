"use client";

import { useState, useTransition } from "react";
import { cancelBooking } from "@/app/c/[clinic]/actions";

export function CancelBooking({ clinic, token, away }: { clinic: string; token: string; away?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [pending, start] = useTransition();

  if (!asking) {
    return <button type="button" onClick={() => setAsking(true)} className="btn btn-quiet w-full">إلغاء الحجز</button>;
  }
  return (
    <div className="rounded-panel bg-white p-4">
      <p className="font-semibold">تلغي الحجز؟</p>
      <p className="text-[16px] text-muted">{away ? "ولو احتجت ميعاد بعد كده، احجز في أي وقت." : "الميعاد هيفضى لمريض تاني على طول."}</p>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={pending} className="btn btn-critical flex-1"
          onClick={() => start(async () => setProblem((await cancelBooking(clinic, token))?.problem))}>
          {pending ? "بنلغي…" : "أيوه، الغي الحجز"}
        </button>
        <button type="button" autoFocus disabled={pending} className="btn btn-plain flex-1" onClick={() => setAsking(false)}>لا، سيبه</button>
      </div>
      {problem && <p role="alert" className="mt-3 text-[15px] font-semibold text-critical">{problem}</p>}
    </div>
  );
}
