import Link from "next/link";
import { Answers, type Faq, type Service } from "@/components/desk/Answers";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

export default async function AnswersPage() {
  await requireStaff("owner");
  const db = await staffClient();
  const [faqs, services] = await Promise.all([
    db.from("faqs").select("id, question, answer, active").order("active", { ascending: false }).order("question").returns<Faq[]>(),
    db.from("services").select("id, name, description, price, active").order("active", { ascending: false }).order("name").returns<Service[]>(),
  ]);
  if (faqs.error ?? services.error) throw new Error(`answers: ${(faqs.error ?? services.error)!.message}`);
  return (
    <div className="max-w-4xl">
      <Link href="/desk/settings" className="link text-[15px]">الإعدادات</Link>
      <h1 className="mt-1 text-[26px] font-bold">إجابات المساعد</h1>
      <p className="max-w-prose text-muted">
        المساعد بيرد من اللي مكتوب هنا بس، ومعاه أسعار الكشف والمواعيد وقايمة التحاليل. أي سؤال إجابته مش موجودة بيحوّله للعيادة.
      </p>
      <div className="mt-7 space-y-9">
        <Answers kind="faqs" title="أسئلة بتتكرر" about="اكتبها زي ما بتقولها للمريض." add="ضيف سؤال" items={faqs.data!} />
        <Answers kind="services" title="خدمات وأسعارها" about="غير الكشف والتحاليل." add="ضيف خدمة" items={services.data!} />
      </div>
    </div>
  );
}
