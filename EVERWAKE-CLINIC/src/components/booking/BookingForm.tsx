"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { book, type BookState, type FieldName } from "@/app/c/[clinic]/actions";

type Option = { at: string; label: string };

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
        <div role="alert" tabIndex={-1} data-lost={lost || undefined} className="rounded-panel bg-caution-wash p-4 outline-none">
          <h2 className="text-[18px] font-bold">
            {lost ? "الميعاد ده اتحجز قبلك بلحظات" : "تمام، ده ميعادك الجديد"}
          </h2>
          {choices.length > 0 ? (
            <>
              <p className="mt-1 text-[16px]">
                {lost ? "اختار ميعاد تاني من نفس اليوم، واللي كتبته موجود زي ما هو." : "كمّل بياناتك ودوس احجز."}
              </p>
              <div role="radiogroup" aria-label="مواعيد تانية في نفس اليوم" className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(78px,1fr))] gap-2">
                {choices.map((o) => {
                  const on = Date.parse(o.at) === Date.parse(at);
                  return (
                    <button key={o.at} type="button" role="radio" aria-checked={on} onClick={() => setAt(new Date(o.at).toISOString())}
                      className={`slot slot-free ${on ? "!border-navy !bg-navy text-white" : ""}`}>
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="mt-1 text-[16px]">
              مفيش مواعيد تانية مع الدكتور في اليوم ده. <Link href={otherDays} className="link font-semibold">شوف يوم تاني</Link>
            </p>
          )}
        </div>
      )}

      <Field label={forDesk ? "اسم المريض بالكامل" : "الاسم بالكامل"} {...field("name")} autoComplete={forDesk ? "off" : "name"} maxLength={80} />
      <div className="grid gap-6 sm:grid-cols-[1fr_140px]">
        <Field label="رقم الموبايل" hint="اللي عليه واتساب" {...field("phone")} type="tel" inputMode="tel" autoComplete={forDesk ? "off" : "tel"} dir="ltr" maxLength={20} />
        <Field label="السن" hint="بالسنين" {...field("age")} inputMode="numeric" autoComplete="off" maxLength={3} />
      </div>
      <Field label={forDesk ? "الشكوى (اختياري)" : "حابب تحكي عن الشكوى؟ (اختياري)"} hint={forDesk ? undefined : "الدكتور بس اللي هيقراها"}
        {...field("complaint")} multiline maxLength={1000} />

      <div>
        <label className="flex min-h-11 items-start gap-3">
          <input type="checkbox" name="consent" checked={values.consent} aria-invalid={Boolean(errors.consent) || undefined}
            aria-describedby={errors.consent ? "consent-error" : undefined}
            onChange={(e) => setValues((v) => ({ ...v, consent: e.target.checked }))}
            className="mt-1 size-6 shrink-0" />
          <span>
            {forDesk
              ? "المريض موافق إن الدكتور يستخدم مساعد ذكي يكتب ملاحظات الكشف، وإن العيادة تحفظ بياناته للمتابعة."
              : "موافق إن الدكتور يستخدم مساعد ذكي يكتب ملاحظات الكشف، وإن العيادة تحفظ بياناتي عشان تتابع معايا."}
          </span>
        </label>
        {errors.consent && <p id="consent-error" className="mt-1.5 text-[15px] font-semibold text-critical">{errors.consent}</p>}
      </div>

      {state?.problem && (
        <p role="alert" tabIndex={-1} data-problem className="rounded-control bg-critical-wash px-4 py-3 font-semibold text-critical">{state.problem}</p>
      )}

      <button type="submit" disabled={pending || lost} className="btn btn-gold min-h-14 w-full text-[18px]">
        {pending ? "بنسجل الحجز…" : lost ? "اختار ميعاد الأول" : "احجز الميعاد"}
      </button>
    </form>
  );
}

type FieldProps = {
  label: string; hint?: string; name: string; value: string; error?: string; multiline?: boolean;
  onChange: (value: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "name">;

function Field({ label, hint, error, value, onChange, multiline, ...input }: FieldProps) {
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  const shared = { id, value, name: input.name, maxLength: input.maxLength, "aria-invalid": Boolean(error) || undefined, "aria-describedby": described };
  return (
    <div>
      <label htmlFor={id} className={multiline ? "block" : "flex items-baseline justify-between gap-3"}>
        <span className="font-semibold">{label}</span>
        {hint && <span id={`${id}-hint`} className={`text-[15px] text-muted ${multiline ? "block" : ""}`}>{hint}</span>}
      </label>
      {multiline ? (
        <textarea {...shared} rows={3} onChange={(e) => onChange(e.target.value)} className="field mt-1.5 resize-y" />
      ) : (
        <input {...input} {...shared} onChange={(e) => onChange(e.target.value)} 
          // Arabic digits typed in groups would otherwise show the groups back to front.
          className={`field mt-1.5 ${input.type === "tel" ? "text-end [unicode-bidi:bidi-override]" : ""}`} />
      )}
      {error && <p id={`${id}-error`} className="mt-1.5 text-[15px] font-semibold text-critical">{error}</p>}
    </div>
  );
}
