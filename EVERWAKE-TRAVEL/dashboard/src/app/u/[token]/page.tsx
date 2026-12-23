import { redirect } from 'next/navigation';
// "send your papers here": the papers part of the trip page
export default async function Page({ params }: { params: Promise<{ token: string }> }) { redirect(`/t/${(await params).token}#documents`); }
