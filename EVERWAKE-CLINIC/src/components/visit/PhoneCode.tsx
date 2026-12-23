"use client";

import { useEffect, useState } from "react";
import { micQr } from "@/app/desk/(app)/visit/actions";

/** A code for the doctor's phone. It lives two minutes, so a new one is drawn before this one dies. */
export function PhoneCode({ visit }: { visit: string }) {
  const [qr, setQr] = useState<{ size: number; path: string } | null>();
  useEffect(() => {
    let gone = false;
    const draw = () => void micQr(visit).then((q) => { if (!gone) setQr(q); }, () => { if (!gone) setQr(null); });
    draw();
    const timer = setInterval(draw, 100_000);
    return () => { gone = true; clearInterval(timer); };
  }, [visit]);
  return (
    <div className="flex flex-wrap items-center gap-5">
      {qr
        ? <svg viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`} className="size-44 shrink-0" role="img" aria-label="كود المايك"><path d={qr.path} fill="var(--color-navy)" shapeRendering="crispEdges" /></svg>
        : <div className={`size-44 shrink-0 ${qr === undefined ? "skeleton" : ""}`}>{qr === null && <p className="text-muted">الكود مطلعش. اقفل المربع ده وافتحه تاني.</p>}</div>}
      <ol className="min-w-52 flex-1 [list-style-type:arabic-indic] space-y-1.5 ps-5 marker:text-muted">
        <li>افتح كاميرا موبايلك على الكود.</li>
        <li>ادخل بنفس حسابك، أول مرة بس.</li>
        <li>دوس «شغّل المايك»، وحط الموبايل على المكتب بينكم.</li>
      </ol>
    </div>
  );
}
