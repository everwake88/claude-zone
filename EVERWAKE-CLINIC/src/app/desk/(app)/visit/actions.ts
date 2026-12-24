"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { organizer, whatFailed } from "@/lib/adapters/organizer";
import { passItOn } from "@/lib/outbox";
import { qrPath } from "@/lib/qr";
import { requireStaff } from "@/lib/session";
import { siteUrl } from "@/lib/site";
import { serviceClient, staffClient } from "@/lib/supabase/server";
import { addDays, dateOf, isIsoDate, type IsoDate } from "@/lib/time";
import { cleanReport, isEmpty, plainSummary, type PastVisit, type Report } from "@/lib/visit/report";
import type { Turn, Voices } from "@/lib/visit/talk";

const PROBLEMS: Record<string, string> = {
  other_day: "الميعاد ده مش النهارده، فالكشف مينفعش يبدأ دلوقتي.",
  cancelled: "الحجز ده اتلغى. لو المريض هنا، السكرتارية تعمله حجز جديد.",
  saved: "التقرير اتحفظ خلاص. تقدر تعدّله من غير ما ترجع للكشف.",
};
const ORDER_PROBLEMS: Record<string, string> = {
  already_drawn: "فيه تحليل منهم عينته اتسحبت خلاص، فمينفعش يتشال من هنا. كلم المعمل.",
  unknown_test: "فيه تحليل منهم اتشال من قايمة المعمل. حدّث الصفحة واختار تاني.",
  old_visit: "الزيارة دي عدى عليها كام يوم. اطلب التحاليل من زيارة جديدة.",
  too_many: "أقصى حاجة ٢٥ تحليل في الطلب الواحد.",
};
const OFFLINE = "متمش. اتأكد من النت وجرب تاني.";

/** «ابدأ»: the patient goes in, and their whole history opens. */
export async function startVisit(appointment: string): Promise<string | null> {
  await requireStaff("doctor");
  const { data, error } = await (await staffClient()).rpc("start_visit", { p_appointment: appointment });
  if (error) return OFFLINE;
  if (!data.ok) return PROBLEMS[data.code] ?? "الكشف مبدأش. حدّث الصفحة وجرب تاني.";
  after(passItOn); // the line moved: whoever is next hears about it
  revalidatePath("/desk/queue");
  redirect(`/desk/visit/${data.visit}`);
}

async function step(fn: "end_visit" | "resume_visit", visit: string): Promise<string | null> {
  await requireStaff("doctor");
  const { data, error } = await (await staffClient()).rpc(fn, { p_visit: visit });
  if (error) return OFFLINE;
  if (!data.ok) return PROBLEMS[data.code] ?? "متمش. حدّث الصفحة وجرب تاني.";
  if (data.moved) after(passItOn);
  revalidatePath("/desk/queue");
  return null;
}
export async function endVisit(visit: string) { return step("end_visit", visit); }
export async function resumeVisit(visit: string) { return step("resume_visit", visit); }

/** This visit's whole list of tests. The lab sees it at once, and the patient is told how to prepare. */
export async function orderTests(visit: string, tests: string[]): Promise<string | null> {
  await requireStaff("doctor");
  const { data, error } = await (await staffClient()).rpc("order_tests", { p_visit: visit, p_tests: tests });
  if (error) return "الطلب متبعتش. اتأكد من النت وجرب تاني.";
  if (!data.ok) return ORDER_PROBLEMS[data.code] ?? "الطلب متبعتش. حدّث الصفحة وجرب تاني.";
  if (data.changed) after(passItOn);
  revalidatePath(`/desk/visit/${visit}`);
  return null;
}

/** The doctor says whose voice is whose. */
export async function saveVoices(visit: string, voices: Voices): Promise<string | null> {
  await requireStaff("doctor");
  const clean = Object.fromEntries(Object.entries(voices).filter(([k, v]) => /^[a-z0-9]{1,12}:[a-z0-9]{1,8}$/.test(k) && (v === "doctor" || v === "patient")).slice(0, 100));
  const { error } = await (await staffClient()).from("visits").update({ voices: clean }).eq("id", visit);
  return error ? OFFLINE : null;
}

/** Throws away the words and the draft of a visit nobody saved. The visit itself stays: the patient was seen. */
export async function discardWords(visit: string): Promise<string | null> {
  await requireStaff("doctor");
  const { error, count } = await (await staffClient()).from("visits")
    .update({ transcript: [], voices: {}, report: null }, { count: "exact" }).eq("id", visit).eq("report_status", "draft");
  revalidatePath(`/desk/visit/${visit}`);
  return error || count !== 1 ? OFFLINE : null;
}

export async function saveReport(visit: string, input: Report, followUp: IsoDate | null): Promise<string | null> {
  const staff = await requireStaff("doctor");
  const db = await staffClient();
  const { data: v } = await db.from("visits").select("transcript, patient_id, doctor_id").eq("id", visit).maybeSingle<{ transcript: Turn[]; patient_id: string; doctor_id: string }>();
  if (!v) return OFFLINE;
  const report = cleanReport(input, v.transcript);
  if (!report || isEmpty(report)) return "التقرير فاضي. اكتب سطر واحد على الأقل قبل ما تحفظ.";
  const today = dateOf(new Date(), staff.clinic.timezone);
  if (followUp !== null && (!isIsoDate(followUp) || followUp > addDays(today, 800))) return "تاريخ المتابعة مش مظبوط.";
  const { error, count } = await db.from("visits").update({
    report, report_status: "saved", saved_at: new Date().toISOString(), follow_up_date: followUp,
  }, { count: "exact" }).eq("id", visit);
  if (error || count !== 1) return "التقرير متحفظش. اتأكد من النت وجرب تاني، كلامك لسه هنا.";
  await refreshSummary(staff.clinic.id, staff.clinic.timezone, v.patient_id, v.doctor_id);
  revalidatePath(`/desk/visit/${visit}`);
  return null;
}

/** The plain lines are there at once. Better ones, read from every report, take their place a moment later. */
async function refreshSummary(clinic: string, timezone: string, patient: string, doctor: string) {
  const db = await staffClient();
  const { data } = await db.from("visits").select("started_at, report, follow_up_date").eq("patient_id", patient).eq("doctor_id", doctor).eq("report_status", "saved")
    .order("started_at", { ascending: false }).limit(12).returns<{ started_at: string; report: Report; follow_up_date: IsoDate | null }[]>();
  const visits: PastVisit[] = (data ?? []).map((r) => ({ date: dateOf(r.started_at, timezone), report: r.report, followUp: r.follow_up_date })).reverse();
  if (visits.length === 0) return;
  const stamp = new Date().toISOString();
  const { error } = await db.from("patient_doctor_summaries").upsert({ clinic_id: clinic, patient_id: patient, doctor_id: doctor, summary: plainSummary(visits), updated_at: stamp });
  if (error) return console.error("summary:", error.code);
  const by = organizer();
  if (!by) return;
  after(async () => {
    try {
      const summary = await by.summarize(visits);
      // Only if no newer report has been saved in the meantime.
      if (summary) await serviceClient().from("patient_doctor_summaries").update({ summary }).eq("patient_id", patient).eq("doctor_id", doctor).eq("updated_at", stamp);
    } catch (e) {
      console.error("summary:", whatFailed(e));
    }
  });
}

/** A one-time code for the doctor's own phone, drawn. Null once the visit is over. */
export async function micQr(visit: string): Promise<{ size: number; path: string } | null> {
  await requireStaff("doctor");
  const { data: code } = await (await staffClient()).rpc("mic_code", { p_visit: visit });
  return code ? qrPath(`${await siteUrl()}/mic/${code}`) : null;
}
