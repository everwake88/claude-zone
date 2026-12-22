"use client";

import { startTransition, useActionState, useState } from "react";
import { createAccount, type NewAccount } from "@/app/desk/(app)/staff/actions";
import { OneTimePassword } from "./OneTimePassword";

export function NewAccountForm({ doctors, roles }: { doctors: { id: string; name: string }[]; roles: [string, string][] }) {
  const [role, setRole] = useState("secretary");
  const [doctor, setDoctor] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [state, action, pending] = useActionState(async (before: NewAccount, data: FormData) => {
    const result = await createAccount(before, data);
    if (result?.created) {
      setDoctor("");
      setName("");
      setEmail("");
    }
    return result;
  }, null);
  const created = state?.created;

  return (
    <section aria-labelledby="new-account" className="rounded-panel bg-white p-5">
      <h2 id="new-account" className="text-[18px] font-bold">حساب جديد</h2>
      {created && <div className="mt-3"><p className="mb-2">حساب {created.name} جاهز.</p><OneTimePassword email={created.email} password={created.password} /></div>}
      <form action={action} className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => action(data));
        }}>
        <label className="block">
          <span className="font-semibold">الدور</span>
          <select name="role" value={role} onChange={(e) => setRole(e.target.value)} className="field mt-1.5">
            {roles.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {role === "doctor" && (
          <label className="block">
            <span className="font-semibold">أنهي دكتور؟</span>
            <select name="doctor" required value={doctor} className="field mt-1.5"
              onChange={(e) => { setDoctor(e.target.value); setName(doctors.find((d) => d.id === e.target.value)?.name ?? ""); }}>
              <option value="">اختار من دكاترة العيادة</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            {doctors.length === 0 && <span className="mt-1 block text-[15px] text-muted">كل دكاترة العيادة ليهم حسابات.</span>}
          </label>
        )}
        <label className="block">
          <span className="font-semibold">الاسم</span>
          <input name="name" required value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" className="field mt-1.5" />
        </label>
        <label className="block">
          <span className="font-semibold">الإيميل</span>
          <input name="email" type="email" required dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" className="field mt-1.5 text-start" />
        </label>
        {state?.problem && <p role="alert" className="rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{state.problem}</p>}
        <button type="submit" disabled={pending} className="btn btn-gold w-full">{pending ? "بنعمل الحساب…" : "اعمل الحساب"}</button>
      </form>
    </section>
  );
}
