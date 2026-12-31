'use client';
import { Languages } from 'lucide-react';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { LANG_COOKIE, setCurrentLang, setCurrentShop, translate, type Lang, type Vars } from './i18n-core';

export { translate, type Lang, type Vars };

type T = (key: string, vars?: Vars) => string;
interface Ctx { lang: Lang; setLang: (l: Lang) => void; t: T }
const LangCtx = createContext<Ctx>({ lang: 'en', setLang: () => {}, t: (k, v) => translate('en', k, v) });

export function LangProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial);
  setCurrentLang(lang);
  const setLang = useCallback((l: Lang) => {
    document.cookie = `${LANG_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = l;
    document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
    setLangState(l);
  }, []);
  const t = useCallback<T>((key, vars) => translate(lang, key, vars), [lang]);
  return <LangCtx.Provider value={{ lang, setLang, t }}>{children}</LangCtx.Provider>;
}

// the same language in a supermarket's words, for everything inside
export function ShopWords({ on, children }: { on: boolean; children: ReactNode }) {
  const { lang, setLang } = useContext(LangCtx);
  setCurrentShop(on);
  const t = useCallback<T>((key, vars) => translate(lang, key, vars, on), [lang, on]);
  return <LangCtx.Provider value={{ lang, setLang, t }}>{children}</LangCtx.Provider>;
}

export const useLang = () => useContext(LangCtx);
export const useT = () => useContext(LangCtx).t;

// the switch: shows the language you can switch to
// compact: the icon alone on a phone, where the top bar is short of room
export function LangSwitch({ className = '', compact }: { className?: string; compact?: boolean }) {
  const { lang, setLang } = useLang();
  return (
    <button type="button" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
      className={`inline-flex items-center gap-1.5 rounded-full border border-hairline bg-white px-3 py-1.5 text-sm font-medium text-ink hover:bg-paper ${compact ? 'max-sm:size-10 max-sm:justify-center max-sm:p-0' : ''} ${className}`}
      aria-label={lang === 'ar' ? 'Switch to English' : 'التحويل للعربية'}>
      <Languages className="size-4" />
      <span className={compact ? 'max-sm:hidden' : ''}>{lang === 'ar' ? 'English' : 'العربية'}</span>
    </button>
  );
}
