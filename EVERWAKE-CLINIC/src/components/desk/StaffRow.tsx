"use client";

import { useState, useTransition } from "react";
import { newOneTimePassword, setActive } from "@/app/desk/(app)/staff/actions";
import { OneTimePassword } from "./OneTimePassword";

export function StaffRow({ id, name, role, active, fresh, self }: {
  id: string; name: string; role: string; active: boolean; fresh: boolean; self: boolean;
}) {
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const [password, setPassword] = useState<string>();
  return (
    <li className="border-t border-line px-4 py-3 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="leading-snug">
          <p className={`font-semibold ${active ? "" : "text-muted"}`}>{name}</p>
          <p className="text-[15px] text-muted">{role}{!active ? "، موقوف" : fresh ? "، لسه مدخلش" : self ? "، حسابك" : ""}</p>
        </div>
        {!self && (
          <div className="flex gap-2">
            {active && fresh && (
              <button type="button" disabled={pending} className="btn btn-plain btn-sm"
                onClick={() => start(async () => {
                  const result = await newOneTimePassword(id);
                  if ("password" in result) setPassword(result.password); else setProblem(result.problem);
                })}>
                كلمة سر مؤقتة جديدة
              </button>
            )}
            <button type="button" disabled={pending} className={`btn btn-sm ${active ? "btn-quiet" : "btn-plain"}`}
              onClick={() => start(async () => setProblem(await setActive(id, !active)))}>
              {active ? "أوقف الحساب" : "شغّل الحساب"}
            </button>
          </div>
        )}
      </div>
      {password && <div className="mt-3 max-w-md"><OneTimePassword password={password} /></div>}
      {problem && <p role="alert" className="mt-2 text-[15px] font-semibold text-critical">{problem}</p>}
    </li>
  );
}
