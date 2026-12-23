"use server";

import { revalidatePath } from "next/cache";
import { parseEgyptianMobile } from "@/lib/phone";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

export type Saved = { ok: true } | { problem: string } | null;

export async function saveMessageSettings(_: Saved, data: FormData): Promise<Saved> {
  await requireStaff("owner");
  const hours = (name: string) => Number(data.get(name)) || null;
  const { data: result, error } = await (await staffClient()).rpc("save_message_settings", {
    p_first: hours("first"), p_second: hours("second"), p_morning: String(data.get("morning") ?? ""), p_queue: data.get("queue") === "on",
  });
  revalidatePath("/desk/settings");
  return !error && result.ok ? { ok: true } : { problem: "التغيير متسجلش. جرب تاني." };
}

export async function saveDoctorPhone(profile: string, typed: string): Promise<Saved> {
  await requireStaff("owner");
  const phone = typed.trim() ? parseEgyptianMobile(typed) : null;
  if (typed.trim() && !phone) return { problem: "الرقم مش مظبوط. اكتبه زي 01012345678." };
  const { data, error } = await (await staffClient()).rpc("set_staff_phone", { p_profile: profile, p_phone: phone });
  revalidatePath("/desk/settings");
  return !error && data.ok ? { ok: true } : { problem: "الرقم متسجلش. جرب تاني." };
}

/** Off, every new message goes straight to the front desk. */
export async function saveAssistant(on: boolean): Promise<{ problem: string } | null> {
  await requireStaff("owner");
  const { data, error } = await (await staffClient()).rpc("save_assistant", { p_on: on });
  revalidatePath("/desk/settings");
  return !error && data.ok ? null : { problem: "التغيير متسجلش. جرب تاني." };
}
