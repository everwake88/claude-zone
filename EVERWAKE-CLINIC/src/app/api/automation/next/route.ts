import { after } from "next/server";
import { automation, type Channel } from "@/lib/adapters/automation";
import { toPage } from "@/lib/adapters/page";
import { toMeta, type OutMessage } from "@/lib/adapters/whatsapp";
import { tend } from "@/lib/assistant/turn";
import { fromN8n, refused } from "@/lib/automation-key";
import { queueDue } from "@/lib/outbox";
import { serviceClient } from "@/lib/supabase/server";

const BATCH = 20;

/** What to send now. n8n asks every five minutes, and whenever the app wakes it. */
export async function POST(request: Request) {
  if (!fromN8n(request)) return refused();
  await tend();
  await queueDue();
  const { data, error } = await serviceClient().rpc("claim_messages", { p_limit: BATCH });
  if (error) throw new Error(`claim_messages: ${error.message}`);
  const claimed = data as { id: string; channel: Channel; to: string; body: string; message: OutMessage | null; account: string }[];
  // A full batch means there is probably more: n8n is woken again rather than made to loop.
  if (claimed.length === BATCH) after(() => automation().wake().catch((e) => console.error("wake failed", e)));
  return Response.json({
    messages: claimed.map((m) => {
      const message = m.message ?? { buttons: [] };
      return {
        id: m.id,
        // Which of n8n's two keys to send it with: WhatsApp's, or the Page's (Messenger and Instagram).
        via: m.channel === "whatsapp" ? "whatsapp" : "page",
        from: m.account,
        payload: m.channel === "whatsapp" ? toMeta({ ...m, message }) : toPage({ ...m, message }),
      };
    }),
  });
}
