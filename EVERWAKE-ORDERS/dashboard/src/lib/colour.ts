// A restaurant's colour, and what reads on it. Used by the menu pictures and the customers' pages.
export const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map(c => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
  return [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16) || 0) as [number, number, number];
};
export const hex = (c: number[]) => '#' + c.map(x => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
export const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
export const lum = (c: string) => { const [r, g, b] = rgb(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const onColor = (c: string) => (lum(c) > 0.45 ? '#1F1A17' : '#FFFFFF');
// the brand colour, dark enough to read on paper
export const inkOf = (c: string) => { let x = c; for (let i = 0; i < 6 && lum(x) > 0.18; i++) x = mix(x, '#000000', 0.2); return x; };
// a sign's ground: the colour itself when it is light, or dark enough for white text of any size
export const signOf = (c: string) => (lum(c) > 0.45 ? c : inkOf(c));
