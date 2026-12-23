"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { passItOn } from "@/lib/outbox";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

const PROBLEMS: Record<string, string> = {
  changed: "الدور اتحرك من جهاز تاني قبل ما تدوس. القايمة اتحدثت، بص عليها وجرب تاني.",
  too_late: "الخطوة دي عدى عليها وقت، مينفعش ترجع.",
  nobody_after: "مفيش حد بعده وصل، فمفيش حد يدخل مكانه.",
};

async function step(fn: string, args: Record<string, unknown>): Promise<string | null> {
  await requireStaff("owner", "secretary", "doctor");
  const { data, error } = await (await staffClient()).rpc(fn, args);
  if (error) return "الدور متحركش. اتأكد من النت وجرب تاني.";
  if (data.ok) after(passItOn);
  revalidatePath("/desk/queue");
  return data.ok ? null : (PROBLEMS[data.code] ?? "الدور متحركش. جرب تاني.");
}

/** Whoever is inside is done, and `next` goes in. Null: nobody goes in yet. */
export async function letIn(doctor: string, inside: string | null, next: string | null) {
  return step("queue_next", { p_doctor: doctor, p_inside: inside, p_next: next });
}
export async function goBack(doctor: string, inside: string | null) {
  return step("queue_back", { p_doctor: doctor, p_inside: inside });
}
/** Not in the room when their turn came: whoever is here next goes first. */
export async function skip(id: string) {
  return step("queue_skip", { p_id: id });
}
