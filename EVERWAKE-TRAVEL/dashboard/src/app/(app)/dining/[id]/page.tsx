import { ServicePage } from '@/components/catalog/Services';
export const metadata = { title: 'Meals and dining' };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) { return <ServicePage section="dining" id={(await params).id} sp={await searchParams} />; }
