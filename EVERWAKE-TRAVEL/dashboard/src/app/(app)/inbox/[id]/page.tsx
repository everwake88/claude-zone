import { redirect } from 'next/navigation';
// notifications link here; the inbox itself keeps the open chat in the address
export default async function Page({ params }: { params: Promise<{ id: string }> }) { redirect(`/inbox?c=${encodeURIComponent((await params).id)}`); }
