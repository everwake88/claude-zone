import {
  BarChart3, Bike, Boxes, CalendarDays, ChefHat, Flame, LayoutDashboard, Map, Megaphone, MessageCircle, Percent, Receipt, ScanBarcode, Settings, ShoppingBag,
  Store, Tags, Users
} from 'lucide-react';

// grouped so a new owner sees what is daily work, what is setting up, and what grows the business
export type NavItem = { href: string; label: string; icon: typeof LayoutDashboard; badge?: 'orders' | 'inbox' | 'bookings' | 'low'; editors?: boolean };
type Nav = { group: string | null; items: NavItem[] }[];
export const NAV: Nav = [
  { group: null, items: [{ href: '', label: 'Overview', icon: LayoutDashboard }] },
  { group: 'Every day', items: [
    { href: '/orders', label: 'Orders', icon: ShoppingBag, badge: 'orders' },
    { href: '/kitchen', label: 'Kitchen', icon: Flame },
    { href: '/inbox', label: 'Inbox', icon: MessageCircle, badge: 'inbox' },
    { href: '/reservations', label: 'Table bookings', icon: CalendarDays, badge: 'bookings' },
    { href: '/customers', label: 'Customers', icon: Users }] },
  { group: 'Your restaurant', items: [
    { href: '/menu', label: 'Menu', icon: ChefHat },
    { href: '/branches', label: 'Branches', icon: Store },
    { href: '/zones', label: 'Delivery zones', icon: Map },
    { href: '/drivers', label: 'Drivers', icon: Bike },
    { href: '/offers', label: 'Offers', icon: Percent }] },
  { group: 'Grow', items: [
    { href: '/growth', label: 'Get customers', icon: Megaphone },
    { href: '/analytics', label: 'Analytics', icon: BarChart3 }] },
  { group: null, items: [{ href: '/billing', label: 'Bills', icon: Receipt, editors: true }, { href: '/settings', label: 'Settings', icon: Settings }] }
];

// a supermarket (021): no agent, kitchen or tables; its shelves and its till instead
export const SHOP_NAV: Nav = [
  { group: null, items: [{ href: '', label: 'Overview', icon: LayoutDashboard }] },
  { group: 'Every day', items: [
    { href: '/orders', label: 'Orders', icon: ShoppingBag, badge: 'orders' },
    { href: '/till', label: 'Till', icon: ScanBarcode },
    { href: '/stock', label: 'Stock', icon: Boxes, badge: 'low' },
    { href: '/customers', label: 'Customers', icon: Users }] },
  { group: 'Your shop', items: [
    { href: '/products', label: 'Products', icon: Tags },
    { href: '/offers', label: 'Offers', icon: Percent },
    { href: '/branches', label: 'Branches', icon: Store },
    { href: '/zones', label: 'Delivery zones', icon: Map },
    { href: '/drivers', label: 'Drivers', icon: Bike }] },
  { group: null, items: [
    { href: '/analytics', label: 'Reports', icon: BarChart3, editors: true },
    { href: '/billing', label: 'Bills', icon: Receipt, editors: true },
    { href: '/settings', label: 'Settings', icon: Settings }] }
];
// pages only one of the two has: opened from an old link in the other, they go to its overview
export const RESTAURANT_ONLY = ['/kitchen', '/inbox', '/reservations', '/growth', '/menu', '/settings/agent', '/settings/knowledge', '/settings/qr'];
export const SHOP_ONLY = ['/till', '/stock', '/products', '/settings/stock'];

// the pages this business has. The till page is for shops that ring up their sales here, not in a cashier program
export const navFor = (shop: boolean, cashier: 'everwake' | 'program'): Nav => !shop ? NAV
  : cashier === 'everwake' ? SHOP_NAV : SHOP_NAV.map(g => ({ ...g, items: g.items.filter(i => i.href !== '/till') }));
