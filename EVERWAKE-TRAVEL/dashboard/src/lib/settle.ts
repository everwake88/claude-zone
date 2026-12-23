import 'server-only';
import { asSystem } from './db';
import { unsealText } from './crypto';
import { signatureOk, type PaymentFacts } from './paymob';
type Row = { id: string; agency_id: string; booking_id: string; customer_id: string; status: string; amount: number; currency: string; number: string; token: string; secret: string | null };
/** What Paymob says about one payment link, by its notice or as the customer comes back. Only its own signature is believed; the same notice twice changes nothing. */
export async function settle(f: PaymentFacts, read: (k: string) => unknown, hmac: string | null): Promise<{ signed: boolean; token?: string; paid?: boolean }> {
  if (!f.merchant_order_id) return { signed: false };
  return asSystem(async (d) => {
    const rows = await d.q<Row>(`select y.id, y.agency_id, y.booking_id, y.customer_id, y.status, y.amount, y.currency, b.number, b.token, c.secret from travel.payments y join travel.bookings b on b.id = y.booking_id join travel.connectors c on c.agency_id = y.agency_id and c.kind = 'paymob' where y.provider_ref = $1 and y.method = 'paymob'`, [f.merchant_order_id]);
    const y = rows.find((r) => { let k: { hmac?: string } = {}; try { k = JSON.parse(unsealText(r.secret) || '{}'); } catch { return false; } return signatureOk(read, hmac, k.hmac ?? null); });
    if (!y) return { signed: false };
    const at = JSON.stringify({ booking_id: y.booking_id, customer_id: y.customer_id, payment_id: y.id }); const task = (title: string, about: string) => d.q(`select travel.add_task($1, 'payment_check', $2, $3, $4, now() + interval '4 hours', 'high') where not exists (select 1 from travel.tasks where agency_id = $1 and title = $2 and ref ->> 'payment_id' = $5)`, [y.agency_id, title, about, at, y.id]);
    if (f.is_refunded || f.is_voided) { if (y.status === 'received') await task(`Paymob returned money for ${y.number}`, 'Record it as a refund on the booking.'); return { signed: true, token: y.token, paid: false }; }
    const paid = f.success && !f.pending; const amount = (f.amount_cents ?? 0) / 100;
    if (paid && y.status !== 'received') {
      await d.q('update travel.payments set reference = $2 where id = $1', [y.id, String(f.transaction_id ?? '')]);
      if (f.currency === y.currency && amount > 0 && (y.status === 'link_sent' || y.status === 'to_check')) await d.val('select travel.check_payment($1, true, $2, null, $3)', [y.id, '', Math.abs(amount - y.amount) > 0.005 ? amount : null]);
      // a link that was cancelled, or another currency, and yet the money came: a person decides
      else { await d.q(`update travel.payments set status = 'to_check' where id = $1`, [y.id]); await task(`Card payment for ${y.number} needs a look`, `${amount} ${f.currency ?? ''}, Paymob ${f.transaction_id ?? ''}`); }
    }
    return { signed: true, token: y.token, paid };
  });
}
