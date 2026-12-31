'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { ShopWords } from '@/lib/i18n';
import { STOCK_DEFAULT, type Brand, type Role, type StockSettings, type TenantSummary } from '@/lib/types';

interface Ctx {
  tenant: TenantSummary;
  tenants: TenantSummary[];
  setAgentEnabled: (v: boolean) => void;
  brand: Brand;
  setBrand: (b: Brand) => void;
  can: { edit: boolean; owner: boolean };
  isAdmin: boolean;                              // one of Everwake's developers (platform admin)
  base: string;                                  // "/r/<slug>"
  shop: boolean;                                 // a supermarket: its own sections and words, and no AI agent
  stock: StockSettings;
  setStock: (s: Partial<StockSettings>) => void;
}
const TenantCtx = createContext<Ctx | null>(null);

// the brand (logo, colour) comes from the server with the page, so nothing pops in after it opens;
// Settings → Brand updates it here when it is saved
export function TenantProvider({ tenant, tenants, initialBrand, initialStock, isAdmin = false, children }: {
  tenant: TenantSummary; tenants: TenantSummary[]; initialBrand?: Brand; initialStock?: Partial<StockSettings>; isAdmin?: boolean; children: ReactNode;
}) {
  const [agentEnabled, setAgentEnabled] = useState(tenant.agent_enabled);
  const [brand, setBrand] = useState<Brand>(initialBrand || {});
  const [stock, setStock] = useState<Partial<StockSettings>>(initialStock || {});
  const role: Role = tenant.role;
  const shop = tenant.kind === 'supermarket';
  const value: Ctx = {
    tenant: { ...tenant, agent_enabled: agentEnabled },
    tenants,
    setAgentEnabled,
    brand,
    setBrand,
    can: { edit: role === 'owner' || role === 'manager', owner: role === 'owner' },
    isAdmin,
    base: `/r/${tenant.slug}`,
    shop,
    stock: { ...STOCK_DEFAULT, ...stock },
    setStock
  };
  return <TenantCtx.Provider value={value}><ShopWords on={shop}>{children}</ShopWords></TenantCtx.Provider>;
}

export function useTenant(): Ctx {
  const v = useContext(TenantCtx);
  if (!v) throw new Error('useTenant outside a restaurant');
  return v;
}
