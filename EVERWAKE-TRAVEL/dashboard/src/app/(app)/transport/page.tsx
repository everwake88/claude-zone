import { ServiceList } from '@/components/catalog/Services';
export const metadata = { title: 'Transportation' };
export default async function Page({ searchParams }: { searchParams: Promise<{ new?: string; s?: string }> }) { return <ServiceList section="transport" sp={await searchParams} />; }
