import { redirect } from "next/navigation";
import { requireStaff, type Role } from "@/lib/session";

/** Where each person's day starts. */
const HOME: Record<Role, string> = {
  owner: "/desk/dashboard", secretary: "/desk/appointments", doctor: "/desk/appointments", lab_staff: "/desk/lab", lab_doctor: "/desk/lab",
};

export default async function DeskHome() {
  redirect(HOME[(await requireStaff()).role]);
}
