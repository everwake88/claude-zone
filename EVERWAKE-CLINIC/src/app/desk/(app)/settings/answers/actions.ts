"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { toWesternDigits } from "@/lib/arabic";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";
import type { Saved } from "../actions";

const faq = z.object({
  question: z.string().trim().min(3, "اكتب السؤال زي ما المرضى بيسألوه.").max(300, "السؤال طويل أوي."),
  answer: z.string().trim().min(2, "اكتب الإجابة.").max(1500, "الإجابة طويلة أوي، المساعد بيرد في سطرين تلاتة."),
});
const service = z.object({
  name: z.string().trim().min(2, "اكتب اسم الخدمة.").max(120, "الاسم طويل أوي."),
  description: z.string().trim().max(500, "الوصف طويل أوي.").transform((d) => d || null),
  price: z.string().transform((p) => toWesternDigits(p).replace(/[,٬\s]/g, ""))
    .pipe(z.string().regex(/^\d{0,6}$/, "السعر رقم بس، من غير كلام.")).transform((p) => (p ? Number(p) : null)),
});
const FORMS = { faqs: faq, services: service };

/** Owner only: the database refuses anyone else. `id` is null for a new one. */
export async function saveAnswer(kind: keyof typeof FORMS, id: string | null, data: FormData): Promise<Saved> {
  const owner = await requireStaff("owner");
  const parsed = FORMS[kind].safeParse(Object.fromEntries(data));
  if (!parsed.success) return { problem: parsed.error.issues[0]!.message };
  const db = await staffClient();
  const { data: saved, error } = id
    ? await db.from(kind).update(parsed.data).eq("id", id).select("id")
    : await db.from(kind).insert({ ...parsed.data, clinic_id: owner.clinic.id }).select("id");
  revalidatePath("/desk/settings/answers");
  return !error && saved.length ? { ok: true } : { problem: "التغيير متسجلش. جرب تاني." };
}

/** Taken off the list, not deleted: it can be brought back by the same button. */
export async function showAnswer(kind: keyof typeof FORMS, id: string, active: boolean): Promise<{ problem: string } | null> {
  await requireStaff("owner");
  const { data, error } = await (await staffClient()).from(kind).update({ active }).eq("id", id).select("id");
  revalidatePath("/desk/settings/answers");
  return !error && data.length ? null : { problem: "محصلش حاجة. جرب تاني." };
}
