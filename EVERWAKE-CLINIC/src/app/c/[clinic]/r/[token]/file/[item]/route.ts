import { cookies } from "next/headers";
import { isToken } from "@/lib/booking";
import { fileAddress } from "@/lib/desk-lab";
import { rpc } from "@/lib/outbox";
import { VIEW_COOKIE } from "@/lib/result";

/** The lab's own PDF, for the phone that typed the code. Anyone else is sent to the page that asks for one. */
export async function GET(request: Request, { params }: RouteContext<"/c/[clinic]/r/[token]/file/[item]">) {
  const { clinic, token, item } = await params;
  const view = (await cookies()).get(VIEW_COOKIE)?.value;
  const path = view && isToken(token) && /^[0-9a-f-]{36}$/.test(item)
    ? await rpc<string | null>("result_file", { p_token: token, p_view: view, p_item: item }) : null;
  const address = path && (await fileAddress(path));
  return new Response(null, { status: 302, headers: { location: address || `/c/${encodeURIComponent(clinic)}/r/${encodeURIComponent(token)}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
