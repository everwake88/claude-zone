// Every t('…') in the dashboard must have an Arabic translation, with the
// same {placeholders}. Run: npm run i18n:check
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const src = new URL('../src/', import.meta.url).pathname;
const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && files.push(p); } })(src);

const ar = readFileSync(join(src, 'lib/i18n-ar.ts'), 'utf8');
const AR = Object.fromEntries([...ar.matchAll(/^\s*("(?:[^"\\]|\\.)*"):\s*("(?:[^"\\]|\\.)*"),$/gm)].map(m => [JSON.parse(m[1]), JSON.parse(m[2])]));
// a counted word, {n#one|two|# few|# many}, stands for {n}
const ph = s => (s.replace(/\{(\w+)#[^{}]*\}/g, '{$1}').match(/\{\w+\}/g) || []).sort().join(',');

// the supermarket's words over the shared pages: [english, arabic] with the key's placeholders, and no
// restaurant word left on a page a shop can open, unless i18n-shop-hidden.txt says a shop never sees that text
const over = readFileSync(join(src, 'lib/i18n-shop.ts'), 'utf8');
const SHOP = Object.fromEntries([...over.matchAll(/^\s*("(?:[^"\\]|\\.)*"):\s*(\["(?:[^"\\]|\\.)*", "(?:[^"\\]|\\.)*"\]),$/gm)].map(m => [JSON.parse(m[1]), JSON.parse(m[2])]));
const HIDDEN = new Set(readFileSync(new URL('./i18n-shop-hidden.txt', import.meta.url), 'utf8').split('\n').map(x => x.trim()).filter(x => x && !x.startsWith('#')));
const NOT_SHOP = /app\/(new|q|eat|driver|d|p|dev|legal|login|page|layout|api)\b|\/(menu|kitchen|inbox|reservations|growth|agent|knowledge|qr|eat|driver|dev|pay)\/|AgentSwitch|nav\.ts|sections\.ts|insights\/Kpi|components\/shop|slug\]\/(products|stock|till)|slug\]\/page|slug\]\/analytics|lib\/(csv-menu|pos)/;
const FOOD = /restaurant|kitchen|\bagent|\bdish|\bguest|\bmenus?\b|\btable\b(?! )|\bfood\b|\bmeal|\bcook|مطعم|مطبخ|المساعد|الضيف|ضيوف|منيو|(?:^|\s)طبق|أطباق|أكل|ترابيز/i;

const problems = [];
for (const [k, [en, a]] of Object.entries(SHOP)) if (!(k in AR)) problems.push(`i18n-shop.ts: not a text of the dashboard: "${k}"`); else if (ph(en) !== ph(a) || ph(en).split(',').some(x => x && !ph(k).includes(x))) problems.push(`i18n-shop.ts: placeholders differ for "${k}"`);
for (const f of files) {
  if (f.endsWith('i18n-ar.ts') || f.endsWith('i18n-shop.ts')) continue;
  const s = readFileSync(f, 'utf8');
  for (const m of s.matchAll(/\b(?:t|tt)\(\s*(['"])((?:(?!\1)[^\\]|\\.)*)\1/g)) {
    const key = m[2].replace(/\\(['"])/g, '$1');
    if (!(key in AR)) problems.push(`${f.replace(src, 'src/')}: no Arabic for "${key}"`);
    else if (ph(key) !== ph(AR[key])) problems.push(`${f.replace(src, 'src/')}: placeholders differ for "${key}"`);
  }
  // texts that reach t() from somewhere else: a choice of two, the settings list, and what a cashier system answered
  const via = [...s.matchAll(/\bt\([^'"()]*\? '((?:[^'\\]|\\.)*)' : '((?:[^'\\]|\\.)*)'/g)].flatMap(m => [m[1], m[2]]);
  if (f.endsWith('settings/sections.ts')) via.push(...[...s.matchAll(/(?:group|label|about): '((?:[^'\\]|\\.)*)'/g)].map(m => m[1]));
  if (/lib\/pos\/|api\/pos\/|settings\/pos\//.test(f)) via.push(...[...s.matchAll(/(?:PosError\(|\berror: |new Error\([^'"]*|\|\| |, e\), )'([A-Z](?:[^'\\]|\\.)* (?:[^'\\]|\\.)*)'/g)].map(m => m[1]));
  // the supermarket's pages keep some of their words in tables
  if (/components\/shop\/|lib\/sheet|shell\/nav/.test(f)) via.push(...[...s.matchAll(/\b(?:title|hint|save|done|line|label|group): '((?:[^'\\]|\\.)*)'/g)].map(m => m[1]));
  if (f.endsWith('shop/Checklist.tsx')) via.push(...[...s.matchAll(/'([A-Z{](?:[^'\\]|\\.)* (?:[^'\\]|\\.)*)'/g)].map(m => m[1]));
  if (!NOT_SHOP.test(f.replace(src, ''))) for (const key of new Set([...via, ...[...s.matchAll(/\b(?:t|tt)\(\s*(['"])((?:(?!\1)[^\\]|\\.)*)\1/g)].map(m => m[2].replace(/\\(['"])/g, '$1'))]))
    if (!(key in SHOP) && !HIDDEN.has(key) && FOOD.test(`${key} ${AR[key] || ''}`)) problems.push(`${f.replace(src, 'src/')}: a supermarket would read "${key}" (${AR[key]})`);
  for (const key of via) if (!(key in AR)) problems.push(`${f.replace(src, 'src/')}: no Arabic for "${key}"`);
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`i18n ok: ${Object.keys(AR).length} Arabic texts, every t() key covered`);
