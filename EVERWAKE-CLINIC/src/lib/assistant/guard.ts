import { toWesternDigits } from "../arabic";
import type { Knowledge } from "./knowledge";

/**
 * The last look at a reply before it goes out. The brief asks for all of this already; these are
 * the mistakes a patient would pay for, so they are checked by the app too: a price the clinic
 * never set, a link that isn't ours, a booking that doesn't exist. Null when the reply is fine.
 */
export function problemIn(reply: string, k: Knowledge, seen: { patientText: string; site: string; hasBooking: boolean }): string | null {
  const text = toWesternDigits(reply).replace(/(\d)[,٬](\d{3})/g, "$1$2");

  const known = new Set([...k.doctors.map((d) => d.fee), ...k.services.flatMap((s) => s.price ?? []), ...k.tests.map((t) => t.price)]);
  for (const n of toWesternDigits(seen.patientText).match(/\d+/g) ?? []) known.add(Number(n));
  const amounts = [...text.matchAll(/(\d+)\s*(?:جنيه|جنية|ج\.م|EGP|LE\b)/gi)].map((m) => Number(m[1]));
  const listed = amounts.filter((a) => known.has(a));
  for (const amount of amounts) {
    if (!known.has(amount) && !isSum(amount, listed)) return `سعر مش في بيانات العيادة: ${amount}`;
  }

  const ours = [seen.site, k.clinic.map_url].filter((u): u is string => Boolean(u));
  for (const [link] of reply.matchAll(/https?:\/\/\S+/g)) {
    if (!ours.some((u) => link === u || link.startsWith(`${u}/`) || link.replace(/[.،؟!)]+$/, "") === u)) return `لينك مش بتاع العيادة: ${link}`;
  }

  if (!seen.hasBooking && /(?:تم|اتأكد|اتسجل)\s+(?:ال)?حجز|حجزت\s?ل|(?:^|\s)اتحجز/.test(reply)) return "قال إن الحجز تم ومفيش حجز";
  return null;
}

/** 80 + 150 + 60: the total of prices the same reply names. */
function isSum(total: number, parts: number[]): boolean {
  let sums = new Set([0]);
  for (const p of parts.slice(0, 16)) sums = new Set([...sums, ...[...sums].map((s) => s + p)]);
  return total > 0 && sums.has(total);
}

/** Models sometimes write markdown, which WhatsApp shows as it is. */
export const plain = (reply: string) => reply
  .replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#{1,6}\s+/gm, "").replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1: $2")
  .replace(/\n{3,}/g, "\n\n").trim();
