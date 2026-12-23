"use client";

import { useState } from "react";

/** Where the reply is written. Enter sends on a computer; on a phone it makes a new line. */
export function Composer({ label, placeholder, button, busy = false, hint, gold = true, before, onSend }: {
  label: string; placeholder: string; button: string; hint?: React.ReactNode; gold?: boolean; before?: React.ReactNode;
  /** Nothing can be sent for now. Not for other work on the page: Enter would do nothing, and look as if it had. */
  busy?: boolean;
  /** Resolves to true when it was sent, and the box is emptied. */
  onSend: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const send = async () => {
    const written = text.trim();
    if (!written || busy) return;
    setText("");
    // Didn't go: what they wrote comes back rather than being lost.
    if (!(await onSend(written))) setText((now) => now || written);
  };
  return (
    <form className="border-t border-line bg-white px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-5" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {before}
      <div className="flex items-end gap-2">
        <textarea aria-label={label} placeholder={placeholder} value={text} rows={1} maxLength={4000} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || !window.matchMedia("(pointer: fine)").matches) return;
            e.preventDefault();
            void send();
          }}
          className="field field-sizing-content max-h-40 min-h-11 resize-none py-[7px] text-[16px]" />
        <button type="submit" disabled={busy || !text.trim()} className={`btn shrink-0 ${gold ? "btn-gold" : "btn-plain"}`}>{button}</button>
      </div>
      {hint && <p className="mt-1.5 text-[14px] text-muted">{hint}</p>}
    </form>
  );
}
