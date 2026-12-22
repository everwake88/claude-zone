import "server-only";
import { headers } from "next/headers";

/**
 * The address that goes on printed cards and into messages. It has to outlive the
 * deployment that made it, so a preview's own address is the last resort.
 */
export async function siteUrl(): Promise<string> {
  const fixed = process.env.NEXT_PUBLIC_SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (fixed) return (/^https?:\/\//.test(fixed) ? fixed : `https://${fixed}`).replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const local = /^(localhost|127\.|\[::1\])/.test(host);
  return `${h.get("x-forwarded-proto")?.split(",")[0] ?? (local ? "http" : "https")}://${host}`;
}
