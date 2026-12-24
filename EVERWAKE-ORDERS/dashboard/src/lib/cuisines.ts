// The kinds of food a restaurant can pick for its page, in both languages: kept in
// Arabic in the settings, shown and searched in either.
export const CUISINES: [ar: string, en: string][] = [
  ['برجر', 'Burgers'], ['فرايد تشيكن', 'Fried chicken'], ['بيتزا', 'Pizza'], ['مشويات', 'Grills'], ['كشري', 'Koshary'],
  ['فول وطعمية', 'Foul & falafel'], ['كريب', 'Crepes'], ['شاورما', 'Shawarma'], ['سوري', 'Syrian'], ['حواوشي', 'Hawawshi'],
  ['مأكولات بحرية', 'Seafood'], ['أكل بيتي', 'Home cooking'], ['مصري', 'Egyptian'], ['ساندوتشات', 'Sandwiches'], ['باستا', 'Pasta'],
  ['سوشي', 'Sushi'], ['آسيوي', 'Asian'], ['صحي', 'Healthy'], ['فطار', 'Breakfast'], ['فطير', 'Feteer'], ['مخبوزات', 'Bakery'],
  ['حلويات', 'Desserts'], ['آيس كريم', 'Ice cream'], ['قهوة', 'Coffee'], ['عصاير', 'Juices']
];
export const cuisineName = (c: string, lang: 'ar' | 'en') => (lang === 'en' && CUISINES.find(x => x[0] === c)?.[1]) || c;
export const cuisineList = (cs: string[], lang: 'ar' | 'en') => cs.map(c => cuisineName(c, lang)).join(lang === 'ar' ? '، ' : ', ');

// "burger" also finds the places that wrote برجر, and the other way round
export function bothLanguages(term: string): string[] {
  const t = term.trim().toLowerCase().replace(/s$/, '');
  if (t.length < 3) return [term];
  const hit = CUISINES.find(([ar, en]) => ar.includes(t) || en.toLowerCase().includes(t));
  return hit ? [term, hit[0]] : [term];
}

// prices in the language being read: 240 ج, 240 EGP
export const moneySign = (symbol: string | null | undefined, currency: string | null | undefined, lang: 'ar' | 'en') =>
  lang === 'en' && (!symbol || /[\u0600-\u06FF]/.test(symbol)) ? currency || 'EGP' : symbol || 'ج';
