import { ServiceList } from '@/components/catalog/Services';
export const metadata = { title: 'Meals and dining' };
export default async function Page({ searchParams }: { searchParams: Promise<{ new?: string; s?: string }> }) { return <ServiceList section="dining" sp={await searchParams} />; }
