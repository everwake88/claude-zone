"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { oneTimePassword } from "@/lib/accounts";
import { requireStaff } from "@/lib/session";
import { serviceClient, staffClient } from "@/lib/supabase/server";

export type NewAccount = { problem?: string; created?: { name: string; email: string; password: string } } | null;

const input = z.object({
  name: z.string().trim().min(3, "اكتب الاسم بالكامل.").max(80),
  email: z.email("الإيميل مش مظبوط."),
  role: z.enum(["owner", "secretary", "doctor", "lab_staff", "lab_doctor"], "اختار الدور."),
  doctor: z.string().optional(),
}).refine((v) => v.role !== "doctor" || z.uuid().safeParse(v.doctor).success, "اختار الدكتور من القايمة.");

export async function createAccount(_: NewAccount, data: FormData): Promise<NewAccount> {
  const owner = await requireStaff("owner");
  const parsed = input.safeParse({
    name: data.get("name"), email: String(data.get("email") ?? "").trim().toLowerCase(),
    role: data.get("role"), doctor: data.get("doctor") || undefined,
  });
  if (!parsed.success) return { problem: parsed.error.issues[0]!.message };
  const { name, email, role, doctor } = parsed.data;

  const admin = serviceClient();
  const password = oneTimePassword();
  const { data: made, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    if (error.code === "email_exists") return { problem: "الإيميل ده له حساب بالفعل." };
    console.error("createUser", error.message);
    return { problem: "الحساب متعملش. جرب تاني." };
  }
  const { error: attachError } = await admin.rpc("attach_staff", {
    p_user: made.user.id, p_clinic: owner.clinic.id, p_role: role, p_name: name, p_phone: null,
    p_doctor: role === "doctor" ? doctor : null,
  });
  if (attachError) {
    await admin.auth.admin.deleteUser(made.user.id);
    return { problem: attachError.message.includes("doctor_already") ? "الدكتور ده له حساب بالفعل." : "الحساب متعملش. جرب تاني." };
  }
  revalidatePath("/desk/staff");
  return { created: { name, email, password } };
}

/**
 * Only while the person has never signed in. After that nobody but them can change their
 * password, because whoever could do it to a doctor could read that doctor's reports.
 */
export async function newOneTimePassword(id: string): Promise<{ password: string } | { problem: string }> {
  await requireStaff("owner");
  // Read as the owner, so another clinic's account is simply not found.
  const { data: person } = await (await staffClient()).from("profiles").select("id, must_change_password").eq("id", id).maybeSingle();
  if (!person?.must_change_password) return { problem: "الحساب ده اتفتح قبل كده. صاحبه يقدر يغيّر كلمة السر من «نسيت كلمة السر»." };
  const password = oneTimePassword();
  const { error } = await serviceClient().auth.admin.updateUserById(id, { password });
  return error ? { problem: "كلمة السر متغيرتش. جرب تاني." } : { password };
}

export async function setActive(id: string, active: boolean): Promise<string | null> {
  await requireStaff("owner");
  const { data, error } = await (await staffClient()).rpc("set_staff_active", { p_profile: id, p_active: active });
  revalidatePath("/desk/staff");
  if (!error && data.ok) return null;
  return data?.code === "own_account" ? "مينفعش توقف حسابك إنت." : "التغيير متسجلش. جرب تاني.";
}
