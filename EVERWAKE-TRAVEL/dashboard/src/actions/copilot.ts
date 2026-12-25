'use server';
import { action, job, say } from '@/lib/action';
import { askCopilot, permOf } from '@/lib/copilot';
import { pingOutbox } from '@/lib/engine';
export const ask = job(null, async (f, m) => {
  const h = f.json<{ role: string; text: string }[]>('history', []).filter((x) => (x.role === 'user' || x.role === 'assistant') && typeof x.text === 'string' && x.text.trim()).slice(-13).map((x) => ({ role: x.role as 'user' | 'assistant', text: x.text.slice(0, 4000) }));
  if (h.at(-1)?.role !== 'user') say(m.t('Write what you need.', 'اكتب ما تحتاجه.')); return { ok: true, data: await askCopilot(m, h) };
});
const WHY: Record<string, [string, string]> = { already_decided: ['This was already decided.', 'تم البت في هذا بالفعل.'], nothing_missing: ['Nothing is missing any more.', 'لم يعد هناك ما ينقص.'], cannot_price: ['One of the options can no longer be priced or is sold out. Search again.', 'أحد الخيارات لم يعد متاحاً. ابحث مرة أخرى.'], no_suppliers: ['No supplier on it can be reached.', 'لا يوجد مورد يمكن التواصل معه.'], nothing_to_ask: ['Nothing is waiting for a supplier.', 'لا شيء بانتظار مورد.'], not_valid: ['One of the values is not allowed.', 'إحدى القيم غير مقبولة.'] };
export const decide = action(null, async (d, f, m) => {
  const id = f.uuid('id'); const k = await d.one<{ action: string; args: Record<string, unknown> }>(`select action, args from travel.copilot_actions where id = $1 and user_id = $2 and status = 'proposed'`, [id, m.uid]); if (!k) return say(m.t(...WHY.already_decided));
  if (f.str('do') === 'dismiss') { await d.q(`update travel.copilot_actions set status = 'dismissed', decided_at = now() where id = $1`, [id]); return { ok: true, data: { dismissed: true } }; }
  const p = permOf(k.action); if (!p || !m.can(p) || m.role === 'viewer') return say(m.t('Your role does not allow this.', 'صلاحياتك لا تسمح بهذا.')); const text = f.str('message').slice(0, 1500); if (k.action === 'send_messages' && f.opt('message') && text !== k.args.message) await d.q(`update travel.copilot_actions set args = jsonb_set(args, '{message}', to_jsonb($2::text)) where id = $1`, [id, text]);
  const r = await d.val<{ ok: boolean; reason?: string; sent?: number; quote_id?: string; number?: string }>('select travel.copilot_run($1, $2)', [id, m.uid]); if (!r.ok) return { ok: false, error: r.reason && WHY[r.reason] ? m.t(...WHY[r.reason]) : m.t('It could not be done.', 'لم يتم.') };
  if (['send_messages', 'request_documents', 'ask_suppliers'].includes(k.action)) void pingOutbox(); return { ok: true, data: { done: true, go: k.action === 'create_offer' ? `/offers/${r.quote_id}` : null, sent: r.sent ?? null } };
});
