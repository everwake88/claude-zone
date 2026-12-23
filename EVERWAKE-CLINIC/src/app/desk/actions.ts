"use server";

import { redirect } from "next/navigation";
import { safeNext } from "@/lib/next-page";
import { siteUrl } from "@/lib/site";
import { serviceClient, staffClient } from "@/lib/supabase/server";

export type FormState = { problem?: string; done?: string } | null;

export async function signIn(_: FormState, data: FormData): Promise<FormState> {
  const db = await staffClient();
  const { error } = await db.auth.signInWithPassword({
    email: String(data.get("email") ?? "").trim(),
    password: String(data.get("password") ?? ""),
  });
  if (error) {
    return {
      problem: error.status === 429
        ? "محاولات كتير. استنى دقيقة وجرب تاني."
        : error.status === 400 ? "الإيميل أو كلمة السر غلط." : "الدخول متمش. اتأكد من النت وجرب تاني.",
    };
  }
  redirect(safeNext(data.get("next")));
}

export async function signOut() {
  await (await staffClient()).auth.signOut({ scope: "local" });
  redirect("/desk/login");
}

export async function sendReset(_: FormState, data: FormData): Promise<FormState> {
  const db = await staffClient();
  const { error } = await db.auth.resetPasswordForEmail(String(data.get("email") ?? "").trim(), {
    redirectTo: `${await siteUrl()}/desk/callback`,
  });
  if (error?.status === 429) return { problem: "بعتنا لينك من شوية. استنى دقيقة وجرب تاني." };
  if (error) console.error("resetPasswordForEmail", error.message);
  // The same answer either way, so the form does not reveal who has an account.
  return { done: "لو الإيميل ده له حساب، هيوصله لينك تغيير كلمة السر. افتحه من نفس الجهاز." };
}

export async function setPassword(_: FormState, data: FormData): Promise<FormState> {
  const password = String(data.get("password") ?? "");
  if (password.length < 10) return { problem: "كلمة السر لازم تكون ١٠ حروف أو أكتر." };
  if (password !== data.get("again")) return { problem: "الكلمتين مش زي بعض. اكتبهم تاني." };
  const db = await staffClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) redirect("/desk/login");
  const { error } = await db.auth.updateUser({ password });
  if (error) {
    return {
      problem: error.code === "same_password"
        ? "دي نفس كلمة السر المؤقتة. اختار كلمة جديدة."
        : error.code === "weak_password" ? "كلمة السر دي سهلة. زود عليها أرقام أو كلمات." : "كلمة السر متغيرتش. جرب تاني.",
    };
  }
  await serviceClient().from("profiles").update({ must_change_password: false }).eq("id", auth.user.id);
  redirect("/desk");
}
