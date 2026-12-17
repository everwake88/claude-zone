// Arabic and English in one line, kept readable. A browser decides a line's
// direction from its first letter and reorders numbers, "#", "-" and commas
// around English words, so "المنتج: #20002 Sharp SJ-48، 21,000 جنيه" came out
// scrambled. Here:
//   - a line with Arabic in a mostly Arabic text reads right to left, whatever
//     its first word ("*ASUS Vivobook 16* بـ38,399 جنيه" too);
//   - inside it, each English or number run ("#20002 Sharp SJ-48", "21,000",
//     "RTX 4050", a link) is one left-to-right piece that keeps its own order.
import { html } from '../lib/h.js';

const AR = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const AR_G = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LA_G = /[A-Za-z]/g;
// An English or number run: starts with a letter or digit (or # @ + before one, - before a digit),
// may hold spaces and the usual punctuation, ends on a letter, digit, % or a bracket it opened.
const RUN = /(?:[#@+]|-(?=\d))?[A-Za-z0-9](?:[A-Za-z0-9 .,:;/\\\-_+#%&='"()[\]@?!*~|<>$€£]*[A-Za-z0-9%)\]])?/g;

// A closing bracket belongs to the run only if the run opened it: "(كان 45,999، -8%)".
function balanced(run) {
  let r = run;
  for (;;) {
    const before = r;
    if (r.endsWith(')') && count(r, /\(/g) < count(r, /\)/g)) r = r.slice(0, -1);
    if (r.endsWith(']') && count(r, /\[/g) < count(r, /\]/g)) r = r.slice(0, -1);
    r = r.replace(/[^A-Za-z0-9%)\]]+$/, '');
    if (r === before) return r;
  }
}

const count = (s, re) => (String(s).match(re) || []).length;
export const hasArabic = (s) => AR.test(String(s || ''));

// The direction of a whole text: right to left when Arabic leads or outweighs English.
export function dirOf(text) {
  const t = String(text || '');
  if (!hasArabic(t)) return 'auto';
  const first = t.match(/[A-Za-z\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/);
  if (first && AR.test(first[0])) return 'rtl';
  return count(t, AR_G) >= count(t, LA_G) ? 'rtl' : 'auto';
}

// One line's pieces: in a right-to-left line, each English or number run isolated.
export function mixed(line, rtl = true) {
  const t = String(line ?? '');
  if (!rtl || !hasArabic(t)) return t;
  const out = [];
  let last = 0;
  for (const m of t.matchAll(RUN)) {
    const run = balanced(m[0]);
    if (!run) continue;
    if (m.index > last) out.push(t.slice(last, m.index));
    out.push(html`<bdi dir="ltr">${run}</bdi>`);
    last = m.index + run.length;
  }
  if (last < t.length) out.push(t.slice(last));
  return out;
}

// A one-line text (a preview, a name, a reason): its direction and its pieces.
export function Line({ text, tag = 'span', cls = '', style = null }) {
  const t = String(text ?? '');
  const dir = dirOf(t);
  return html`<${tag} class=${cls} style=${style} dir=${dir}>${mixed(t, dir === 'rtl')}</${tag}>`;
}

// A text of several lines (a chat bubble, a note): each line gets its own direction.
export function Para({ text, cls = '', lineCls = 'ln', render = null }) {
  const t = String(text ?? '');
  const rtlText = dirOf(t) === 'rtl';
  const lines = t.split('\n').map((l, i) => {
    if (!l.trim()) return html`<div class=${lineCls} key=${i}>${'\u00a0'}</div>`;
    const rtl = hasArabic(l) && (rtlText || count(l, AR_G) >= count(l, LA_G));
    const dir = rtl ? 'rtl' : hasArabic(l) || /[A-Za-z]/.test(l) ? 'ltr' : rtlText ? 'rtl' : 'auto';
    return html`<div class=${lineCls} dir=${dir} key=${i}>${render ? render(l, rtl) : mixed(l, rtl)}</div>`;
  });
  return html`<div class=${cls} dir=${rtlText ? 'rtl' : 'auto'}>${lines}</div>`;
}
