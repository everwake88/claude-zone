import { me } from '@/lib/auth';
import { Shell } from '@/components/Shell';
export const dynamic = 'force-dynamic';
export default async function Layout({ children }: { children: React.ReactNode }) { return <Shell m={await me()}>{children}</Shell>; }
