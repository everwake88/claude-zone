import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/desk/PrintButton";
import { Qr } from "@/components/Qr";
import { loadOrder } from "@/lib/desk-lab";
import { ageText, type LabItemFull, type LabOrder } from "@/lib/lab";
import { requireStaff } from "@/lib/session";
import { siteUrl } from "@/lib/site";

export const metadata = { title: "ليبلات العينات" };
const clock = () => Date.now();

/** One sticker for each tube. Its code opens the order: from the search box, or from any phone's camera. */
export default async function LabelsPage({ params }: PageProps<"/desk/lab/[order]/labels">) {
  await requireStaff("lab_staff", "lab_doctor");
  const order = await loadOrder((await params).order);
  if (!order) notFound();
  const items = order.items.filter((i) => !["ready", "delivered"].includes(i.status));
  const site = await siteUrl();
  const age = ageText(order.birth_year, clock());
  const labels = items.map((i) => <Label key={i.id} order={order} item={i} age={age} link={`${site}/desk/lab?find=${i.sample}`} />);
  return (
    <>
      <div className="print:hidden">
        <Link href={`/desk/lab/${order.id}`} className="btn btn-quiet btn-sm -ms-2 mb-2"><ChevronRight aria-hidden size={18} /> <bdi>{order.patient}</bdi></Link>
        <div className="flex max-w-4xl flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div>
            <h1 className="text-[26px] font-bold">ليبلات العينات</h1>
            <p className="max-w-prose text-muted">ليبل لكل أنبوبة، ٥٠ في ٢٥ مللي. امسح الكود بالموبايل أو اكتبه في البحث، يفتحلك طلب المريض.</p>
          </div>
          {items.length > 0 && <PrintButton>اطبع الليبلات</PrintButton>}
        </div>
        {items.length === 0 && <p className="mt-6 max-w-3xl rounded-panel bg-white p-6 text-muted">كل عينات الطلب ده نتيجتها طلعت.</p>}
        <div className="mt-6 flex flex-wrap gap-3">{labels}</div>
      </div>
      <div aria-hidden className="hidden print:block">
        <style>{`@page { size: 50mm 25mm; margin: 0 } @media print { html, body { background: #fff } }`}</style>
        {labels}
      </div>
    </>
  );
}

function Label({ order, item, age, link }: { order: LabOrder<LabItemFull>; item: LabItemFull; age: string | null; link: string }) {
  return (
    <div className="flex h-[25mm] w-[50mm] items-center gap-[1.5mm] overflow-hidden bg-white p-[1.5mm] text-navy break-after-page last:break-after-auto">
      <div className="min-w-0 flex-1 leading-[1.3]">
        <p className="line-clamp-2 text-[9pt] font-bold"><bdi>{order.patient}</bdi></p>
        <p className="truncate text-[7pt]">{age}</p>
        <p dir="ltr" className="text-[12pt] leading-[1.2] font-bold rtl:text-right">{item.sample}</p>
        {/* A tube is carried about: what is only told in person isn't written on it. */}
        <p dir="ltr" className="truncate text-[7pt] rtl:text-right">{item.sensitive ? "" : item.code}</p>
      </div>
      <Qr text={link} label={`كود العينة ${item.sample}`} className="w-[19mm] shrink-0" />
    </div>
  );
}
