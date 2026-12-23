import type { Place } from "@/lib/turn";
import { aheadText, estimateText } from "@/lib/turn";

const SHOWN = 7;

/** The patient's place in today's line, on the clinic's navy card. */
export function LivePlace({ place, timezone }: { place: Place & { ahead: number }; timezone: string }) {
  const { ahead, at, next, running } = place;
  return (
    <div>
      <p className="mt-6 text-[38px] leading-[1.3] font-bold">{next ? "الدور الجاي دورك" : aheadText(ahead)}</p>
      <p className="mt-1 text-[19px] text-gold-bright">
        {running && at ? estimateText(at, timezone) : "الوقت هيبان أول ما الدور يمشي"}
      </p>
      {/* The line itself, from the doctor's door: everyone before them, then them. */}
      <div aria-hidden className="mt-5 flex items-center gap-1.5">
        {ahead > SHOWN && <span className="text-[19px] leading-none text-on-navy">…</span>}
        {Array.from({ length: Math.min(ahead, SHOWN) }, (_, i) => (
          <span key={i} className="size-6 shrink-0 rounded-full bg-navy-line" />
        ))}
        <span className="ms-0.5 rounded-full bg-gold-bright px-3 text-[15px] leading-8 font-bold text-navy-deep">إنت</span>
      </div>
    </div>
  );
}
