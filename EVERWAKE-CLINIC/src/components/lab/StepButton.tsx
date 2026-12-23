"use client";

import { useState, useTransition } from "react";

/** One press, one step. Says why when it didn't happen. */
export function StepButton({ run, busy, className, label, children }: {
  run: () => Promise<string | null>; busy: string; className: string; label?: string; children: React.ReactNode;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" disabled={pending} aria-label={label} className={className} onClick={() => start(async () => setProblem(await run()))}>
        {pending ? busy : children}
      </button>
      {problem && <p role="alert" className="basis-full text-[15px] font-semibold text-critical">{problem}</p>}
    </>
  );
}
