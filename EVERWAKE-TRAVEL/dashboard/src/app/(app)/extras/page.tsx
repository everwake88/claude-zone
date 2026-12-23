import { ServiceList } from '@/components/catalog/Services';
export const metadata = { title: 'Visas and extras' };
export default async function Page({ searchParams }: { searchParams: Promise<{ new?: string; s?: string }> }) { return <ServiceList section="extras" sp={await searchParams} />; }
