import { z } from "zod";
import { readOutcome } from "@/lib/adapters/whatsapp";
import { fromN8n, refused } from "@/lib/automation-key";
import { serviceClient } from "@/lib/supabase/server";

const report = z.object({ id: z.uuid(), status: z.number().nullish(), answer: z.unknown() });

/** What Meta said about one message, passed on by n8n as it came. */
export async function POST(request: Request) {
  if (!fromN8n(request)) return refused();
  const parsed = report.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad report" }, { status: 400 });
  const { id, status, answer } = parsed.data;
  const outcome = readOutcome(status ?? null, answer);
  const { error } = await serviceClient().rpc("message_result", {
    p_id: id, p_ok: outcome.ok, p_external_id: outcome.externalId, p_error: outcome.error, p_retry: outcome.retry,
  });
  if (error) throw new Error(`message_result: ${error.message}`);
  return Response.json({ sent: outcome.ok });
}
