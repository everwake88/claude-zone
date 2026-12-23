"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { joinWaitlist, waitWithBooking, type WaitState } from "@/app/c/[clinic]/actions";
import { Choice, Consent, consentText, Field } from "./fields";

const PARTS = [
  { value: "any", label: "أي وقت" }, { value: "morning", label: "الصبح" },
  { value: "afternoon", label: "بعد الضهر" }, { value: "evening", label: "بالليل" },
];

/** @param booking the token of a booking they already have: then only the days are asked. */
export function WaitForm({ clinic, doctor, days, source, forDesk, booking, dayPage }: {
  clinic: string; doctor: string; days: { value: string; label: string }[]; source: string | null; forDesk: boolean;
  booking: string | null; dayPage: string;
}) {
  const [state, action, pending] = useActionState<WaitState, FormData>(
    (before, data) => booking
      ? waitWithBooking(clinic, booking, { doctor, days: String(data.get("days")), preference: String(data.get("preference")) })
      : joinWaitlist(before, data), null);
  const [values, setValues] = useState({ days: days[0]!.value, preference: "any", name: "", phone: "", age: "", consent: false });
  const form = useRef<HTMLFormElement>(null);
  const errors = state?.errors ?? {};
  useEffect(() => {
    if (state) form.current?.querySelector<HTMLElement>("[aria-invalid=true], [data-problem]")?.focus();
  }, [state]);

  const set = (key: keyof typeof values) => (value: string) => setValues((v) => ({ ...v, [key]: value }));
  const field = (name: "name" | "phone" | "age") => ({ name, value: values[name], error: errors[name], onChange: set(name) });

  return (
    // By hand, not `action`: React would empty the form after each try.
    <form ref={form} noValidate className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}>
      <input type="hidden" name="clinic" value={clinic} />
      <input type="hidden" name="doctor" value={doctor} />
      <input type="hidden" name="src" value={source ?? ""} />

      <Choice wide label="مستني ميعاد إمتى؟" name="days" value={values.days} options={days} onChange={set("days")} />
      <Choice label="أنهي وقت يناسبك؟" name="preference" value={values.preference} options={PARTS} onChange={set("preference")} />

      {!booking && (
        <>
          <Field label={forDesk ? "اسم المريض بالكامل" : "الاسم بالكامل"} {...field("name")} autoComplete={forDesk ? "off" : "name"} maxLength={80} />
          <div className="grid gap-6 sm:grid-cols-[1fr_140px]">
            <Field label="رقم الموبايل" hint="اللي عليه واتساب" {...field("phone")} type="tel" inputMode="tel" autoComplete={forDesk ? "off" : "tel"} dir="ltr" maxLength={20} />
            <Field label="السن" hint="بالسنين" {...field("age")} inputMode="numeric" autoComplete="off" maxLength={3} />
          </div>
          <Consent checked={values.consent} error={errors.consent} onChange={(consent) => setValues((v) => ({ ...v, consent }))}>
            {consentText(forDesk)}
          </Consent>
        </>
      )}

      {state?.free && (
        <p role="alert" tabIndex={-1} data-problem className="rounded-control bg-positive-wash px-4 py-3 outline-none">
          فضي ميعاد في اليوم ده دلوقتي حالًا. <Link href={dayPage} className="link font-semibold">احجزه على طول</Link>
        </p>
      )}
      {state?.problem && (
        <p role="alert" tabIndex={-1} data-problem className="rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{state.problem}</p>
      )}
      <button type="submit" disabled={pending} className="btn btn-gold min-h-14 w-full text-[18px]">
        {pending ? "بنضيفك…" : forDesk ? "ضيفه للقايمة" : "ضيفني للقايمة"}
      </button>
    </form>
  );
}
