import { after } from "next/server";
import { automation } from "@/lib/adapters/automation";
import { fromN8n, refused } from "@/lib/automation-key";
import { receive } from "@/lib/outbox";
import { siteUrl } from "@/lib/site";

/** Taps, messages and receipts from WhatsApp. n8n has already checked Meta's signature. */
export async function POST(request: Request) {
  if (!fromN8n(request)) return refused();
  const value = await request.json().catch(() => null);
  if (!value || typeof value !== "object") return Response.json({ error: "bad message" }, { status: 400 });
  await receive(value, await siteUrl());
  if (value.messages?.length) after(() => automation().wake().catch((e) => console.error("wake failed", e)));
  return Response.json({ ok: true });
}
