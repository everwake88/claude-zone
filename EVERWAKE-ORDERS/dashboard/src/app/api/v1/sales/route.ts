import type { NextRequest } from 'next/server';
import { apiError, apiReply, apiTenant } from '@/lib/api-key';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

interface Sale { branch_code?: string; ref?: string | number; lines?: { item_code?: string; barcode?: string; quantity?: number }[] }

// POST /api/v1/sales  {"branch_code": "nasr", "ref": "R-1001", "lines": [{"barcode": "6221…", "quantity": 2}]}
// or {"sales": [ … ]} for several at once. For a supermarket whose cashier
// program is not one we connect to: what it sold comes off the same shelf as
// the online orders. "ref" is the receipt's number: sent twice, it counts once.
// A return is a sale with minus quantities.
export async function POST(req: NextRequest) {
  const auth = await apiTenant(req);
  if ('error' in auth) return auth.error;
  const body = await req.json().catch(() => null) as (Sale & { sales?: Sale[] }) | null;
  const list = Array.isArray(body?.sales) ? body.sales : body ? [body] : [];
  const good = (s: Sale) => s?.ref != null && String(s.ref).trim() && Array.isArray(s.lines) && s.lines.length > 0 && s.lines.length <= 500
    && s.lines.every(l => l && (l.item_code || l.barcode) && typeof l.quantity === 'number' && Number.isFinite(l.quantity));
  if (!list.length || list.length > 100 || !list.every(good))
    return apiError(400, 'BAD_BODY', 'Each sale needs ref (the receipt number) and lines, each with item_code or barcode and quantity (a number); at most 100 sales at once, 500 lines each.');
  const db = adminClient();
  const results = [];
  for (const s of list) {
    const { data, error } = await db.rpc('api_sale', { p_tenant: auth.tenant, p: { branch_code: s.branch_code, ref: String(s.ref), lines: s.lines } });
    results.push(error ? { ref: s.ref, ok: false, error: error.message } : { ref: s.ref, ...(data as object) });
  }
  return list.length === 1 ? apiReply(results[0]) : apiReply({ ok: results.every(r => (r as { ok?: boolean }).ok), results });
}
