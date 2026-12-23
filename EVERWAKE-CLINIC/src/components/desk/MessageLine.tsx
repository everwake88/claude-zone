"use client";

import { useState, useTransition } from "react";
import { tap } from "@/app/desk/(app)/messages/actions";
import type { SentMessage } from "@/lib/desk-messages";
import { messageFate, MESSAGES } from "./words";

/** One message, as the patient reads it. In test mode its buttons work, so the desk can play the patient. */
export function MessageLine({ m }: { m: SentMessage }) {
  const [problem, setProblem] = useState<string>();
  const [pending, start] = useTransition();
  const fate = messageFate(m.status, m.error);
  const test = m.status === "mock";
  return (
    <li className="grid gap-x-3 border-t border-line px-4 py-4 first:border-t-0 sm:grid-cols-[84px_1fr]">
      <p className="hidden font-semibold whitespace-nowrap sm:block">{m.time}</p>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h3 className="min-w-0 font-semibold">
            {m.to}، <span className="font-normal text-muted">{MESSAGES[m.type] ?? m.type}</span>
          </h3>
          <p className={`text-[14px] ${fate.look}`}><span className="text-muted sm:hidden">{m.time}، </span>{fate.text}</p>
        </div>
        <p className="mt-1.5 max-w-prose rounded-control bg-paper px-3 py-2 break-words whitespace-pre-wrap">{m.body}</p>
        {m.buttons.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {m.buttons.map((b, i) =>
              b.link ? (
                <a key={i} href={b.link} target="_blank" rel="noreferrer" className="btn btn-plain btn-sm">{b.text}</a>
              ) : test ? (
                <button key={i} type="button" disabled={pending} className="btn btn-plain btn-sm"
                  onClick={() => start(async () => setProblem((await tap(m.id, i))?.problem))}>{b.text}</button>
              ) : (
                <span key={i} className="rounded-control bg-paper px-3 py-1.5 text-[14px] text-muted">{b.text}</span>
              ))}
          </div>
        )}
        {problem && <p role="alert" className="mt-2 text-[15px] font-semibold text-critical">{problem}</p>}
      </div>
    </li>
  );
}
