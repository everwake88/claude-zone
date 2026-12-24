import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/desk/PrintButton";
import { FLAG } from "@/components/lab/Values";
import { toArabicDigits } from "@/lib/arabic";
import { loadOrder, noteOpened } from "@/lib/desk-lab";
import { ageText } from "@/lib/lab";
import { requireStaff } from "@/lib/session";
import { dateOf, longDate } from "@/lib/time";

export const metadata = { title: "ورقة النتيجة" };
const clock = () => Date.now();

/** What the patient takes home from the lab. Only what the lab doctor approved is on it. */
export default async function SheetPage({ params }: PageProps<"/desk/lab/[order]/sheet">) {
  const staff = await requireStaff("lab_staff", "lab_doctor");
  const order = await loadOrder((await params).order);
  if (!order) notFound();
  const done = order.items.filter((i) => i.status === "ready" || i.status === "delivered");
  await noteOpened(staff, done.map((i) => i.id));
  const tz = staff.clinic.timezone;
  const approver = [...new Set(done.map((i) => i.approved_by).filter(Boolean))].join("، ");
  const day = (at: string) => `${longDate(dateOf(at, tz))} ${toArabicDigits(dateOf(at, tz).slice(0, 4))}`;
  const facts = [["المريض", order.patient], ["السن", ageText(order.birth_year, clock())], ["رقم الطلب", String(order.code)], ["الدكتور", order.doctor], ["التاريخ", day(order.ready_at ?? order.ordered_at)]];
  const missing = order.items.length - done.length;
  const files = done.filter((i) => i.file);
  return (
    <>
      <div className="print:hidden">
        <Link href={`/desk/lab/${order.id}`} className="btn btn-quiet btn-sm -ms-2 mb-2"><ChevronRight aria-hidden size={18} /> <bdi>{order.patient}</bdi></Link>
        <div className="flex max-w-3xl flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="max-w-prose">
            <h1 className="text-[26px] font-bold">ورقة النتيجة</h1>
            {missing > 0 && <p className="text-caution">فيه {missing === 1 ? "تحليل" : "تحاليل"} لسه متعتمدش، فمش مكتوب هنا.</p>}
            {files.length > 0 && <p className="text-muted">{files.map((i) => i.name).join("، ")}: النتيجة في ملف لوحده، افتحه واطبعه من صفحة الطلب.</p>}
          </div>
          {done.length > 0 && <PrintButton>اطبع الورقة</PrintButton>}
        </div>
      </div>
      <style>{`@page { size: A4; margin: 16mm } @media print { html, body { background: #fff } }`}</style>
      {done.length === 0 ? <p className="mt-6 max-w-3xl rounded-panel bg-white p-6 text-muted print:hidden">لسه مفيش نتيجة اعتمدها دكتور المعمل.</p> : (
        <article className="mt-6 max-w-3xl rounded-panel bg-white p-6 sm:p-8 print:mt-0 print:max-w-none print:p-0">
          <p className="text-[22px] font-bold">{staff.clinic.name}</p>
          <p className="text-muted">نتيجة تحاليل</p>
          <dl className="mt-5 flex flex-wrap gap-x-8 gap-y-1 border-y border-line py-3">
            {facts.map(([k, v]) => v && <div key={k} className="flex gap-1.5"><dt className="text-muted">{k}</dt><dd className="font-semibold"><bdi>{v}</bdi></dd></div>)}
          </dl>
          <table className="mt-4 w-full text-start">
            <thead className="text-[15px] text-muted">
              <tr>{["التحليل", "النتيجة", "الطبيعي"].map((h) => <th key={h} scope="col" className="py-2 pe-4 text-start font-normal">{h}</th>)}</tr>
            </thead>
            {done.map((i) => {
              const values = i.values.items ?? [];
              const alone = values.length === 1 && !values[0]!.label;
              return (
                <tbody key={i.id} className="break-inside-avoid border-t border-line">
                  {!alone && <tr><th scope="rowgroup" colSpan={3} className="pt-2.5 pb-1 text-start font-bold">{i.name}{values.length === 0 && <span className="font-normal text-muted">، النتيجة في الملف المرفق</span>}</th></tr>}
                  {values.map((v, n) => (
                    <tr key={n}>
                      <th scope="row" className={`py-1.5 pe-4 text-start ${alone ? "font-bold" : "font-normal"}`}>{alone ? i.name : v.label || "النتيجة"}</th>
                      <td className="py-1.5 pe-4"><bdi dir="ltr" className="font-semibold">{v.value}{v.unit && ` ${v.unit}`}</bdi>{v.flag && <span className="font-semibold"> ({FLAG[v.flag]})</span>}</td>
                      <td className="py-1.5"><bdi dir="ltr">{v.range}</bdi></td>
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
          <p className="mt-8 border-t border-line pt-3">{approver && <>مراجعة واعتماد: <span className="font-semibold">{approver}</span></>}</p>
        </article>
      )}
    </>
  );
}
