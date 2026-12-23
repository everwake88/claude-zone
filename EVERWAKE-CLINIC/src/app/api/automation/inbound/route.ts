import { after } from "next/server";
import { ZodError } from "zod";
import { automation } from "@/lib/adapters/automation";
import { fromN8n, refused } from "@/lib/automation-key";
import { answerAll, receive } from "@/lib/inbound";
import { siteUrl } from "@/lib/site";

/**
 * Messages, taps and receipts. From WhatsApp, one webhook `value` as it came; from Instagram and
 * Messenger, `{channel, entry, profile}`. n8n has already checked Meta's signature.
 */
export async function POST(request: Request) {
  if (!fromN8n(request)) return refused();
  const site = await siteUrl();
  const delivery = await request.json().catch(() => null);
  try {
    const waiting = await receive(delivery, site);
    after(async () => {
      await answerAll(waiting, site);
      await automation().wake().catch((e) => console.error("wake failed", e));
    });
    return Response.json({ ok: true, for_assistant: waiting.length });
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    console.error("unreadable delivery", error.issues.slice(0, 5));
    return Response.json({ error: "bad message" }, { status: 400 });
  }
}
