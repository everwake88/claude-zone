const EASTERN = "٠١٢٣٤٥٦٧٨٩";

/** 1234 → ١٢٣٤ */
export function toArabicDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (d) => EASTERN[Number(d)]!);
}

/** ١٢٣ (Arabic) and ۱۲۳ (Persian keyboards) → 123 */
export function toWesternDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** Folds the spellings people mix up, so a search for "ركبه" finds "ركبة". */
export function foldArabic(value: string): string {
  const letters: Record<string, string> = {
    أ: "ا", إ: "ا", آ: "ا", ٱ: "ا", ى: "ي", ة: "ه", ؤ: "و", ئ: "ي",
  };
  return toWesternDigits(value)
    .toLowerCase()
    .replace(/[\u0640\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآٱىةؤئ]/g, (c) => letters[c]!)
    .replace(/\s+/g, " ")
    .trim();
}

/** Every word of the query starts a word of the text (with or without "ال"), or sits inside one. */
export function matchesQuery(text: string, query: string): boolean {
  const haystack = foldArabic(text);
  return foldArabic(query)
    .split(" ")
    .filter(Boolean)
    .every((word) => haystack.includes(word) || (word.startsWith("ال") && word.length > 4 && haystack.includes(word.slice(2))));
}

/**
 * Arabic counting: 1 and 2 have their own words, 3–10 take the plural, 11+ the singular.
 * count(3, ["ميعاد", "ميعادين", "مواعيد"]) → "٣ مواعيد"
 */
export function count(n: number, [one, two, few]: readonly [string, string, string]): string {
  if (n === 1) return `${one} ${one.endsWith("ة") ? "واحدة" : "واحد"}`;
  if (n === 2) return two;
  const rest = n % 100;
  return `${toArabicDigits(n)} ${rest >= 3 && rest <= 10 ? few : one}`;
}

/** "٣٠٠ جنيه", and nothing at all is said as people say it. */
export const priceText = (pounds: number) => (pounds === 0 ? "من غير رسوم" : `${toArabicDigits(pounds)} جنيه`);

/** "د. أحمد سامي" → "أ", for when there is no photo. One letter only: two Arabic letters
 *  side by side read as a word, and with some names a rude one. */
export function initial(name: string): string {
  return name.replace(/^د\s*[./]\s*/, "").trim()[0] ?? "";
}

// Names of two words. Half of "عبد الرحمن" is "slave", which is no way to greet anyone.
const STARTS = ["عبد", "أبو", "ابو", "أم", "ام"];
const ENDS = ["الدين", "الله", "الزهراء", "الإسلام", "الاسلام", "النبي", "الحق", "الهدى"];

/** "عبد الرحمن محمد" → "عبد الرحمن", "نور الدين علي" → "نور الدين", "منى خليل" → "منى" */
export function firstName(name: string): string {
  const [first = "", second] = name.trim().split(/\s+/);
  return second && (STARTS.includes(first) || ENDS.includes(second)) ? `${first} ${second}` : first;
}
