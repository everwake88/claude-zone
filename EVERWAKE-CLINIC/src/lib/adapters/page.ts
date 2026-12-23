import type { Channel } from "./automation";
import type { OutMessage } from "./whatsapp";

/**
 * The body of `POST /{page id}/messages`, for Messenger and for the Instagram account linked to
 * that Page. A day after the patient last wrote, only a person may answer, and says so with a tag.
 */
export function toPage(m: { to: string; body: string; message: OutMessage }) {
  return {
    recipient: { id: m.to },
    ...(m.message.tag ? { messaging_type: "MESSAGE_TAG", tag: m.message.tag } : { messaging_type: "RESPONSE" }),
    message: { text: m.body },
  };
}

const bytes = (text: string) => new TextEncoder().encode(text).length;
const letters = (text: string) => text.length;
/** How long one message may be. Instagram counts bytes, and an Arabic letter is two. */
const LIMIT: Record<Channel, [max: number, size: (text: string) => number]> = {
  whatsapp: [4000, letters], instagram: [980, bytes], messenger: [1900, letters],
};

/** Cuts a long reply at the ends of lines, then of sentences, then of words. */
export function split(text: string, channel: Channel): string[] {
  const [max, size] = LIMIT[channel];
  const cut = (piece: string, by: RegExp[]): string[] => {
    if (size(piece) <= max) return [piece];
    const [first, ...rest] = by;
    if (!first) { // one endless word
      const half = Math.ceil(piece.length / 2);
      return [...cut(piece.slice(0, half), []), ...cut(piece.slice(half), [])];
    }
    const parts: string[] = [];
    for (const bit of piece.split(first).flatMap((b) => cut(b, rest))) {
      const last = parts.at(-1);
      if (last !== undefined && size(last + bit) <= max) parts[parts.length - 1] = last + bit;
      else parts.push(bit);
    }
    return parts;
  };
  return cut(text.trim(), [/(?<=\n)/, /(?<=[.؟!،] )/, /(?<= )/]).map((p) => p.trim()).filter(Boolean);
}
