import { ServicePage } from '@/components/catalog/Services';
export const metadata = { title: 'Transportation' };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) { return <ServicePage section="transport" id={(await params).id} sp={await searchParams} />; }
