import type { Metadata, Viewport } from 'next';
import { Rubik } from 'next/font/google';
import { getT } from '@/lib/auth';
import { LangProvider, Toaster } from '@/components/client';
import './globals.css';

// Rubik: one face drawn for Arabic and Latin together, with tabular figures (self-hosted by Next at build time)
const rubik = Rubik({ subsets: ['arabic', 'latin'], variable: '--font-rubik', display: 'swap' });
export const metadata: Metadata = { title: { default: 'Everwake Travel', template: '%s · Everwake Travel' }, robots: { index: false, follow: false } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#e6ecec' };

// Page data (refreshes, navigations, form answers) is handed to React only once it has arrived in full: on this
// Next.js / React version a refresh whose reply streams in several parts was sometimes dropped without a word.
const WHOLE_REPLIES = `(function(){var f=window.fetch;if(!f||f.__whole)return;function d(i){var h=i&&i.headers;if(!h)return false;if(typeof h.has==='function')return h.has('rsc')||h.has('next-action');for(var k in h){var l=k.toLowerCase();if(l==='rsc'||l==='next-action')return true}return false}
var w=function(i,n){var p=f.apply(this,arguments);if(!d(n))return p;return p.then(function(r){if(!r.body)return r;return r.arrayBuffer().then(function(b){var x=new Response(b,{status:r.status,statusText:r.statusText,headers:r.headers});Object.defineProperty(x,'url',{value:r.url});Object.defineProperty(x,'redirected',{value:r.redirected});return x})})};w.__whole=true;window.fetch=w})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { lang, dir } = await getT();
  return (
    <html lang={lang} dir={dir} className={rubik.variable}>
      <head><script dangerouslySetInnerHTML={{ __html: WHOLE_REPLIES }} /></head>
      <body><LangProvider lang={lang}>{children}<Toaster /></LangProvider></body>
    </html>
  );
}
