"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { isUuid } from "@/lib/booking";
import { passItOn } from "@/lib/outbox";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";
import { isIsoDate } from "@/lib/time";

export type Booked = { id: string; patient: string; doctor: string; starts_at: string };
export type Told = Booked & { phone: string; is_demo: boolean };
export type Closing =
  | { at: "ask"; people: Booked[] }
  | { at: "closed"; people: Booked[] }
  | { at: "problem"; problem: string };
export type Opening = { at: "opened"; told: Told[] } | { at: "problem"; problem: string };

const PROBLEMS: Record<string, string> = {
  past: "اختار يوم من النهارده وجاي.",
  range: "راجع التواريخ: آخر يوم لازم يكون بعد أول يوم، وبحد أقصى ٣ شهور في المرة.",
  not_found: "الدكتور ده مش موجود دلوقتي. حدّث الصفحة.",
};
const FAILED = "متحفظش. اتأكد من النت وجرب تاني.";

function done() {
  after(passItOn);
  revalidatePath("/desk/appointments", "layout");
}

/** Whoever is booked on those days is shown first (`sure` false); with nobody booked there is nothing to ask. */
export async function closeDays(sure: boolean, form: FormData): Promise<Closing> {
  await requireStaff("owner", "secretary");
  const [doctor, from, to, reason] = ["doctor", "from", "to", "reason"].map((k) => String(form.get(k) ?? ""));
  if (!isIsoDate(from)) return { at: "problem", problem: PROBLEMS.past! };
  const asked = { p_doctor: isUuid(doctor) ? doctor : null, p_from: from, p_to: isIsoDate(to) ? to : from, p_reason: reason };
  const db = await staffClient();
  const call = async (save: boolean): Promise<Closing> => {
    const { data, error } = await db.rpc("close_days", { ...asked, p_save: save });
    if (error) return { at: "problem", problem: FAILED };
    return data.ok ? { at: save ? "closed" : "ask", people: data.people } : { at: "problem", problem: PROBLEMS[data.code] ?? FAILED };
  };
  let result = await call(sure);
  if (result.at === "ask" && result.people.length === 0) result = await call(true);
  if (result.at === "closed") done();
  return result;
}

export async function openDays(doctor: string | null, from: string, to: string): Promise<Opening> {
  await requireStaff("owner", "secretary");
  if (!isIsoDate(from) || !isIsoDate(to) || to < from) return { at: "problem", problem: PROBLEMS.range! };
  const { data, error } = await (await staffClient()).rpc("open_days", { p_doctor: doctor, p_from: from, p_to: to });
  if (error || !data.ok) return { at: "problem", problem: FAILED };
  done();
  return { at: "opened", told: data.told };
}
