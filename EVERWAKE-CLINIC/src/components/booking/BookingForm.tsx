"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { book, type BookState, type FieldName } from "@/app/c/[clinic]/actions";
import { Consent, consentText, Field } from "./fields";
import { OtherTimes, type Option } from "./OtherTimes";

export function BookingForm({ clinic, doctor, at: firstAt, request, source, forDesk, taken, others, otherDays }: {
  clinic: string; doctor: string; at: string; request: string; source: string | null; forDesk: boolean;
  taken: boolean; others: Option[]; otherDays: string;
}) {
  const [state, action, pending] = useActionState<BookState, FormData>(book, null);
  const [at, setAt] = useState(firstAt);
  const [values, setValues] = useState({ name: "", phone: "", age: "", complaint: "", consent: false });
  const form = useRef<HTMLFormElement>(null);

  const errors = state?.errors ?? {};
  const choices = state?.others ?? (taken ? others : null);
  const lost = choices !== null && !choices.some((o) => Date.parse(o.at) === Date.parse(at));

  useEffect(() => {
    if (!state) return;
    form.current?.querySelector<HTMLElement>("[data-lost], [aria-invalid=true], [data-problem]")?.focus();
  }, [state]);

  const field = (name: Exclude<FieldName, "consent">) => ({
    name,
    value: values[name],
    error: errors[name],
    onChange: (value: string) => setValues((v) => ({ ...v, [name]: value })),
  });

  return (
    // React empties a form once its action has run. Sending it by hand keeps what was typed,
    // the consent tick included; `action` still works before the script loads.
    <form ref={form} action={action} noValidate className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}>
      <input type="hidden" name="clinic" value={clinic} />
      <input type="hidden" name="doctor" value={doctor} />
      <input type="hidden" name="at" value={at} />
      <input type="hidden" name="request" value={request} />
      <input type="hidden" name="src" value={source ?? ""} />

      {choices && (
        <OtherTimes choices={choices} lost={lost} at={at} onPick={setAt} otherDays={otherDays}
          title={lost ? "الميعاد ده اتحجز قبلك بلحظات" : "تمام، ده ميعادك الجديد"}
          note={lost ? "اختار ميعاد تاني من نفس اليوم، واللي كتبته موجود زي ما هو." : "كمّل بياناتك ودوس احجز."} />
      )}

      <Field label={forDesk ? "اسم المريض بالكامل" : "الاسم بالكامل"} {...field("name")} autoComplete={forDesk ? "off" : "name"} maxLength={80} />
      <div className="grid gap-6 sm:grid-cols-[1fr_140px]">
        <Field label="رقم الموبايل" hint="اللي عليه واتساب" {...field("phone")} type="tel" inputMode="tel" autoComplete={forDesk ? "off" : "tel"} dir="ltr" maxLength={20} />
        <Field label="السن" hint="بالسنين" {...field("age")} inputMode="numeric" autoComplete="off" maxLength={3} />
      </div>
      <Field label={forDesk ? "الشكوى (اختياري)" : "حابب تحكي عن الشكوى؟ (اختياري)"} hint={forDesk ? undefined : "الدكتور بس اللي هيقراها"}
        {...field("complaint")} multiline maxLength={1000} />

      <Consent checked={values.consent} error={errors.consent} onChange={(consent) => setValues((v) => ({ ...v, consent }))}>
        {consentText(forDesk)}
      </Consent>

      {state?.problem && (
        <p role="alert" tabIndex={-1} data-problem className="rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{state.problem}</p>
      )}

      <button type="submit" disabled={pending || lost} className="btn btn-gold min-h-14 w-full text-[18px]">
        {pending ? "بنسجل الحجز…" : lost ? "اختار ميعاد الأول" : "احجز الميعاد"}
      </button>
    </form>
  );
}
