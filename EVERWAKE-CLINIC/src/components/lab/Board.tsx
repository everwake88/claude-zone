import Link from "next/link";
import { moveSamples } from "@/app/desk/(app)/lab/actions";
import { toArabicDigits } from "@/lib/arabic";
import { clockText, inStage, isLate, STAGES, type LabItem, type LabOrder, type Stage } from "@/lib/lab";
import { StepButton } from "./StepButton";

/** Five columns from the doctor's request to the patient's result; on a narrow screen, one at a time. */
export function Board({ orders, shown, timezone, now }: { orders: LabOrder[]; shown: Stage; timezone: string; now: number }) {
  const stages = STAGES.map((s) => ({ ...s, cards: inStage(orders, s.key) }));
  return (
    <>
      <nav aria-label="مراحل العينات" className="mt-5 flex flex-wrap gap-2 xl:hidden">
        {stages.map((s) => {
          const on = s.key === shown;
          return (
            <Link key={s.key} href={`/desk/lab?stage=${s.key}`} scroll={false} aria-current={on || undefined} className={`btn btn-sm min-h-11 shrink-0 ${on ? "bg-navy text-white" : "bg-white"}`}>
              {s.title} <span className={on ? "text-on-navy" : "text-muted"}>{toArabicDigits(s.cards.length)}</span>
            </Link>
          );
        })}
      </nav>
      <div className="mt-4 grid items-start gap-3 xl:mt-6 xl:grid-cols-5">
        {stages.map((s) => (
          <section key={s.key} aria-labelledby={`stage-${s.key}`} className={`min-w-0 ${s.key === shown ? "" : "max-xl:hidden"}`}>
            <h2 id={`stage-${s.key}`} className="mb-2 px-1 text-[17px] font-bold max-xl:sr-only">
              {s.title} <span className="font-normal text-muted">{toArabicDigits(s.cards.length)}</span>
            </h2>
            {s.cards.length === 0
              ? <p className="px-1 py-2 text-[15px] text-muted">{EMPTY[s.key]}</p>
              : <ul className="space-y-2.5 max-xl:grid max-xl:gap-2.5 max-xl:space-y-0 md:max-xl:grid-cols-2">{s.cards.map((c) => <Card key={c.order.id} {...c} stage={s.key} timezone={timezone} now={now} />)}</ul>}
          </section>
        ))}
      </div>
    </>
  );
}

const EMPTY: Record<Stage, string> = {
  ordered: "أول ما دكتور يطلب تحليل هيظهر هنا.", collected: "مفيش عينات مستنية.", processing: "مفيش تحليل شغال.",
  review: "مفيش نتايج مستنية مراجعة.", ready: "مفيش نتايج مستنية التسليم.",
};

function Card({ order, items, stage, timezone, now }: { order: LabOrder; items: LabItem[]; stage: Stage; timezone: string; now: number }) {
  const late = items.some((i) => isLate(i, now));
  const due = items.map((i) => i.expected_at).filter((at) => at !== null).sort()[0];
  const rest = order.items.length - items.length;
  const returned = stage === "processing" && items.some((i) => i.note);
  const time = stage === "ordered" ? `اتطلبت ${clockText(order.ordered_at, timezone, now)}`
    : stage === "ready" ? (order.ready_at ? `جاهزة من ${clockText(order.ready_at, timezone, now)}` : "الباقي لسه في المعمل")
    : due && `${late ? "اتأخرت، كانت على" : "تطلع على"} ${clockText(due, timezone, now)}`;
  return (
    <li className="relative rounded-control bg-white p-3.5 has-[a:hover]:bg-gold-wash/60">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="min-w-0 font-semibold">
          <Link href={`/desk/lab/${order.id}`} className="after:absolute after:inset-0 after:rounded-control"><bdi>{order.patient}</bdi></Link>
        </h3>
        <span dir="ltr" className="shrink-0 text-[14px] text-muted">{order.code}</span>
      </div>
      <p className="text-[15px] leading-relaxed">{items.map((i) => i.name).join("، ")}</p>
      {returned && <p className="text-[15px] font-semibold text-caution">رجعت من المراجعة</p>}
      <p className={`text-[15px] ${late ? "font-semibold text-critical" : "text-muted"}`}>{time}</p>
      {rest > 0 && stage !== "ready" && <p className="text-[14px] text-muted">ومعاها {rest === 1 ? "تحليل" : `${toArabicDigits(rest)} تحاليل`} في مرحلة تانية</p>}
      {stage === "collected" && (
        <div className="relative z-10 mt-2 flex flex-wrap gap-2">
          <StepButton run={moveSamples.bind(null, order.id, "processing", items.map((i) => i.id), undefined)} busy="ثانية…" label={`ابدأ تحليل عينات ${order.patient}`} className="btn btn-plain btn-sm">ابدأ التحليل</StepButton>
        </div>
      )}
    </li>
  );
}
