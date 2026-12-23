import { Dots } from '@/components/Dots';
import type { Metadata } from 'next';
import { cache } from 'react';
import { getT } from '@/lib/auth';
import { forPublic } from '@/lib/db';
import { day, dots, money, range } from '@/lib/format';
import { w } from '@/lib/words';
import { PrintButton } from '@/components/client';
import { AutoPrint } from '@/components/public/Offer';
import { Frame, Gone, agencyName, type AgencyCard } from '@/components/public/Frame';
type Line = { title: string; title_ar?: string; qty: number; start_date?: string; amount: number };
type View = { number: string; issued_on: string; due_on: string | null; currency: string; total: number; lines: Line[]; bill_to: { name?: string; phone?: string; email?: string }; status: string; booking: string; title: string; start_date: string | null; end_date: string | null; money: { paid: number; refunded: number; balance: number }; paid: { on: string; method: string; amount: number; refund: boolean }[]; agency: AgencyCard };
type P = { params: Promise<{ token: string }>; searchParams: Promise<{ print?: string }> };
const read = cache(async (token: string) => forPublic((d) => d.val<View | null>('select travel.invoice_view($1)', [token])));
export async function generateMetadata({ params }: P): Promise<Metadata> { const v = await read((await params).token); const { lang, t } = await getT(); return { title: v ? { absolute: `${t('Invoice', 'فاتورة')} ${v.number} · ${agencyName(v.agency, lang)}` } : 'Everwake Travel' }; }
export default async function Page({ params, searchParams }: P) {
  const { token } = await params; const v = await read(token); const { lang, t } = await getT(); if (!v) return <Gone t={t} />; const p = v.agency.profile; const left = v.money.balance; const paid = left <= 0; const c = v.currency;
  return <Frame agency={v.agency} lang={lang} t={t} path={`/i/${token}`}><article className="pub-w max-w-[860px] py-10 md:py-14 grid gap-9">
    <header className="flex flex-wrap items-start justify-between gap-6"><div className="grid gap-2"><h1 className="!text-[clamp(28px,4vw,40px)]">{t('Invoice', 'فاتورة')} <bdi className="whitespace-nowrap">{v.number}</bdi></h1><p className="text-[18px]">{v.status === 'void' ? t('Cancelled and replaced by a newer invoice.', 'ملغاة وصدرت بدلاً منها فاتورة أحدث.') : paid ? t('Paid in full. Thank you.', 'مدفوعة بالكامل. شكراً لكم.') : v.due_on ? t(`${money(left, c)} to pay by ${day(v.due_on, lang, { year: true })}`, `المتبقي ${money(left, c)} قبل ${day(v.due_on, lang, { year: true })}`) : t(`${money(left, c)} to pay`, `المتبقي ${money(left, c)}`)}</p></div><PrintButton className="btn">{t('Print or save as PDF', 'اطبع أو احفظ PDF')}</PrintButton></header>
    <dl className="grid gap-x-12 gap-y-6 sm:grid-cols-2 text-[15.5px]"><div className="grid gap-0.5 content-start"><dt className="text-ink-2">{t('From', 'من')}</dt><dd className="grid gap-0.5"><b className="font-semibold">{agencyName(v.agency, lang)}</b>{p.address && <span><bdi>{p.address}</bdi></span>}{p.license && <span>{t('Licence', 'ترخيص')} <bdi>{p.license}</bdi></span>}{p.tax_number && <span>{t('Tax number', 'الرقم الضريبي')} <bdi>{p.tax_number}</bdi></span>}</dd></div><div className="grid gap-0.5 content-start"><dt className="text-ink-2">{t('To', 'إلى')}</dt><dd className="grid gap-0.5"><b className="font-semibold"><bdi>{v.bill_to.name}</bdi></b>{v.bill_to.phone && <span><bdi className="ltr">+{String(v.bill_to.phone).replace(/^\+/, '')}</bdi></span>}{v.bill_to.email && <span><bdi>{v.bill_to.email}</bdi></span>}</dd></div>
      <div><dt className="text-ink-2">{t('Issued', 'تاريخ الإصدار')}</dt><dd>{day(v.issued_on, lang, { year: true })}</dd></div><div><dt className="text-ink-2">{t('For', 'عن')}</dt><dd><Dots of={[v.title, range(v.start_date, v.end_date, lang), v.booking]} /></dd></div></dl>
    <table className="bill"><thead><tr><th scope="col">{t('Item', 'البند')}</th><th scope="col" className="num">{t('Amount', 'المبلغ')}</th></tr></thead><tbody>{v.lines.map((l, i) => <tr key={i}><td><bdi>{lang === 'ar' && l.title_ar ? l.title_ar : l.title}</bdi>{(l.qty > 1 || l.start_date) && <span>{[l.qty > 1 && `× ${l.qty}`, l.start_date && day(l.start_date, lang)].filter(Boolean).join(' · ')}</span>}</td><td className="num">{money(l.amount, c)}</td></tr>)}</tbody>
      <tfoot><tr className="sum"><th scope="row">{t('Total', 'الإجمالي')}</th><td className="num">{money(v.total, c)}</td></tr>{v.paid.map((x, i) => <tr key={i}><th scope="row">{dots([x.refund ? t('Refunded', 'مسترد') : t('Paid', 'مدفوع'), day(x.on, lang), w('METHOD', x.method, t)])}</th><td className="num"><bdi className="ltr">{x.refund ? '' : '−'}{money(x.amount, c)}</bdi></td></tr>)}<tr className="sum"><th scope="row">{t('Left to pay', 'المتبقي')}</th><td className="num">{money(Math.max(0, left), c)}</td></tr></tfoot></table>
  </article><AutoPrint on={(await searchParams).print === '1'} /></Frame>;
}
