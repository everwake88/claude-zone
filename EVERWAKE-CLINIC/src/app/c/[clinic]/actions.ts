"use server";

import { createHash, createHmac } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { toWesternDigits } from "@/lib/arabic";
import { getSlot, PREFERENCES, readSource } from "@/lib/booking";
import { announce, passItOn } from "@/lib/outbox";
import { parseEgyptianMobile } from "@/lib/phone";
import { getStaff } from "@/lib/session";
import { serviceClient } from "@/lib/supabase/server";
import { dateOf, formatTime, isIsoDate } from "@/lib/time";

export type FieldName = "name" | "phone" | "age" | "complaint" | "consent";
export type BookState = {
  errors?: Partial<Record<FieldName, string>>;
  problem?: string;
  /** The slot went to someone else: the same doctor's free slots that day. */
  others?: { at: string; label: string }[];
} | null;

const person = {
  name: z.string().trim().min(3, "اكتب الاسم بالكامل.").max(80, "الاسم طويل زيادة. اكتبه في ٨٠ حرف أو أقل."),
  phone: z.string().transform((value, ctx) => {
    const phone = parseEgyptianMobile(value);
    if (!phone) ctx.addIssue({ code: "custom", message: "الرقم مش مظبوط. اكتبه ١١ رقم زي ٠١٠١٢٣٤٥٦٧٨." });
    return phone ?? z.NEVER;
  }),
  age: z.string().transform((value, ctx) => {
    const text = toWesternDigits(value).trim();
    const age = /^\d{1,3}$/.test(text) ? Number(text) : NaN;
    if (!(age <= 120)) ctx.addIssue({ code: "custom", message: "اكتب السن بالسنين، رقم بس. لو أقل من سنة اكتب ٠." });
    return age;
  }),
  consent: z.literal("on", "محتاجين موافقتك عشان نكمل."),
};
const form = z.object({ ...person, complaint: z.string().trim().max(1000, "اختصر شوية: لحد ١٠٠٠ حرف.") });
const waitForm = z.object({ ...person, preference: z.enum(PREFERENCES) });

const target = z.object({
  clinic: z.string().regex(/^[a-z0-9-]+$/),
  doctor: z.uuid(),
  at: z.iso.datetime(),
  request: z.uuid(),
});

const PROBLEMS: Record<string, string> = {
  too_many_bookings: "الرقم ده عليه ٥ حجوزات جاية. الغي واحد منهم أو كلم العيادة.",
  too_many_attempts: "فيه محاولات كتير من نفس الشبكة. جرب كمان شوية، أو كلم العيادة تحجزلك.",
};

export async function book(_previous: BookState, data: FormData): Promise<BookState> {
  const where = target.safeParse(Object.fromEntries(data));
  if (!where.success) return { problem: "الميعاد ده مش واضح. ارجع واختاره تاني." };
  const parsed = form.safeParse({
    name: data.get("name") ?? "", phone: data.get("phone") ?? "", age: data.get("age") ?? "",
    complaint: data.get("complaint") ?? "", consent: data.get("consent") ?? "",
  });
  if (!parsed.success) {
    const fields = z.flattenError(parsed.error).fieldErrors;
    return { errors: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v?.[0]])) };
  }

  const { clinic, doctor, at, request } = where.data;
  const patient = parsed.data;
  const { forDesk, source } = await whoBooks(data.get("src"));

  const { data: result, error } = await serviceClient().rpc("book_appointment", {
    p_slug: clinic, p_doctor: doctor, p_at: at,
    p_name: patient.name, p_phone: patient.phone, p_age: patient.age,
    p_complaint: patient.complaint, p_consent: true,
    p_source: source, p_request: requestId(request, doctor, at, patient.phone, patient.name), p_ip_hash: forDesk ? null : await visitorHash(),
  });
  if (error) {
    console.error("book_appointment", error.message);
    return { problem: "الحجز متسجلش. اتأكد من النت ودوس احجز تاني." };
  }
  if (!result.ok) {
    if (result.code === "slot_taken" || result.code === "slot_unavailable") return { others: await freeThatDay(clinic, doctor, at) };
    return { problem: PROBLEMS[result.code] ?? "الحجز متسجلش. ارجع واختار الميعاد تاني." };
  }

  if (!result.repeat) after(() => announce("booking_received", result.id));
  redirect(forDesk ? `/desk/appointments?day=${dateOf(at)}` : `/c/${clinic}/b/${result.token}?new=1`);
}

export async function cancelBooking(clinic: string, token: string): Promise<{ problem: string } | null> {
  const { data, error } = await serviceClient().rpc("cancel_booking_by_token", { p_token: token });
  if (error) return { problem: "الإلغاء متمش. اتأكد من النت وجرب تاني." };
  if (!data.ok) return { problem: "الحجز ده مينفعش يتلغي من هنا. كلم العيادة." };
  after(() => announce("booking_cancelled", data.id));
  revalidatePath(`/c/${clinic}/b/${token}`);
  return null;
}

export type MoveState = { problem?: string; others?: { at: string; label: string }[] } | null;

export async function moveBooking(clinic: string, token: string, doctor: string, at: string, source: string | null): Promise<MoveState> {
  const { data, error } = await serviceClient().rpc("move_booking", { p_token: token, p_doctor: doctor, p_at: at });
  if (error) return { problem: "الميعاد متغيرش. اتأكد من النت وجرب تاني." };
  if (!data.ok) {
    if (data.code === "slot_taken" || data.code === "slot_unavailable") return { others: await freeThatDay(clinic, doctor, at) };
    return { problem: "الحجز ده مينفعش يتغير من هنا. كلم العيادة." };
  }
  if (data.changed) after(() => announce("booking_moved", data.id));
  const { forDesk } = await whoBooks(source);
  redirect(forDesk ? `/desk/appointments?day=${dateOf(at)}` : `/c/${clinic}/b/${token}?moved=1`);
}

/** The doctor asked them back, so the clinic knows who they are: a time is all it takes. */
export async function bookFollowUp(clinic: string, token: string, doctor: string, at: string): Promise<MoveState> {
  const { data, error } = await serviceClient().rpc("book_follow_up", { p_token: token, p_at: at });
  if (error) return { problem: "الحجز متمش. اتأكد من النت وجرب تاني." };
  if (!data.ok && data.code !== "already") {
    if (data.code === "slot_taken" || data.code === "slot_unavailable") return { others: await freeThatDay(clinic, doctor, at, token) };
    return { problem: "المتابعة دي مبقتش مستنية تأكيد. لو محتاج ميعاد، كلم العيادة." };
  }
  if (data.ok) after(() => announce("booking_confirmed", data.id));
  redirect(`/c/${clinic}/b/${data.token}${data.ok ? "?new=1" : ""}`);
}

// ------------------------------------------------------------------ the waitlist

export type WaitState = { errors?: Partial<Record<FieldName, string>>; problem?: string; free?: boolean } | null;

const waitTarget = z.object({
  clinic: z.string().regex(/^[a-z0-9-]+$/),
  doctor: z.uuid(),
  from: z.string().refine(isIsoDate),
  to: z.string().refine(isIsoDate),
});

const WAIT_PROBLEMS: Record<string, string> = {
  too_many: "الرقم ده مستني ٥ مواعيد بالفعل. اخرج من قايمة منهم الأول.",
  too_many_attempts: PROBLEMS.too_many_attempts!,
};

export async function joinWaitlist(_previous: WaitState, data: FormData): Promise<WaitState> {
  // One radio carries both ends of the range the patient chose.
  const [from, to] = String(data.get("days") ?? "").split("/");
  const where = waitTarget.safeParse({ clinic: data.get("clinic"), doctor: data.get("doctor"), from, to });
  if (!where.success) return { problem: "اليوم مش واضح. ارجع واختاره تاني." };
  const parsed = waitForm.safeParse({
    name: data.get("name") ?? "", phone: data.get("phone") ?? "", age: data.get("age") ?? "",
    preference: data.get("preference") ?? "any", consent: data.get("consent") ?? "",
  });
  if (!parsed.success) {
    const fields = z.flattenError(parsed.error).fieldErrors;
    return { errors: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v?.[0]])) };
  }
  const { clinic, doctor } = where.data;
  const patient = parsed.data;
  const { forDesk, source } = await whoBooks(data.get("src"));
  const { data: result, error } = await serviceClient().rpc("join_waitlist", {
    p_slug: clinic, p_doctor: doctor, p_from: from, p_to: to, p_preference: patient.preference,
    p_name: patient.name, p_phone: patient.phone, p_age: patient.age, p_consent: true,
    p_source: source, p_ip_hash: forDesk ? null : await visitorHash(),
  });
  if (error) {
    console.error("join_waitlist", error.message);
    return { problem: "اسمك متسجلش. اتأكد من النت وجرب تاني." };
  }
  if (!result.ok) {
    if (result.code === "free_now") return { free: true };
    return { problem: WAIT_PROBLEMS[result.code] ?? "اسمك متسجلش. ارجع واختار اليوم تاني." };
  }
  redirect(forDesk ? "/desk/waitlist" : `/c/${clinic}/w/${result.token}`);
}

/** For someone who already has a booking. With no choices: anything earlier with the same doctor. */
export async function waitWithBooking(clinic: string, token: string, choice?: {
  doctor: string; days: string; preference: string;
}): Promise<{ problem: string } | null> {
  const [from, to] = choice?.days.split("/") ?? [];
  const { data, error } = await serviceClient().rpc("join_waitlist_for_booking", {
    p_token: token, ...(choice && { p_doctor: choice.doctor, p_from: from, p_to: to, p_preference: choice.preference }),
  });
  if (error || !data.ok) return { problem: "اسمك متسجلش. جرب تاني، أو كلم العيادة." };
  redirect(`/c/${clinic}/w/${data.token}`);
}

export async function acceptOffer(clinic: string, token: string, opening: string): Promise<{ problem?: string; taken?: boolean } | null> {
  const { data, error } = await serviceClient().rpc("accept_offer", { p_token: token, p_opening: opening });
  if (error) return { problem: "الحجز متمش. اتأكد من النت وجرب تاني." };
  if (!data.ok) {
    after(passItOn);
    revalidatePath(`/c/${clinic}/w/${token}`);
    return { taken: true };
  }
  if (!data.repeat) after(() => announce("booking_confirmed", data.id));
  const { data: link } = await serviceClient().from("appointment_tokens").select("token").eq("appointment_id", data.id).single();
  redirect(`/c/${clinic}/b/${link!.token}?new=1`);
}

export async function declineOffer(clinic: string, token: string, opening: string): Promise<null> {
  await serviceClient().rpc("decline_offer", { p_token: token, p_opening: opening });
  after(passItOn);
  revalidatePath(`/c/${clinic}/w/${token}`);
  return null;
}

export async function leaveWaitlist(clinic: string, token: string): Promise<null> {
  await serviceClient().rpc("leave_waitlist", { p_token: token });
  after(passItOn);
  revalidatePath(`/c/${clinic}/w/${token}`);
  return null;
}

// ------------------------------------------------------------------ shared

/** Only a signed-in front desk may book as the desk; anyone else with that tag is a web visitor. */
async function whoBooks(src: unknown) {
  const claimed = readSource(src);
  const staff = claimed === "desk" ? await getStaff() : null;
  const forDesk = staff?.role === "owner" || staff?.role === "secretary";
  return { forDesk, source: claimed === "desk" ? (forDesk ? "desk" : "web") : (claimed ?? "web") };
}

/** The slot went to someone else: the same doctor's other free times that day. */
async function freeThatDay(clinic: string, doctor: string, at: string, follow?: string) {
  const slot = await getSlot(clinic, doctor, at, follow);
  return (slot?.slots ?? []).filter((s) => s.free).map((s) => ({ at: s.at, label: formatTime(s.at, slot!.clinic.timezone) }));
}

/**
 * One id per person and slot on one opened form: a tap repeated on bad 4G is the same
 * booking, while going back and booking for someone else is a new one.
 */
function requestId(...parts: string[]): string {
  const h = createHash("sha256").update(parts.join("|")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** For the rate limit: tells visitors apart without keeping their address. */
async function visitorHash(): Promise<string> {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  return createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!).update(ip).digest("hex").slice(0, 32);
}
