'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { channelDo } from '@/actions/connect';
import { Do, Spin, toast, useT } from '../client';
/** the agency scans the code with its own phone; the panel notices by itself when the line opens */
export function Line({ id }: { id: string }) {
  const t = useT(); const [state, setState] = useState<string | null>(null); const [qr, setQr] = useState<{ qr: string | null; code: string | null } | null>(null); const [busy, start] = useTransition(); const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const run = async (what: string) => { const fd = new FormData(); fd.set('id', id); fd.set('do', what); return channelDo(null, fd); };
  const stop = () => { if (timer.current) clearInterval(timer.current); timer.current = null; }; useEffect(() => stop, []);
  const check = () => start(async () => { const r = await run('state'); if (r?.ok) setState((r.data as any).state); else toast(r?.error ?? '?', true); });
  const scan = () => start(async () => { const r = await run('code'); if (!r?.ok) { toast(r?.error ?? '?', true); return; } setQr(r.data as any); stop(); let n = 0; timer.current = setInterval(async () => { if (++n > 20) return stop(); const s = await run('state'); if ((s?.data as any)?.state === 'open') { stop(); setState('open'); setQr(null); toast(t('The line is connected', 'الخط متصل')); } }, 4000); });
  return <section className="well px-4 py-4 grid gap-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-[14.5px]">{state === 'open' ? t('The line is connected', 'الخط متصل') : state ? t('The line is not connected', 'الخط غير متصل') : t('The WhatsApp line', 'خط واتساب')}</h3><span className="flex gap-2"><button type="button" className="btn sm" onClick={check} disabled={busy}>{busy && <Spin />}{t('Check', 'فحص')}</button>{state !== 'open' && <button type="button" className="btn sm" onClick={scan} disabled={busy}>{t('Show the code', 'اعرض الكود')}</button>}</span></div>
    {qr && <div className="grid justify-items-center gap-2 bg-white rounded-lg p-4">{qr.qr ? <img src={qr.qr} alt={t('Code to scan with WhatsApp', 'كود للمسح بواتساب')} width={220} height={220} /> : <p className="text-[14px]">{t('The server sent no code. Check the line first: it may already be connected.', 'لم يرسل الخادم كوداً. افحص الخط أولاً، فقد يكون متصلاً.')}</p>}<p className="text-[13.5px] text-center">{t('On the phone: WhatsApp, Linked devices, Link a device.', 'على الهاتف: واتساب، الأجهزة المرتبطة، ربط جهاز.')}</p></div>}
    <Do className="btn sm justify-self-start" action={channelDo} fields={{ id, do: 'webhook' }}>{t('Send its messages here', 'وجّه رسائله إلى هنا')}</Do></section>;
}
