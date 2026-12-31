'use client';
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { saveQuick } from '@/actions/settings';
import { Form, Submit, useT } from './client';
export function QuickReplies({ list }: { list: { label: string; text: string }[] }) {
  const t = useT(); const [rows, setRows] = useState(() => (list.length ? list : [{ label: '', text: '' }]).map((r, i) => ({ ...r, k: i }))); const add = () => setRows([...rows, { label: '', text: '', k: Math.max(0, ...rows.map((r) => r.k)) + 1 }]);
  return <Form action={saveQuick}><ul className="grid gap-3">{rows.map((r) => <li key={r.k} className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)_40px] items-start"><input className="input" name="label" defaultValue={r.label} dir="auto" maxLength={40} placeholder={t('Bank details', 'بيانات البنك')} aria-label={t('Name', 'الاسم')} /><textarea className="textarea" name="text" rows={2} defaultValue={r.text} dir="auto" aria-label={t('Text', 'النص')} /><button type="button" className="icon-btn" aria-label={t('Remove', 'إزالة')} onClick={() => setRows(rows.filter((x) => x.k !== r.k))}><X /></button></li>)}</ul><div className="form-foot"><Submit>{t('Save', 'حفظ')}</Submit><button type="button" className="btn" onClick={add}><Plus />{t('Add a reply', 'أضف رداً')}</button></div></Form>;
}
