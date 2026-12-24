"use server";

import { revalidatePath } from "next/cache";
import { toWesternDigits } from "@/lib/arabic";
import { parseEgyptianMobile } from "@/lib/phone";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

export type Saved = { ok: true } | { problem: string } | null;

export async function saveMessageSettings(_: Saved, data: FormData): Promise<Saved> {
  await requireStaff("owner");
  const hours = (name: string) => Number(data.get(name)) || null;
  const { data: result, error } = await (await staffClient()).rpc("save_message_settings", {
    p_first: hours("first"), p_second: hours("second"), p_morning: String(data.get("morning") ?? ""), p_queue: data.get("queue") === "on", p_follow_up: Number(data.get("back") ?? 2),
  });
  revalidatePath("/desk/settings");
  return !error && result.ok ? { ok: true } : { problem: "التغيير متسجلش. جرب تاني." };
}

const pounds = (typed: FormDataEntryValue | null) => {
  const text = toWesternDigits(String(typed ?? "")).trim();
  return text === "" ? null : /^\d{1,5}$/.test(text) ? Number(text) : NaN;
};

/** Bookings already made keep the price they were made at. */
export async function savePrices(_: Saved, data: FormData): Promise<Saved> {
  await requireStaff("owner");
  const prices = data.getAll("doctor").map((doctor) => ({ doctor, fee: pounds(data.get(`fee-${doctor}`)), follow_up: pounds(data.get(`back-${doctor}`)) }));
  if (prices.some((p) => p.fee === null || Number.isNaN(p.fee) || Number.isNaN(p.follow_up))) return { problem: "فيه سعر مش مظبوط. اكتب الرقم بالجنيه، زي 300." };
  const { data: result, error } = await (await staffClient()).rpc("save_prices", { p_prices: prices, p_days: Number(data.get("days")) });
  revalidatePath("/desk/settings");
  return !error && result.ok ? { ok: true } : { problem: "الأسعار متسجلتش. جرب تاني." };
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
