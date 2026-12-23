// The agency's own colour on the pages its customers open. Whatever they picked, words stay readable on it.
const INK = '#0b222e';
const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** bg: the colour as chosen · on: words over it · ink: the colour as a word or a line on white, or the plain ink when it is too pale for that */
export function brand(hex: unknown): { bg: string; on: string; ink: string } {
  const bg = typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : '#0a5564';
  return { bg, on: contrast(bg, '#ffffff') >= 4.5 ? '#ffffff' : contrast(bg, INK) >= 4.5 ? INK : contrast(bg, '#ffffff') > contrast(bg, INK) ? '#ffffff' : INK, ink: contrast(bg, '#ffffff') >= 4.5 ? bg : INK };
}
