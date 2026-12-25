'use client';
import { useState } from 'react';
import { addMember, openAgency, resetMember, savePlatform } from '@/actions/team';
import { Copy, Form, Submit, useT } from './client';
const DO = { add: addMember, reset: resetMember, open: openAgency };
type Got = { otp: string; username: string; name: string };
/** the one-time password is shown here once; nothing but its hash is kept */
export function OnceForm({ what, children, submit, danger }: { what: keyof typeof DO; children?: React.ReactNode; submit: string; danger?: boolean }) {
  const t = useT(); const [got, set] = useState<Got | null>(null); if (got) { const text = `${typeof location === 'undefined' ? '' : location.origin}/login\n${t('Username', 'اسم المستخدم')}: ${got.username}\n${t('One-time password', 'كلمة مرور مؤقتة')}: ${got.otp}`; return <div className="note pos grid gap-3" role="status"><p>{t('Give this to', 'أعطِ هذه البيانات إلى')} <bdi className="font-semibold">{got.name}</bdi>{t('. It works once, within 24 hours, and is not shown again.', '. تعمل مرة واحدة خلال 24 ساعة ولن تظهر مجدداً.')}</p><dl className="kv"><dt>{t('Username', 'اسم المستخدم')}</dt><dd className="ltr"><bdi>{got.username}</bdi></dd><dt>{t('One-time password', 'كلمة مرور مؤقتة')}</dt><dd className="ltr text-[18px] font-semibold tracking-[0.04em]" data-otp><bdi>{got.otp}</bdi></dd></dl><Copy className="btn sm justify-self-start" text={text}>{t('Copy the sign-in details', 'نسخ بيانات الدخول')}</Copy></div>; }
  return <Form action={DO[what]} onDone={(s) => set((s?.data as Got) ?? null)}>{children}<div className="form-foot"><Submit className={danger ? 'btn' : 'btn primary'}>{submit}</Submit></div></Form>;
}
export function NewSecret() {
  const t = useT(); const [s, set] = useState(''); if (s) return <div className="note pos grid gap-2" role="status"><p>{t('The new secret. Put it in n8n now: the engine stops until you do.', 'السر الجديد. ضعه في n8n الآن: المحرك متوقف حتى تفعل.')}</p><p className="ltr break-all font-mono text-[13px]">{s}</p><Copy className="btn sm justify-self-start" text={s}>{t('Copy', 'نسخ')}</Copy></div>;
  return <Form action={savePlatform} onDone={(x) => set(String(x?.data ?? ''))} confirm={t('Make a new secret? The engine stops until n8n has it.', 'إنشاء سر جديد؟ يتوقف المحرك حتى يصل إلى n8n.')}><input type="hidden" name="do" value="secret" /><Submit className="btn justify-self-start">{t('Make a new secret', 'أنشئ سراً جديداً')}</Submit></Form>;
}
