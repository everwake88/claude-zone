import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/desk/AuthForm";
import { AuthPage } from "@/components/desk/AuthPage";
import { safeNext } from "@/lib/next-page";
import { getStaff } from "@/lib/session";
import { signIn } from "../actions";

export default async function LoginPage({ searchParams }: PageProps<"/desk/login">) {
  const { stopped, link, next } = await searchParams;
  if (await getStaff()) redirect(safeNext(next));
  return (
    <AuthPage title="دخول ديسك العيادة">
      {stopped && <p className="mt-3 text-muted">الحساب ده موقوف. كلم صاحب العيادة يشغّله.</p>}
      {link && <p className="mt-3 text-muted">اللينك ده خلص أو اتفتح من جهاز تاني. اطلب واحد جديد من «نسيت كلمة السر».</p>}
      <AuthForm action={signIn} submit="دخول" busy="بندخل…" inputs={[
        { name: "email", label: "الإيميل", type: "email", autoComplete: "username" },
        { name: "password", label: "كلمة السر", type: "password", autoComplete: "current-password" },
      ]}>
        <input type="hidden" name="next" value={safeNext(next)} />
        <p className="text-center"><Link href="/desk/forgot" className="link">نسيت كلمة السر</Link></p>
      </AuthForm>
    </AuthPage>
  );
}
