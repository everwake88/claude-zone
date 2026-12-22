import { ChevronRight } from "lucide-react";
import Link from "next/link";

/** The navy top of every booking step: the way back, the clinic, the step's title. */
export function BookingBar({ back, backLabel, clinic, wide = true, children }: {
  back: string; backLabel: string; clinic: string; wide?: boolean; children: React.ReactNode;
}) {
  return (
    <header className="bg-navy pt-3 pb-6 text-white">
      <div className={`mx-auto px-5 ${wide ? "max-w-4xl" : "max-w-2xl"}`}>
        <div className="flex min-h-11 items-center justify-between gap-4 text-[15px]">
          <Link href={back} className="-ms-2 flex min-h-11 items-center gap-1 rounded-control px-2 font-semibold">
            <ChevronRight aria-hidden size={20} /> {backLabel}
          </Link>
          <span className="truncate text-on-navy">{clinic}</span>
        </div>
        <div className="mt-3">{children}</div>
      </div>
    </header>
  );
}
