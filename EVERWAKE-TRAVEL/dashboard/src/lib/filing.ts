import 'server-only';
import type { Db } from './db';
import type { Reading } from './reading';
import { money } from './format';
import type { Lang, T } from './i18n';
// A file a customer sent, put where the team will look for it: a transfer under "to check", a passport under its traveler.
type Where = { agency: string; customer: string; conversation: string; file: string };
const IDENTITY = ['passport', 'national_id', 'visa', 'birth_certificate', 'marriage_certificate', 'vaccination', 'permit', 'ticket', 'insurance'];
/** no document numbers in the chat: the picture itself is kept encrypted, and so is what was read from it */
export const hideNumbers = (s: string) => s.replace(/(?<![\p{L}\p{N}])[A-Z]{0,3}\d[\dA-Z]{5,}(?![\p{L}\p{N}])/gu, '…');
const METHODS = ['instapay', 'bank_transfer', 'wallet'];

/** files it and returns what the agent should know, after the description of the picture */
export async function fileReading(d: Db, w: Where, r: Reading, lang: Lang, t: T): Promise<string> {
  if (r.kind === 'not_a_document') return '';
  const p = r.payment;
  if (r.kind === 'receipt' && p?.amount && p.amount > 0) {
    const b = await d.one<{ id: string; number: string; currency: string }>(`select b.id, b.number, b.currency from travel.bookings b where b.customer_id = $1 and b.status not in ('completed', 'cancelled') and (travel.booking_money(b.id) ->> 'balance')::numeric > 0 order by b.start_date limit 1`, [w.customer]);
    if (b) {
      if (p.reference && (await d.one(`select 1 from travel.payments where booking_id = $1 and reference = $2 and status in ('to_check', 'received')`, [b.id, p.reference]))) return t(`the same receipt was already sent for ${b.number}`, `نفس الإيصال وصل من قبل لحجز ${b.number}`);
      const x = await d.val<{ ok: boolean }>('select travel.record_payment($1, $2, null)', [w.agency, JSON.stringify({ booking_id: b.id, amount: p.amount, currency: p.currency ?? b.currency, method: METHODS.includes(p.method ?? '') ? p.method : 'bank_transfer', status: 'to_check', reference: p.reference ?? '', proof_file_id: w.file, proof_reading: r.extracted })]);
      if (x.ok) return t(`${money(p.amount, p.currency ?? b.currency)} for ${b.number}, the team is checking it`, `${money(p.amount, p.currency ?? b.currency)} لحجز ${b.number}، والفريق يراجعه`);
    }
  }
  const x = await d.val<{ ok: boolean; traveler: string | null; booking: string | null; warnings: string[]; still_missing: number | null }>('select travel.file_document($1, $2)', [w.agency, JSON.stringify({ customer_id: w.customer, conversation_id: w.conversation, kind: r.kind, file_id: w.file, extracted: r.extracted, warnings: r.warnings })]);
  const bad = x.warnings?.includes('name_differs') ? t('the name on it is not this traveler’s: ask whose it is', 'الاسم فيه ليس اسم هذا المسافر: اسأل لمن هو') : x.warnings?.includes('expired') ? t('it has expired', 'منتهي الصلاحية') : x.warnings?.includes('expires_within_6_months_of_return') ? t('it expires less than 6 months after the return date', 'ينتهي قبل مرور 6 أشهر على العودة') : x.warnings?.some((k) => /machine_lines|check_digits/.test(k)) ? t('the two lines at the bottom are not clear: ask for a clearer picture', 'السطران أسفل الصفحة غير واضحين: اطلب صورة أوضح') : '';
  return [t('filed for the team', 'حُفظ للفريق') + (x.booking ? ` · ${x.booking}` : ''), x.traveler, bad, x.booking && x.still_missing ? t(`${x.still_missing} papers still missing`, `متبقٍ ${x.still_missing} من الأوراق`) : ''].filter(Boolean).join(lang === 'ar' ? '، ' : ', ');
}
/** the words the agent and the inbox show in the place of the picture */
export function shown(kind: string, name: string, r: Reading, note: string, caption: string): string {
  const mark = kind === 'image' ? 'photo' : 'file'; const say = (IDENTITY.includes(r.kind) ? hideNumbers(r.describe) : r.describe).trim().replace(/[.\s]+$/, '');
  return [`[${mark}: ${[mark === 'file' && name ? name : '', say].filter(Boolean).join(' — ')}${note ? ` (${note})` : ''}]`, caption.trim()].filter(Boolean).join('\n').slice(0, 3000);
}
