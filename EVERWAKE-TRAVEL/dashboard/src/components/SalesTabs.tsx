import type { Me } from '@/lib/auth';
import { Tabs } from './ui';
export const salesTabs = (m: Me, now: string, n?: { offers?: number }) => <Tabs now={now} items={[{ key: 'board', href: '/leads', label: m.t('Board', 'اللوحة') }, { key: 'list', href: '/leads?view=list', label: m.t('All requests', 'كل الطلبات') }, { key: 'offers', href: '/offers', label: m.t('Offers', 'العروض'), n: n?.offers }]} />;
