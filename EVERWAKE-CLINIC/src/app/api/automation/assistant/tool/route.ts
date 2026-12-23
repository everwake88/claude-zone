import { z } from "zod";
import { TOOLS } from "@/lib/assistant/tools";
import { callTool } from "@/lib/assistant/turn";
import { fromN8n, refused } from "@/lib/automation-key";
import { siteUrl } from "@/lib/site";

const call = z.object({ message: z.uuid(), tool: z.enum(TOOLS), input: z.record(z.string(), z.unknown()).nullish() });

/** One tool call. `message` comes from the workflow, not from the model, so it can't reach another patient's chat. */
export async function POST(request: Request) {
  if (!fromN8n(request)) return refused();
  const parsed = call.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad call" }, { status: 400 });
  const { message, tool, input } = parsed.data;
  return Response.json(await callTool(message, tool, input ?? {}, await siteUrl()));
}
