"use client";

import "./globals.css";

/** When even the page's frame failed. Keep it plain: nothing else may be loaded by now. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <main className="mx-auto max-w-lg px-5 pt-24 text-[17px]">
          <h1 className="text-[28px] font-bold">الصفحة مفتحتش</h1>
          <p className="mt-2 text-muted">مفيش حاجة ضاعت: أي حجز اتسجل لسه موجود. جرب تاني.</p>
          <button type="button" onClick={reset} className="btn btn-gold mt-6">افتحها تاني</button>
        </main>
      </body>
    </html>
  );
}
