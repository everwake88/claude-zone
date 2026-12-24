"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { announce, passItOn } from "@/lib/outbox";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

export type DeskStatus = "confirmed" | "cancelled" | "arrived" | "no_show";

const PROBLEMS: Record<string, string> = {
  too_early: "لسه بدري: الميعاد مجاش.",
  not_possible: "الحجز ده حالته اتغيرت. الصفحة اتحدثت.",
  slot_taken: "الميعاد ده بقى مع مريض تاني.",
  away: "اليوم ده مقفول. اختار للمريض ميعاد تاني الأول.",
};

export async function setStatus(id: string, status: DeskStatus): Promise<string | null> {
  await requireStaff("owner", "secretary");
  const { data, error } = await (await staffClient()).rpc("set_appointment_status", { p_id: id, p_status: status });
  if (error) return "التغيير متسجلش. اتأكد من النت وجرب تاني.";
  if (data.ok && data.changed) {
    // Someone who came, or who won't, moves today's line for the others.
    after(() => (status === "confirmed" || status === "cancelled" ? announce(`booking_${status}`, id) : passItOn()));
  }
  revalidatePath("/desk/appointments");
  revalidatePath("/desk/queue");
  return data.ok ? null : (PROBLEMS[data.code] ?? "التغيير متسجلش. جرب تاني.");
}
