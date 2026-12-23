"use client";

import { useState, useTransition } from "react";

/** A button that runs one server action and says so if it failed. */
export function ActionButton({ run, busy, className, children }: {
  run: () => Promise<{ problem: string } | null>; busy: string; className: string; children: React.ReactNode;
}) {
  const [problem, setProblem] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" disabled={pending} className={className}
        onClick={() => start(async () => setProblem((await run())?.problem))}>
        {pending ? busy : children}
      </button>
      {problem && <p role="alert" className="text-[15px] font-semibold text-critical">{problem}</p>}
    </>
  );
}
