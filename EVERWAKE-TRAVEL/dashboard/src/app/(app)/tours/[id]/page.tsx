import { ServicePage } from '@/components/catalog/Services';
export const metadata = { title: 'Tours and activities' };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) { return <ServicePage section="tours" id={(await params).id} sp={await searchParams} />; }
