import { ServiceList } from '@/components/catalog/Services';
export const metadata = { title: 'Tours and activities' };
export default async function Page({ searchParams }: { searchParams: Promise<{ new?: string; s?: string }> }) { return <ServiceList section="tours" sp={await searchParams} />; }
