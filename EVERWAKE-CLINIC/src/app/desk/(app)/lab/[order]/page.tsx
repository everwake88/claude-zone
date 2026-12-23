import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Live } from "@/components/desk/Live";
import { OrderWork } from "@/components/lab/OrderWork";
import { loadOrder, noteOpened } from "@/lib/desk-lab";
import { ageText, clockText } from "@/lib/lab";
import { requireStaff } from "@/lib/session";

export const metadata = { title: "طلب تحاليل" };
const clock = () => Date.now();

export default async function OrderPage({ params }: PageProps<"/desk/lab/[order]">) {
  const staff = await requireStaff("lab_staff", "lab_doctor");
  const order = await loadOrder((await params).order);
  if (!order) notFound();
  await noteOpened(staff, order.items.filter((i) => i.values.items?.length || i.file).map((i) => i.id));
  const now = clock();
  const about = [ageText(order.birth_year, now), `طلب ${order.code} من ${order.doctor}`, clockText(order.ordered_at, staff.clinic.timezone, now), order.is_demo && "مريض تجريبي"].filter(Boolean).join("، ");
  return (
    <>
      <Live clinicId={staff.clinic.id} tables={["lab_orders", "lab_order_items"]} />
      <Link href="/desk/lab" className="btn btn-quiet btn-sm -ms-2 mb-2"><ChevronRight aria-hidden size={18} /> المعمل</Link>
      <OrderWork key={order.id} order={order} about={about} doctor={staff.role === "lab_doctor"} timezone={staff.clinic.timezone} now={now} />
    </>
  );
}
