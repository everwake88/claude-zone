import { redirect } from "next/navigation";
import { AuthForm } from "@/components/desk/AuthForm";
import { AuthPage } from "@/components/desk/AuthPage";
import { staffClient } from "@/lib/supabase/server";
import { setPassword } from "../actions";

export default async function SetPasswordPage() {
  const { data } = await (await staffClient()).auth.getUser();
  if (!data.user) redirect("/desk/login");
  return (
    <AuthPage title="اختار كلمة سر جديدة">
      <p className="mt-2 text-muted">١٠ حروف أو أكتر. إنت بس اللي هتعرفها.</p>
      <AuthForm action={setPassword} submit="احفظ وادخل" busy="بنحفظ…" inputs={[
        { name: "password", label: "كلمة السر الجديدة", type: "password", autoComplete: "new-password" },
        { name: "again", label: "اكتبها تاني", type: "password", autoComplete: "new-password" },
      ]} />
    </AuthPage>
  );
}
