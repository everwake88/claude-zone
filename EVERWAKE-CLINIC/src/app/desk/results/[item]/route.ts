import { fileAddress, noteOpened } from "@/lib/desk-lab";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

/** A result's file, for the lab and for the doctor who asked for it. The row policies decide which of them this is. */
export async function GET(_: Request, { params }: RouteContext<"/desk/results/[item]">) {
  const staff = await requireStaff("lab_staff", "lab_doctor", "doctor");
  const { item } = await params;
  const { data } = /^[0-9a-f-]{36}$/.test(item)
    ? await (await staffClient()).from("lab_results").select("file_path").eq("item_id", item).maybeSingle<{ file_path: string | null }>()
    : { data: null };
  const address = data?.file_path ? await fileAddress(data.file_path) : null;
  if (!address) return new Response("الملف مش موجود.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  await noteOpened(staff, [item]);
  return new Response(null, { status: 302, headers: { location: address, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
