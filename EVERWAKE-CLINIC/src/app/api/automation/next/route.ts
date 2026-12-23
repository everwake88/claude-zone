import { after } from "next/server";
import { automation } from "@/lib/adapters/automation";
import { toMeta, type OutMessage } from "@/lib/adapters/whatsapp";
import { fromN8n, refused } from "@/lib/automation-key";
import { queueDue } from "@/lib/outbox";
import { serviceClient } from "@/lib/supabase/server";

const BATCH = 20;

/** What to send now. n8n asks every five minutes, and whenever the app wakes it. */
export async function POST(request: Request) {
  if (!fromN8n(request)) return refused();
  await queueDue();
  const { data, error } = await serviceClient().rpc("claim_messages", { p_limit: BATCH });
  if (error) throw new Error(`claim_messages: ${error.message}`);
  const claimed = data as { id: string; to: string; body: string; message: OutMessage | null; wa_phone_id: string }[];
  // A full batch means there is probably more: n8n is woken again rather than made to loop.
  if (claimed.length === BATCH) after(() => automation().wake().catch((e) => console.error("wake failed", e)));
  return Response.json({
    messages: claimed.map((m) => ({ id: m.id, from: m.wa_phone_id, payload: toMeta({ ...m, message: m.message ?? { buttons: [] } }) })),
  });
}
