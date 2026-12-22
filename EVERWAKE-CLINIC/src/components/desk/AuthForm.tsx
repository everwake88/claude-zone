"use client";

import { useActionState } from "react";
import type { FormState } from "@/app/desk/actions";

type Input = { name: string; label: string; type: string; autoComplete: string };

export function AuthForm({ action, inputs, submit, busy, children }: {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  inputs: Input[]; submit: string; busy: string; children?: React.ReactNode;
}) {
  const [state, run, pending] = useActionState(action, null);
  if (state?.done) return <p role="status" className="mt-5 rounded-control bg-positive-wash px-4 py-3">{state.done}</p>;
  return (
    <form action={run} className="mt-6 space-y-5">
      {inputs.map((input) => (
        <label key={input.name} className="block">
          <span className="font-semibold">{input.label}</span>
          <input {...input} required dir="ltr" className="field mt-1.5 text-start" />
        </label>
      ))}
      {state?.problem && <p role="alert" className="rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{state.problem}</p>}
      <button type="submit" disabled={pending} className="btn btn-gold min-h-13 w-full text-[17px]">{pending ? busy : submit}</button>
      {children}
    </form>
  );
}
