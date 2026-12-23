import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MicPhone } from "@/components/visit/MicPhone";
import { getStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "مايك الكشف", robots: { index: false } };

type Open = { id: string; doctor_id: string; patients: { name: string }; appointments: { status: string } };

/** The doctor's own phone, on the desk between two people. */
export default async function MicPage({ searchParams }: PageProps<"/mic">) {
  const staff = await getStaff();
  if (!staff) redirect("/desk/login?next=/mic");
  const { problem } = await searchParams;
  const db = await staffClient();
  const [{ data: doctor }, { data: open }] = staff.role === "doctor" ? await Promise.all([
    db.from("doctors").select("id").eq("profile_id", staff.id).maybeSingle<{ id: string }>(),
    db.from("visits").select("id, doctor_id, patients(name), appointments!inner(status)").is("ended_at", null).eq("appointments.status", "in_consultation")
      .order("started_at", { ascending: false }).limit(1).maybeSingle<Open>(),
  ]) : [{ data: null }, { data: null }];

  if (!doctor || problem === "other_doctor") {
    return (
      <main className="flex min-h-dvh flex-col justify-center gap-5 bg-navy px-6 text-[17px] text-white">
        <h1 className="text-[26px] font-bold">{doctor ? "الكود ده لدكتور تاني" : "المايك بحساب الدكتور"}</h1>
        <p className="text-on-navy">الموبايل داخل بحساب {staff.name}. الكتابة وقت الكشف بتشتغل بحساب الدكتور اللي بيكشف بس، فاخرج وادخل بحسابه.</p>
        <Link href="/desk" className="btn btn-gold">افتح الديسك</Link>
      </main>
    );
  }
  return <MicPhone doctorId={doctor.id} open={open && { id: open.id, patient: open.patients.name }} expired={problem === "expired"} />;
}
