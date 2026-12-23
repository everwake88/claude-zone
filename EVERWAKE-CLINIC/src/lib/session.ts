import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { missingEnv } from "./env";
import { staffClient } from "./supabase/server";

export type Role = "owner" | "secretary" | "doctor" | "lab_staff" | "lab_doctor";
export const ROLE_NAMES: Record<Role, string> = {
  owner: "صاحب العيادة",
  secretary: "سكرتارية",
  doctor: "دكتور",
  lab_staff: "موظف معمل",
  lab_doctor: "دكتور معمل",
};

export type Staff = {
  id: string;
  name: string;
  role: Role;
  clinic: { id: string; slug: string; name: string; timezone: string; phone: string | null; wa_phone_id: string | null; fb_page_id: string | null; ig_account_id: string | null };
};

type Profile = { id: string; name: string; role: Role; active: boolean; must_change_password: boolean; clinic_id: string };

const getProfile = cache(async (): Promise<Profile | null> => {
  if (missingEnv().length) return null;
  const db = await staffClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return null;
  const { data } = await db.from("profiles")
    .select("id, name, role, active, must_change_password, clinic_id")
    .eq("id", auth.user.id).maybeSingle<Profile>();
  return data;
});

/** The signed-in staff member, or null for anyone who may not use the desk yet. */
export const getStaff = cache(async (): Promise<Staff | null> => {
  const profile = await getProfile();
  if (!profile?.active || profile.must_change_password) return null;
  const db = await staffClient();
  const { data: clinic } = await db.from("clinics").select("id, slug, name, timezone, phone, wa_phone_id, fb_page_id, ig_account_id")
    .eq("id", profile.clinic_id).single<Staff["clinic"]>();
  return clinic && { id: profile.id, name: profile.name, role: profile.role, clinic };
});

/** For desk pages and actions. The database checks again; this only chooses the screen. */
export async function requireStaff(...roles: Role[]): Promise<Staff> {
  const staff = await getStaff();
  if (!staff) {
    const profile = await getProfile();
    redirect(profile?.active && profile.must_change_password ? "/desk/set-password" : profile ? "/desk/login?stopped=1" : "/desk/login");
  }
  if (roles.length && !roles.includes(staff.role)) redirect("/desk");
  return staff;
}
