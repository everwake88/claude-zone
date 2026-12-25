'use server';
import { job } from '@/lib/action';
import { ask, S } from '@/lib/ai';
/** three sentences an owner would want, from the numbers on the page and nothing else */
export const explainPeriod = job('reports', async (f, m) => {
  const from = f.date('from'), to = f.date('to'); if (!from || !to) return { ok: false, error: m.t('Choose a period.', 'اختر فترة.') };
  const x = await m.db(async (d) => ({ now: await d.val('select travel.analytics($1, $2, $3)', [m.agency.id, from, to]), before: await d.val(`select travel.analytics($1, ($2::date - ($3::date - $2::date + 1))::date, ($2::date - 1)::date)`, [m.agency.id, from, to]), forecast: await d.val('select travel.forecast($1)', [m.agency.id]) }));
  if (!m.can('profit')) for (const k of [x.now, x.before] as any[]) { delete k.profit; for (const l of ['months', 'types', 'destinations']) for (const r of k[l] ?? []) delete r.profit; }
  const r = await ask<{ points: { finding: string; do: string }[] }>({ agency: m.agency.id, step: 'insight', effort: 'medium', timeout: 60_000, schema: { name: 'insight', schema: S.obj({ points: S.arr(S.obj({ finding: S.str('What the numbers show, with the figures, one sentence'), do: S.str('One concrete thing to do about it this week, one sentence') }), 'Three or four, most money first') }) },
    instructions: `You advise the owner of a travel agency. Write in ${m.lang === 'ar' ? 'simple Modern Standard Arabic' : 'plain English'}. From the figures given for this period and the one before it, pick the three or four things that matter most for money. Use only these figures; calculate carefully; never guess a cause as if it were a fact ("may", "worth checking"). When a group has fewer than five cases, say it is a small number or leave it out. No praise, no filler, no emoji.`, input: [{ type: 'text', text: JSON.stringify(x) }] });
  return { ok: true, data: r.points };
});
