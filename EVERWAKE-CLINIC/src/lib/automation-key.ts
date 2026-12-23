import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { KEY_HEADER } from "./adapters/automation";

/** Only n8n knows the key. Without one set, these addresses don't exist. */
export function fromN8n(request: Request): boolean {
  const secret = process.env.N8N_WEBHOOK_SECRET;
  const given = request.headers.get(KEY_HEADER);
  if (!secret || !given) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(secret), digest(given));
}

export const refused = () => Response.json({ error: "not allowed" }, { status: 401 });
