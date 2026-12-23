import { notFound } from "next/navigation";
import { Live } from "@/components/desk/Live";
import { VisitScreen } from "@/components/visit/VisitScreen";
import { sttProvider } from "@/lib/adapters/stt";
import { toArabicDigits } from "@/lib/arabic";
import { requireStaff } from "@/lib/session";
import { dateOf, formatTime, longDate } from "@/lib/time";
import { loadVisit } from "@/lib/visit/load";

export const metadata = { title: "الكشف" };

export default async function VisitPage({ params }: PageProps<"/desk/visit/[id]">) {
  const staff = await requireStaff("doctor");
  const { id } = await params;
  const visit = /^[0-9a-f-]{36}$/.test(id) ? await loadVisit(staff, id) : null;
  if (!visit) notFound();
  const tz = staff.clinic.timezone;
  const today = dateOf(new Date(), tz);
  const { age } = visit.patient;
  const about = [
    age !== null && (age < 1 ? "أقل من سنة" : `${toArabicDigits(age)} سنة`),
    visit.day === today ? `ميعاده ${formatTime(visit.bookedAt, tz)}` : `زيارة ${longDate(visit.day)}`,
    visit.patient.demo && "مريض تجريبي",
  ].filter(Boolean).join("، ");
  return (
    <>
      <Live clinicId={staff.clinic.id} tables={visit.ended ? ["lab_orders", "lab_order_items"] : ["appointments", "lab_orders", "lab_order_items"]} />
      <VisitScreen key={visit.id} visit={visit} about={about} today={today} listens={sttProvider() ? "yes" : visit.patient.demo ? "sample" : "no"} />
      <p className="hidden print:block">الصفحة دي مش للطباعة.</p>
    </>
  );
}
