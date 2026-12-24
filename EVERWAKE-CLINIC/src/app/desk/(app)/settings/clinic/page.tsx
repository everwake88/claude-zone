import type { Metadata } from "next";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { Logo } from "@/components/Logo";
import { ClinicFile } from "@/components/desk/ClinicFile";
import { Picture } from "@/components/desk/Picture";
import { count } from "@/lib/arabic";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "بيانات العيادة" };

export default async function ClinicDataPage() {
  const owner = await requireStaff("owner");
  const db = await staffClient();
  const [{ data: clinic, error }, { data: doctors }, specialties, tests, services, faqs] = await Promise.all([
    db.from("clinics").select("logo_url").eq("id", owner.clinic.id).single<{ logo_url: string | null }>(),
    db.from("doctors").select("id, name, photo_url").eq("active", true).order("sort").order("name").returns<{ id: string; name: string; photo_url: string | null }[]>(),
    db.from("specialties").select("id", { count: "exact", head: true }).eq("active", true),
    db.from("lab_tests").select("id", { count: "exact", head: true }).eq("active", true),
    db.from("services").select("id", { count: "exact", head: true }).eq("active", true),
    db.from("faqs").select("id", { count: "exact", head: true }).eq("active", true),
  ]);
  if (error) throw new Error(`clinics: ${error.message}`);
  const have = ([
    [specialties.count, ["تخصص", "تخصصين", "تخصصات"]], [doctors?.length, ["دكتور", "دكتورين", "دكاترة"]], [services.count, ["خدمة", "خدمتين", "خدمات"]],
    [tests.count, ["تحليل", "تحليلين", "تحاليل"]], [faqs.count, ["سؤال", "سؤالين", "أسئلة"]],
  ] as const).flatMap(([n, words]) => (n ? [count(n, words)] : [])).join("، ");

  return (
    <>
      <p><Link href="/desk/settings" className="link">الإعدادات</Link></p>
      <h1 className="mt-1 text-[26px] font-bold">بيانات العيادة</h1>
      <div className="mt-6 grid max-w-5xl items-start gap-6 lg:grid-cols-[1.6fr_1fr]">
        <section aria-labelledby="file" className="rounded-panel bg-white p-5">
          <h2 id="file" className="text-[18px] font-bold">كل البيانات في ملف Excel واحد</h2>
          <p className="mt-1">التخصصات والدكاترة ومواعيدهم والأسعار والتحاليل والأسئلة. نزّله، عدّل فيه، وارفعه. هتشوف كل اللي هيتغيّر الأول، ومفيش حاجة بتتغيّر غير لما توافق.</p>
          <p className="mt-2 text-[15px] text-muted">{have ? `عندك دلوقتي ${have}.` : "الملف لسه فاضي، وفيه شرح كل خانة."}</p>
          <ClinicFile />
        </section>
        <section aria-labelledby="pictures" className="rounded-panel bg-white p-5">
          <h2 id="pictures" className="text-[18px] font-bold">اللوجو والصور</h2>
          <p className="mt-1 text-muted">المريض بيشوفهم وهو بيحجز.</p>
          <ul className="mt-2">
            <Picture of={null} name="لوجو العيادة" has={Boolean(clinic.logo_url)}>
              {clinic.logo_url ? <Logo src={clinic.logo_url} className="h-12 min-w-12 border border-line" /> : <span aria-hidden className="size-12 rounded-control border border-dashed border-control" />}
            </Picture>
            {(doctors ?? []).map((d) => <Picture key={d.id} of={d.id} name={d.name} has={Boolean(d.photo_url)}><Avatar name={d.name} photo={d.photo_url} size={48} /></Picture>)}
          </ul>
        </section>
      </div>
    </>
  );
}
