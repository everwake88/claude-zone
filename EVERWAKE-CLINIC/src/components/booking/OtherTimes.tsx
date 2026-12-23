import Link from "next/link";

export type Option = { at: string; label: string };

/** Someone else got the time first: the doctor's other free times that day, one tap away. */
export function OtherTimes({ choices, lost, at, onPick, otherDays, title, note }: {
  choices: Option[]; lost: boolean; at: string; onPick: (at: string) => void; otherDays: string; title: string; note: string;
}) {
  return (
    <div role="alert" tabIndex={-1} data-lost={lost || undefined} className="rounded-panel bg-caution-wash p-4 outline-none">
      <h2 className="text-[18px] font-bold">{title}</h2>
      {choices.length > 0 ? (
        <>
          <p className="mt-1 text-[16px]">{note}</p>
          <div role="radiogroup" aria-label="مواعيد تانية في نفس اليوم" className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(78px,1fr))] gap-2">
            {choices.map((o) => {
              const on = Date.parse(o.at) === Date.parse(at);
              return (
                <button key={o.at} type="button" role="radio" aria-checked={on} onClick={() => onPick(new Date(o.at).toISOString())}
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
  );
}
