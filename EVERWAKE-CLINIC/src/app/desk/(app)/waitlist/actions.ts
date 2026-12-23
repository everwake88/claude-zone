"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { passItOn } from "@/lib/outbox";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

export async function removeFromWaitlist(id: string): Promise<{ problem: string } | null> {
  await requireStaff("owner", "secretary");
  const { data, error } = await (await staffClient()).rpc("remove_from_waitlist", { p_id: id });
  if (error || !data.ok) return { problem: "متشالش من القايمة. جرب تاني." };
  after(passItOn);
  revalidatePath("/desk/waitlist");
  return null;
}
