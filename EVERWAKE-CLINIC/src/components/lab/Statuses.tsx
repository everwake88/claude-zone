import type { OrderStatus } from "@/lib/desk-lab";
import { clockText } from "@/lib/lab";

const LOOK: Record<OrderStatus["status"], { label: string; look: string }> = {
  ordered: { label: "مستني السحب", look: "bg-caution-wash text-caution" },
  in_progress: { label: "في المعمل", look: "bg-sunk text-navy" },
  ready: { label: "النتيجة جاهزة", look: "bg-positive-wash text-positive" },
};

/** What the front desk needs when a patient calls: where the tests have got to. */
export function Statuses({ orders, timezone, now }: { orders: OrderStatus[]; timezone: string; now: number }) {
  return (
    <ul className="mt-5 max-w-3xl overflow-hidden rounded-panel bg-white">
      {orders.map((o) => (
        <li key={o.id} className="flex items-center justify-between gap-x-4 border-t border-line px-4 py-3 first:border-t-0">
          <div className="min-w-0">
            <h2 className="font-semibold"><bdi>{o.patient}</bdi></h2>
            <p className="text-[15px] text-muted">
              طلب <bdi dir="ltr">{o.code}</bdi> من {o.doctor}، {o.readyAt ? `جاهزة من ${clockText(o.readyAt, timezone, now)}` : `اتطلبت ${clockText(o.at, timezone, now)}`}
            </p>
          </div>
          <span className={`shrink-0 rounded-control px-2.5 py-0.5 text-[15px] font-semibold ${LOOK[o.status].look}`}>{LOOK[o.status].label}</span>
        </li>
      ))}
    </ul>
  );
}
