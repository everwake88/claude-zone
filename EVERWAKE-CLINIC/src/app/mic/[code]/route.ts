import { redirect } from "next/navigation";
import { getStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

/** The code on the desk's screen, opened on the doctor's phone. */
export async function GET(_: Request, { params }: RouteContext<"/mic/[code]">) {
  const { code } = await params;
  if (!/^[A-Za-z0-9_-]{24}$/.test(code)) redirect("/mic?problem=expired");
  // Not signed in on this phone yet: the code waits, and the sign-in comes back to it.
  if (!(await getStaff())) redirect(`/desk/login?next=/mic/${code}`);
  const { data } = await (await staffClient()).rpc("mic_pair", { p_code: code });
  redirect(data?.ok ? "/mic" : `/mic?problem=${data?.code === "other_doctor" ? "other_doctor" : "expired"}`);
}
