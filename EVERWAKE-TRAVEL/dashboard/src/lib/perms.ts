// Who may do what. A role is a starting point; the owner can switch single abilities on or off per role
// (Permissions page, kept in agencies.profile.permissions). The owner always has everything.
export const ROLES = ['owner', 'manager', 'sales', 'operations', 'finance', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
export const PERMS = ['inbox', 'customers', 'sales', 'discount', 'bookings', 'catalog', 'catalog_edit', 'groups', 'documents', 'payments', 'suppliers', 'profit', 'reports', 'marketing', 'agents', 'settings', 'team'] as const;
export type Perm = (typeof PERMS)[number];

const all = [...PERMS] as Perm[];
export const DEFAULTS: Record<Role, Perm[]> = {
  owner: all,
  manager: all,
  sales: ['inbox', 'customers', 'sales', 'bookings', 'catalog', 'groups', 'documents'],
  operations: ['inbox', 'customers', 'bookings', 'catalog', 'catalog_edit', 'groups', 'documents', 'suppliers', 'profit'],
  finance: ['customers', 'bookings', 'catalog', 'payments', 'suppliers', 'profit', 'reports'],
  viewer: ['customers', 'bookings', 'catalog', 'groups', 'reports']
};
export type Overrides = Partial<Record<Role, Partial<Record<Perm, boolean>>>>;
export function allowed(role: Role, perm: Perm, over?: Overrides | null): boolean {
  if (role === 'owner') return true;
  const o = over?.[role]?.[perm];
  return typeof o === 'boolean' ? o : DEFAULTS[role].includes(perm);
}
