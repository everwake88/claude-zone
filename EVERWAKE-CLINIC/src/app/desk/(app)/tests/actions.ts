"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { toWesternDigits } from "@/lib/arabic";
import type { Field } from "@/lib/lab";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

const whole = (message: string, min: number, max: number) => z.string().transform((v, ctx) => {
  const text = toWesternDigits(v).trim();
  const n = /^\d{1,6}$/.test(text) ? Number(text) : NaN;
  if (!(n >= min && n <= max)) ctx.addIssue({ code: "custom", message });
  return n;
});
const test = z.object({
  name: z.string().trim().min(2, "اكتب اسم التحليل.").max(80, "الاسم طويل زيادة."),
  code: z.string().trim().regex(/^[A-Za-z0-9-]{1,20}$/, "الكود حروف إنجليزي وأرقام، زي CBC."),
  price: whole("اكتب السعر بالجنيه، رقم بس.", 0, 999_999),
  hours: whole("اكتب عدد الساعات، من ١ لـ ٢٠٠٠.", 1, 2000),
  prep: z.string().trim().max(200, "اختصر التحضير، لحد ٢٠٠ حرف."),
  sensitive: z.boolean(),
});
export type TestInput = { name: string; code: string; price: string; hours: string; prep: string; sensitive: boolean; fields: Field[] };
const OFFLINE = "متحفظش. اتأكد من النت وجرب تاني.";
const PROBLEMS: Record<string, string> = {
  same_code: "فيه تحليل تاني بنفس الكود. غيّر الكود.", invalid: "فيه خانة مش مظبوطة. راجعها وجرب تاني.", not_allowed: "تعديل التحاليل لصاحب العيادة ودكتور المعمل بس.",
};

export async function saveTest(id: string | null, input: TestInput): Promise<string | null> {
  await requireStaff("owner", "lab_doctor");
  const parsed = test.safeParse(input);
  if (!parsed.success) return parsed.error.issues[0]!.message;
  const cut = (text: string | undefined, max: number) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const fields = input.fields.slice(0, 60).map((f) => ({ label: cut(f.label, 80), unit: cut(f.unit, 30), range: toWesternDigits(cut(f.range, 60)) })).filter((f) => f.label || f.unit || f.range);
  const { data, error } = await (await staffClient()).rpc("save_lab_test", { p_id: id, p: { ...parsed.data, fields } });
  revalidatePath("/desk/tests");
  return error ? OFFLINE : data.ok ? null : (PROBLEMS[data.code] ?? OFFLINE);
}

export async function showTest(id: string, active: boolean): Promise<string | null> {
  await requireStaff("owner", "lab_doctor");
  const { data, error } = await (await staffClient()).rpc("show_lab_test", { p_id: id, p_active: active });
  revalidatePath("/desk/tests");
  return error || !data.ok ? OFFLINE : null;
}
