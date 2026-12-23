import { after } from "next/server";
import { z } from "zod";
import { automation } from "@/lib/adapters/automation";
import { closeTurn } from "@/lib/assistant/turn";
import { fromN8n, refused } from "@/lib/automation-key";
import { siteUrl } from "@/lib/site";

const reply = z.object({ message: z.uuid(), text: z.string().nullish(), error: z.string().nullish() });

/** What the assistant wrote. No text, or an error, and a person answers instead. */
export async function POST(request: Request) {
  if (!fromN8n(request)) return refused();
  const parsed = reply.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad reply" }, { status: 400 });
  const { message, text, error } = parsed.data;
  if (error) console.error("the assistant failed", message, error.slice(0, 500));
  const outcome = await closeTurn(message, error ? "" : (text ?? ""), await siteUrl());
  if (outcome !== "dropped") after(() => automation().wake().catch((e) => console.error("wake failed", e)));
  return Response.json({ outcome });
}
