import Link from "next/link";
import { AuthForm } from "@/components/desk/AuthForm";
import { AuthPage } from "@/components/desk/AuthPage";
import { sendReset } from "../actions";

export default function ForgotPage() {
  return (
    <AuthPage title="نسيت كلمة السر">
      <p className="mt-2 text-muted">اكتب إيميلك ونبعتلك لينك تختار بيه كلمة سر جديدة.</p>
      <AuthForm action={sendReset} submit="ابعت اللينك" busy="بنبعت…" inputs={[
        { name: "email", label: "الإيميل", type: "email", autoComplete: "username" },
      ]} />
      <p className="mt-5 text-center"><Link href="/desk/login" className="link">رجوع للدخول</Link></p>
    </AuthPage>
  );
}
