'use client';
import { X } from 'lucide-react';
import { addPhotos, editPhoto } from '@/actions/catalog';
import { Do, FileField, Form, Submit, useT } from '../client';
export function Photos({ on, id, images, edit }: { on: 'product' | 'package'; id: string; images: string[]; edit: boolean }) {
  const t = useT();
  return (<div className="grid gap-4">
    {images.length > 0 && <ul className="grid gap-2 grid-cols-2 sm:grid-cols-3">{images.map((src, i) => <li key={src} className="relative group rounded-lg overflow-hidden bg-well aspect-[4/3]"><img src={src} alt="" className="w-full h-full object-cover" loading="lazy" />{edit && <span className="absolute inset-x-1.5 bottom-1.5 flex justify-between gap-1">{i > 0 ? <Do className="btn sm" action={editPhoto} fields={{ on, id, src, do: 'first' }}>{t('Make it the cover', 'اجعلها الغلاف')}</Do> : <span className="pill">{t('Cover', 'الغلاف')}</span>}<Do className="btn sm !px-1.5" action={editPhoto} fields={{ on, id, src, do: 'remove' }} label={t('Remove the picture', 'حذف الصورة')}><X /></Do></span>}</li>)}</ul>}
    {edit && <Form action={addPhotos} reset className="grid gap-3"><input type="hidden" name="on" value={on} /><input type="hidden" name="id" value={id} /><FileField name="photos" accept="image/*" multiple label={t('Add pictures', 'أضف صوراً')} hint={t('Customers see them in offers. Use only pictures you have the right to use.', 'يراها العملاء في العروض. استخدم فقط صوراً لديك حق استخدامها.')} required /><Submit className="btn justify-self-start">{t('Upload', 'رفع')}</Submit></Form>}
  </div>);
}
