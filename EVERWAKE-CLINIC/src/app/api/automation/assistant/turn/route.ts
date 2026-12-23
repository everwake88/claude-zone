import { z } from "zod";
import { openTurn } from "@/lib/assistant/turn";
import { fromN8n, refused } from "@/lib/automation-key";
import { siteUrl } from "@/lib/site";

const ask = z.object({ message: z.uuid() });

/** What the assistant should know to answer one message, or `skip` when nobody needs it any more. */
export async function POST(request: Request) {
  if (!fromN8n(request)) return refused();
  const parsed = ask.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "which message?" }, { status: 400 });
  const turn = await openTurn(parsed.data.message, await siteUrl());
  return Response.json(turn ? { skip: false, ...turn } : { skip: true });
}
