import { toWesternDigits } from "./arabic";

/**
 * An Egyptian mobile in any way people write it → "+201xxxxxxxxx", or null.
 * Takes ٠١٠…, spaces and dashes, +20, 0020 and 20.
 */
export function parseEgyptianMobile(input: string): string | null {
  const digits = toWesternDigits(input).replace(/[^\d+]/g, "").replace(/^\+/, "").replace(/^00/, "");
  const national = digits.replace(/^20(?=0?1)/, "").replace(/^0/, "");
  return /^1[0125]\d{8}$/.test(national) ? `+20${national}` : null;
}

/** "+201012345678" → "0101 234 5678", the way it is read out loud. Other countries stay as they are. */
export function formatPhone(e164: string): string {
  const m = /^\+20(1\d{2})(\d{3})(\d{4})$/.exec(e164);
  return m ? `0${m[1]} ${m[2]} ${m[3]}` : e164;
}

/** Opens WhatsApp on a chat with this number and the message already typed. */
export function whatsappLink(e164: string, text: string): string {
  return `https://wa.me/${e164.replace("+", "")}?text=${encodeURIComponent(text)}`;
}

/** The desk's pretend patient. Plainly made up, and whatever is under it is marked as a sample, so nothing reaches it. */
export const TRIAL_PHONE = "+201000099900";
