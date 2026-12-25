'use server';
import { after } from 'next/server';
import { revalidatePath } from 'next/cache';
import { forAgency, forPublic } from '@/lib/db';
import { openAction, say } from '@/lib/open';
import { fromForm, sniff, store, MAX_FILE } from '@/lib/files';
import { DOC_KINDS, readPicture, type Reading } from '@/lib/reading';
import { aiOn } from '@/lib/ai';
import { pingOutbox } from '@/lib/engine';
import { day, money } from '@/lib/format';
import type { T } from '@/lib/i18n';
// What a traveler sends from their trip page. The link's token names the booking; nothing else on the form is trusted to.
type Trip = { id: string; agency_id: string; status: string; documents: { items: { traveler_id: string; kind: string }[] }; money: { balance: number; currency: string } };
const trip = async (token: string, t: T) => { const v = await forPublic((d) => d.val<Trip | null>('select travel.trip_view($1)', [token])); if (!v || v.status === 'cancelled') return say(t('This trip page is closed.', 'صفحة هذه الرحلة مغلقة.')); return v; };
const take = async (f: File | null, t: T) => { if (!f) return say(t('Choose a picture first.', 'اختر صورة أولاً.')); if (f.size > MAX_FILE) say(t('That file is over 4 MB. Take the picture again, or send it on WhatsApp.', 'الملف أكبر من 4 ميجا. التقط الصورة مرة أخرى أو أرسلها على واتساب.')); const x = await fromForm(f); const mime = sniff(x.data); if (!mime) return say(t('Only pictures (JPG, PNG) and PDF files can be read.', 'يمكن قراءة الصور وملفات PDF فقط.')); return { ...x, mime }; };
const read = async (agency: string, f: { name: string; mime: string; data: Buffer }, about: string): Promise<Reading | null> => { if (!aiOn()) return null; try { return await readPicture(agency, null, f, about); } catch (e) { console.error('reading failed', (e as Error).message); return null; } };
export const sendPaper = openAction('paper', async (f, { t, lang }) => {
  const v = await trip(f.str('token'), t); const kind = DOC_KINDS.find((k) => k === f.str('kind')) ?? 'other'; const who = f.uuid('traveler'); if (!v.documents.items.some((i) => i.traveler_id === who && i.kind === kind)) say(t('This paper is not on your list.', 'هذه الورقة ليست في قائمتك.'));
  const file = await take(f.file('file'), t); const r = await read(v.agency_id, file, `Asked for: ${kind}`);
  if (r && kind === 'passport' && r.kind !== 'passport') say(t('This does not look like the passport page with the photo. Take that page flat, in good light, with the two lines at the bottom inside the picture.', 'لا تبدو هذه صفحة الصورة في جواز السفر. صوّر الصفحة مفرودة وفي إضاءة جيدة، مع ظهور السطرين أسفلها كاملين.'));
  const x = await forAgency(v.agency_id, async (d) => { const s = await store(d, v.agency_id, file); if ('error' in s) return say(t('That file could not be kept. Try another picture.', 'تعذر حفظ الملف. جرّب صورة أخرى.')); return d.val<{ ok: boolean; warnings: string[] }>('select travel.file_document($1, $2)', [v.agency_id, JSON.stringify({ booking_id: v.id, traveler_id: who, kind, file_id: s.id, extracted: r?.extracted ?? {}, warnings: r ? r.warnings : ['not_read'] })]); });
  revalidatePath(`/t/${f.str('token')}`); const e = r?.extracted as { expiry_date?: string; full_name?: string } | undefined;
  if (x.warnings?.includes('name_differs')) return { ok: true, message: t(`We have it, but the name on it is ${e?.full_name}, not the traveler’s. If it was the wrong picture, send the right one with Replace.`, `وصلتنا، لكن الاسم فيها ${e?.full_name} وليس اسم هذا المسافر. إذا كانت صورة خطأ فأرسل الصحيحة بزر «استبدل».`), data: { look: true } };
  if (x.warnings?.includes('expired')) return { ok: true, message: t('We have it, but this passport has expired. Renew it as soon as you can; the team will call you.', 'وصلنا، لكن هذا الجواز منتهي الصلاحية. جدّده في أقرب وقت وسيتصل بك الفريق.'), data: { look: true } };
  if (x.warnings?.includes('expires_within_6_months_of_return')) return { ok: true, message: t(`We have it. It expires on ${day(e?.expiry_date, lang, { year: true })}, less than 6 months after your return, which many countries refuse. The team will call you.`, `وصلنا. ينتهي الجواز في ${day(e?.expiry_date, lang, { year: true })}، أي قبل مرور 6 أشهر على عودتك، وترفضه دول كثيرة. سيتصل بك الفريق.`), data: { look: true } };
  return kind === 'passport' && e?.full_name && e.expiry_date ? t(`Got it: ${e.full_name}, valid until ${day(e.expiry_date, lang, { year: true })}. A colleague checks it next.`, `وصلنا: ${e.full_name}، ساري حتى ${day(e.expiry_date, lang, { year: true })}. يراجعه زميل الآن.`) : t('Got it. A colleague checks it next.', 'وصلتنا. يراجعها زميل الآن.');
}, 300);
export const sendReceipt = openAction('receipt', async (f, { t }) => {
  const v = await trip(f.str('token'), t); const typed = f.num('amount'); const file = await take(f.file('file'), t); const r = await read(v.agency_id, file, 'Asked for: the receipt of a transfer'); if (r && r.kind !== 'receipt') say(t('This does not look like a transfer receipt. Send the screen that shows the amount and the reference.', 'لا يبدو هذا إيصال تحويل. أرسل الشاشة التي يظهر فيها المبلغ ورقم العملية.'));
  const p = r?.payment; const amount = p?.amount ?? typed; if (!amount || amount <= 0) say(t('Write the amount you sent.', 'اكتب المبلغ الذي حوّلته.')); const cur = p?.amount ? p.currency ?? v.money.currency : (f.str('currency') || v.money.currency); const method = ['instapay', 'bank_transfer', 'wallet'].includes(p?.method ?? '') ? p!.method : f.str('method') === 'instapay' ? 'instapay' : 'bank_transfer';
  const x = await forAgency(v.agency_id, async (d) => { const s = await store(d, v.agency_id, file); if ('error' in s) return say(t('That file could not be kept. Try another picture.', 'تعذر حفظ الملف. جرّب صورة أخرى.'));
    if (p?.reference && (await d.one(`select 1 from travel.payments where booking_id = $1 and reference = $2 and status in ('to_check', 'received')`, [v.id, p.reference]))) say(t('We already have this receipt.', 'هذا الإيصال وصلنا من قبل.'));
    return d.val<{ ok: boolean; reason?: string }>('select travel.record_payment($1, $2, null)', [v.agency_id, JSON.stringify({ booking_id: v.id, amount, currency: cur, method, status: 'to_check', reference: p?.reference ?? '', proof_file_id: s.id, proof_reading: r?.extracted ?? null })]); });
  if (!x.ok) say(t('That amount could not be recorded. Call the agency.', 'تعذر تسجيل المبلغ. اتصل بالشركة.')); after(() => pingOutbox()); revalidatePath(`/t/${f.str('token')}`);
  return t(`Thank you. ${money(amount, cur)} is being checked, and you get a message once it is in.`, `شكراً لك. نراجع الآن ${money(amount, cur)}، وتصلك رسالة عند تأكيد وصوله.`);
}, 60);
