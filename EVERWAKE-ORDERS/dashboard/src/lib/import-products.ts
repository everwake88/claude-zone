import type { SupabaseClient } from '@supabase/supabase-js';

export interface Imported { created: number; updated: number; categories: number; counted: number }
export const MOST = 20000;
const PART = 4000;      // each part well inside the database's 8 seconds for one call; a part sent again changes nothing

// A supermarket's products, in thousands, as the signed-in user. Matched by barcode, then by name (products_import)
export async function importProducts(db: SupabaseClient<any, any, any>, tenant: string, rows: object[], branch: string | null): Promise<Imported> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const all: Imported = { created: 0, updated: 0, categories: 0, counted: 0 };
  for (let i = 0; i < rows.length; i += PART) {
    const { data, error } = await db.rpc('products_import', { p_tenant: tenant, p_rows: rows.slice(i, i + PART), p_branch: branch });
    if (error) throw new Error(error.message);
    for (const k of Object.keys(all) as (keyof Imported)[]) all[k] += (data as Imported)[k];
  }
  return all;
}
