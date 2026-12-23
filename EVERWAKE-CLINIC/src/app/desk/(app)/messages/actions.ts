"use server";

import { revalidatePath } from "next/cache";
import { tapToTalk } from "@/lib/inbound";
import { passItOn, tapInTestMode } from "@/lib/outbox";
import { requireStaff } from "@/lib/session";
import { siteUrl } from "@/lib/site";
import { serviceClient } from "@/lib/supabase/server";

/** Test messages only: does what the patient's tap on that button would do. */
export async function tap(id: string, button: number): Promise<{ problem: string } | null> {
  const staff = await requireStaff("owner", "secretary");
  const { data } = await serviceClient().from("notifications").select("message")
    .eq("id", id).eq("clinic_id", staff.clinic.id).eq("status", "mock")
    .maybeSingle<{ message: { buttons?: { reply?: string }[] } | null }>();
  const code = data?.message?.buttons?.[button]?.reply;
  try {
    const done = code && (code.startsWith("talk:") ? await tapToTalk(code.slice(5)) : await tapInTestMode(code, await siteUrl()));
    revalidatePath("/desk/messages");
    return done ? null : { problem: "الزرار ده مبقاش شغال: الحجز اتمسح." };
  } catch (error) {
    console.error("test tap", error);
    return { problem: "محصلش حاجة. جرب تاني." };
  }
}

/** What n8n does every five minutes. Until it is connected, this button is the clock. */
export async function writeDue(): Promise<null> {
  await requireStaff("owner", "secretary");
  await passItOn();
  revalidatePath("/desk/messages");
  return null;
}
