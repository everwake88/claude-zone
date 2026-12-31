'use client';
import { useEffect } from 'react';
import { useTenant } from '@/components/tenant';
import type { Board } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';
import type { Branch, Category } from '@/lib/types';
import { useCached } from '@/lib/use-cached';

// Every product with what is on its shelf, for the stock and the products pages (one copy, kept between them)
export function useBoard(branch = '') {
  const { tenant } = useTenant();
  const board = useCached(`shelf:${tenant.id}:${branch}`, async () => {
    const { data, error } = await sb().rpc('stock_board', { p_tenant: tenant.id, p_branch: branch || null, p_days: 7 });
    return { board: (data || null) as Board | null, error: error?.message || '' };
  });
  const around = useCached(`shelf-around:${tenant.id}`, async () => {
    const [b, c] = await Promise.all([
      sb().from('branches').select('*').eq('tenant_id', tenant.id).eq('is_active', true).order('sort'),
      sb().from('menu_categories').select('*').eq('tenant_id', tenant.id).eq('is_active', true).order('sort')
    ]);
    return { branches: (b.data || []) as Branch[], categories: (c.data || []) as Category[] };
  });
  const { refresh } = board;
  // sales come in while the page is open
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') refresh().catch(() => null); };
    const h = setInterval(again, 60000);
    return () => clearInterval(h);
  }, [refresh]);
  return { board: board.data?.board || null, error: board.data?.error || '', loading: !board.data, refresh, branches: around.data?.branches || [], categories: around.data?.categories || [],
           ready: !!board.data && !!around.data, refreshAround: around.refresh };
}
