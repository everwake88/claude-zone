"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { announce } from "@/lib/outbox";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

export type DeskStatus = "confirmed" | "cancelled" | "arrived" | "no_show";

const PROBLEMS: Record<string, string> = {
  too_early: "لسه بدري: الميعاد مجاش.",
  not_possible: "الحجز ده حالته اتغيرت. الصفحة اتحدثت.",
  slot_taken: "الميعاد ده بقى مع مريض تاني.",
};

export async function setStatus(id: string, status: DeskStatus): Promise<string | null> {
  await requireStaff("owner", "secretary");
  const { data, error } = await (await staffClient()).rpc("set_appointment_status", { p_id: id, p_status: status });
  if (error) return "التغيير متسجلش. اتأكد من النت وجرب تاني.";
  if (data.ok && data.changed && (status === "confirmed" || status === "cancelled")) {
    after(() => announce(`booking_${status}`, id));
  }
  revalidatePath("/desk/appointments");
  return data.ok ? null : (PROBLEMS[data.code] ?? "التغيير متسجلش. جرب تاني.");
}
