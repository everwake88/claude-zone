import type { T } from '@/lib/i18n';
import { opts } from '@/lib/words';
import { saveCustomer } from '@/actions/customers';
import { Form, Submit } from './client';
import { In, Sel, Tick } from './ui';
export function CustomerForm({ t, c, team, closeTo }: { t: T; c?: Record<string, any>; team: { id: string; name: string }[]; closeTo: string }) {
  return (
    <Form action={saveCustomer} closeTo={closeTo}><input type="hidden" name="id" value={c?.id ?? ''} /><In name="name" label={t('Name', 'الاسم')} defaultValue={c?.name} required dir="auto" />
      <div className="grid grid-cols-2 gap-3"><In name="phone" type="tel" label={t('Phone or WhatsApp', 'التليفون أو واتساب')} defaultValue={c?.phone ?? ''} className="ltr" /><In name="email" type="email" label={t('Email', 'الإيميل')} defaultValue={c?.email ?? ''} className="ltr" /><In name="nationality" label={t('Nationality', 'الجنسية')} defaultValue={c?.nationality ?? ''} dir="auto" /><In name="city" label={t('City', 'المدينة')} defaultValue={c?.city ?? ''} dir="auto" /><Sel name="lang" label={t('We write to them in', 'نراسله بـ')} defaultValue={c?.lang ?? 'ar'} options={[['ar', 'العربية'], ['en', 'English']]} /><Sel name="kind" label={t('Status', 'الحالة')} defaultValue={c?.kind ?? 'customer'} options={opts('CUSTOMER', t)} /><Sel name="owner_id" label={t('Who looks after them', 'المسؤول عنه')} defaultValue={c?.owner_id ?? ''} none={t('Nobody', 'لا أحد')} options={team.map((u) => [u.id, u.name] as const)} /><In name="tags" label={t('Tags, by commas', 'وسوم، بفاصلة')} defaultValue={(c?.tags ?? []).join(', ')} dir="auto" /></div>
      <Tick name="opted_out" defaultChecked={c?.opted_out} label={t('No marketing or follow-up messages', 'لا يريد رسائل تسويقية أو متابعة')} /><div className="form-foot"><Submit>{t('Save', 'حفظ')}</Submit></div></Form>);
}
