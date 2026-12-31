'use client';
import { useT } from '@/components/client';
export default function Error({ reset }: { error: Error; reset: () => void }) {
  const t = useT();
  return <div className="empty"><b>{t('This page could not load', 'تعذر فتح هذه الصفحة')}</b><p>{t('Nothing was lost. Try again; if it keeps happening, tell Everwake what you were doing.', 'لم يُفقد شيء. حاول مرة أخرى، وإذا تكرر الأمر فأخبر Everwake بما كنت تفعله.')}</p><button className="btn" onClick={reset}>{t('Try again', 'حاول مرة أخرى')}</button></div>;
}
