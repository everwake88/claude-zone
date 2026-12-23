"use client";

import { useId } from "react";

type FieldProps = {
  label: string; hint?: string; name: string; value: string; error?: string; multiline?: boolean;
  onChange: (value: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "name">;

export function Field({ label, hint, error, value, onChange, multiline, ...input }: FieldProps) {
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

export function Consent({ checked, error, onChange, children }: {
  checked: boolean; error?: string; onChange: (checked: boolean) => void; children: React.ReactNode;
}) {
  return (
    <div>
      <label className="flex min-h-11 items-start gap-3">
        <input type="checkbox" name="consent" checked={checked} aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? "consent-error" : undefined} onChange={(e) => onChange(e.target.checked)}
          className="mt-1 size-6 shrink-0" />
        <span>{children}</span>
      </label>
      {error && <p id="consent-error" className="mt-1.5 text-[15px] font-semibold text-critical">{error}</p>}
    </div>
  );
}

export function consentText(forDesk: boolean): string {
  return forDesk
    ? "المريض موافق إن الدكتور يستخدم مساعد ذكي يكتب ملاحظات الكشف، وإن العيادة تحفظ بياناته للمتابعة."
    : "موافق إن الدكتور يستخدم مساعد ذكي يكتب ملاحظات الكشف، وإن العيادة تحفظ بياناتي عشان تتابع معايا.";
}

/** Any of a few answers, as boxes to press, like the times on the day page. */
export function Choice({ label, name, value, options, onChange, wide = false }: {
  label: string; name: string; value: string; options: { value: string; label: string }[];
  onChange: (value: string) => void; wide?: boolean;
}) {
  return (
    <fieldset>
      <legend className="font-semibold">{label}</legend>
      <div className={`mt-2 grid gap-2 ${wide ? "" : "grid-cols-2 sm:grid-cols-4"}`}>
        {options.map((o) => (
          <label key={o.value} className={`slot slot-free cursor-pointer has-checked:border-navy has-checked:bg-navy has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-gold ${wide ? "justify-start px-4 text-start whitespace-normal" : ""}`}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
