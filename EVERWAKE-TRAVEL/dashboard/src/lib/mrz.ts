// The two printed lines at the foot of a passport (ICAO 9303, TD3) carry their own check digits.
// The AI reads the letters; this arithmetic says whether it read them right. No I/O, so it is unit-tested.
export type Mrz = { surname: string; given: string; number: string; nationality: string; birth_date: string | null; sex: 'M' | 'F' | null; expiry_date: string | null; checks: { number: boolean; birth: boolean; expiry: boolean; all: boolean } };
const val = (c: string) => (c === '<' ? 0 : c >= '0' && c <= '9' ? c.charCodeAt(0) - 48 : c.charCodeAt(0) - 55);
export function checkDigit(s: string): number { const w = [7, 3, 1]; let n = 0; for (let i = 0; i < s.length; i++) n += val(s[i]) * w[i % 3]; return n % 10; }
const clean = (s: string) => s.toUpperCase().replace(/[«‹＜]/g, '<').replace(/\s+/g, '').replace(/[^A-Z0-9<]/g, '');
// places that hold only digits: letters a camera mistakes for them
const digits = (s: string) => s.replace(/O|Q|D/g, '0').replace(/I|L/g, '1').replace(/Z/g, '2').replace(/S/g, '5').replace(/B/g, '8').replace(/G/g, '6');
function dateOf(yymmdd: string, future: boolean, now = new Date()): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = +yymmdd.slice(0, 2), mm = +yymmdd.slice(2, 4), dd = +yymmdd.slice(4); if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const cur = now.getUTCFullYear() % 100; const year = future ? 2000 + yy : yy > cur ? 1900 + yy : 2000 + yy;
  return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}
export function parseMrz(l1: string, l2: string, now = new Date()): Mrz | null {
  const a = clean(l1).padEnd(44, '<').slice(0, 44); const b = clean(l2); if (!a.startsWith('P') || b.length < 42 || b.length > 45) return null;
  const x = b.padEnd(44, '<').slice(0, 44);
  const number = x.slice(0, 9), nc = digits(x[9]), nationality = x.slice(10, 13).replace(/</g, ''), birth = digits(x.slice(13, 19)), bc = digits(x[19]), sex = x[20], exp = digits(x.slice(21, 27)), ec = digits(x[27]), rest = x.slice(28, 42), rc = x[42], all = digits(x[43]);
  const names = a.slice(5).split('<<'); const words = (s = '') => s.replace(/</g, ' ').replace(/\s+/g, ' ').trim();
  const num = checkDigit(number) === +nc, bir = checkDigit(birth) === +bc, ex = checkDigit(exp) === +ec;
  const total = checkDigit(number + nc + birth + bc + exp + ec + rest + rc) === +all;
  return { surname: words(names[0]), given: words(names.slice(1).join(' ')), number: number.replace(/</g, ''), nationality, birth_date: dateOf(birth, false, now), sex: sex === 'M' || sex === 'F' ? sex : null, expiry_date: dateOf(exp, true, now), checks: { number: num, birth: bir, expiry: ex, all: num && bir && ex && total } };
}
