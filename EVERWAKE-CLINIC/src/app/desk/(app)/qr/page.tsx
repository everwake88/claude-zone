import { Download } from "lucide-react";
import { CopyButton } from "@/components/desk/CopyButton";
import { PrintButton } from "@/components/desk/PrintButton";
import { QR_PLACES, bookingLink, qrPath } from "@/lib/qr";
import { requireStaff } from "@/lib/session";
import { siteUrl } from "@/lib/site";

export default async function QrPage() {
  const { clinic } = await requireStaff("owner", "secretary");
  const site = await siteUrl();
  const [card, ...social] = QR_PLACES.map((p) => ({ ...p, link: bookingLink(site, clinic.slug, p.source) }));
  const face = <Card clinic={clinic.name} link={card!.link} />;

  return (
    <>
      <div className="print:hidden">
        <h1 className="text-[26px] font-bold">كروت الحجز</h1>
        <p className="max-w-prose text-muted">كل كود بيفتح نفس صفحة الحجز، وبيسجل المريض جه منين. استخدم كل واحد في مكانه.</p>

        <section aria-labelledby="card" className="mt-6 grid max-w-5xl items-center gap-6 rounded-panel bg-white p-5 sm:p-7 md:grid-cols-[auto_1fr]">
          <div className="w-full max-w-[85mm] rounded-control border border-line">{face}</div>
          <div>
            <h2 id="card" className="text-[20px] font-bold">{card!.name}</h2>
            <p className="mt-1 text-muted">{card!.use} الورقة A4 بتطلع ١٠ كروت بالمقاس العادي، ٨٥ في ٥٥ مللي.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <PrintButton />
              <a href="/desk/qr/qr" download className="btn btn-plain"><Download aria-hidden size={18} /> نزّل الكود صورة</a>
              <CopyButton text={card!.link} label="انسخ اللينك" />
            </div>
          </div>
        </section>

        <h2 className="mt-9 text-[20px] font-bold">للسوشيال ميديا</h2>
        <ul className="mt-3 grid max-w-5xl gap-3 md:grid-cols-3">
          {social.map((p) => (
            <li key={p.source} className="flex flex-col rounded-panel bg-white p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="font-semibold">{p.name}</h3>
                  <p className="mt-0.5 text-[15px] text-muted">{p.use}</p>
                </div>
                <Qr text={p.link} className="size-22 shrink-0" />
              </div>
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                <CopyButton text={p.link} label="انسخ اللينك" />
                <a href={`/desk/qr/${p.source}`} download aria-label={`نزّل كود ${p.name} صورة`} className="btn btn-plain px-3"><Download aria-hidden size={18} /></a>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* A4: two columns of five business cards, with light cutting lines. */}
      <div aria-hidden className="hidden print:grid print:grid-cols-[85mm_85mm] print:justify-center">
        <style>{`@page { size: A4; margin: 10mm 0 } @media print { html { background: #fff } }`}</style>
        {Array.from({ length: 10 }, (_, i) => <div key={i} className="break-inside-avoid outline-[0.2mm] outline-line outline-solid">{face}</div>)}
      </div>
    </>
  );
}

function Card({ clinic, link }: { clinic: string; link: string }) {
  return (
    <div className="flex aspect-[85/55] w-full items-center gap-[4%] px-[6%] text-navy">
      <div className="min-w-0 flex-1">
        <p className="text-[17px] leading-snug font-bold">{clinic}</p>
        <p className="mt-2 text-[14px] leading-snug">امسح الكود واحجز ميعادك من الموبايل.</p>
      </div>
      <Qr text={link} className="w-[46%] shrink-0" />
    </div>
  );
}

function Qr({ text, className }: { text: string; className: string }) {
  const { size, path } = qrPath(text);
  return (
    <svg viewBox={`-2 -2 ${size + 4} ${size + 4}`} role="img" aria-label="كود الحجز" shapeRendering="crispEdges" className={className}>
      <path d={path} fill="#0b222e" />
    </svg>
  );
}
