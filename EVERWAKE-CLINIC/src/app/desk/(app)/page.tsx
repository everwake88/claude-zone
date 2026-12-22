import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/session";

export default async function DeskHome() {
  const { role } = await requireStaff();
  redirect(role === "lab_staff" || role === "lab_doctor" ? "/desk/tests" : "/desk/appointments");
}
