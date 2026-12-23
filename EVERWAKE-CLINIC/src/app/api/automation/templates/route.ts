import { templatesForMeta } from "@/lib/adapters/whatsapp";
import { fromN8n, refused } from "@/lib/automation-key";
import { siteUrl } from "@/lib/site";

/** The message texts, ready to submit to Meta for approval. */
export async function GET(request: Request) {
  if (!fromN8n(request)) return refused();
  return Response.json({ templates: templatesForMeta(await siteUrl()) });
}
