"use server";

import { createHash, createHmac } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { emitSafely } from "@/lib/adapters/automation";
import { toWesternDigits } from "@/lib/arabic";
import { getSlot, readSource } from "@/lib/booking";
import { parseEgyptianMobile } from "@/lib/phone";
import { getStaff } from "@/lib/session";
import { siteUrl } from "@/lib/site";
import { serviceClient } from "@/lib/supabase/server";
import { dateOf, formatTime } from "@/lib/time";

export type FieldName = "name" | "phone" | "age" | "complaint" | "consent";
export type BookState = {
  errors?: Partial<Record<FieldName, string>>;
  problem?: string;
  /** The slot went to someone else: the same doctor's free slots that day. */
  others?: { at: string; label: string }[];
} | null;

const form = z.object({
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
  complaint: z.string().trim().max(1000, "اختصر شوية: لحد ١٠٠٠ حرف."),
  consent: z.literal("on", "محتاجين موافقتك عشان نكمل الحجز."),
});

const target = z.object({
  clinic: z.string().regex(/^[a-z0-9-]+$/),
  doctor: z.uuid(),
  at: z.iso.datetime(),
  request: z.uuid(),
});

const PROBLEMS: Record<string, string> = {
  too_many_bookings: "الرقم ده عليه ٥ حجوزات جاية. الغي واحد منهم أو كلم العيادة.",
  too_many_attempts: "في محاولات كتير من نفس الشبكة. استنى شوية وجرب تاني.",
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
  const person = parsed.data;
  // Only a signed-in front desk may book as the desk; anyone else with that tag is a web visitor.
  const claimed = readSource(data.get("src"));
  const staff = claimed === "desk" ? await getStaff() : null;
  const forDesk = staff?.role === "owner" || staff?.role === "secretary";
  const source = claimed === "desk" ? (forDesk ? "desk" : "web") : (claimed ?? "web");

  const { data: result, error } = await serviceClient().rpc("book_appointment", {
    p_slug: clinic, p_doctor: doctor, p_at: at,
    p_name: person.name, p_phone: person.phone, p_age: person.age,
    p_complaint: person.complaint, p_consent: true,
    p_source: source, p_request: requestId(request, doctor, at, person.phone, person.name), p_ip_hash: forDesk ? null : await visitorHash(),
  });
  if (error) {
    console.error("book_appointment", error.message);
    return { problem: "الحجز متسجلش. اتأكد من النت ودوس احجز تاني." };
  }
  if (!result.ok) {
    if (result.code === "slot_taken" || result.code === "slot_unavailable") {
      const slot = await getSlot(clinic, doctor, at);
      return {
        others: (slot?.slots ?? []).filter((s) => s.free)
          .map((s) => ({ at: s.at, label: formatTime(s.at, slot!.clinic.timezone) })),
      };
    }
    return { problem: PROBLEMS[result.code] ?? "الحجز متسجلش. ارجع واختار الميعاد تاني." };
  }

  if (!result.repeat) await announce("booking.received", clinic, result.id);
  redirect(forDesk ? `/desk/appointments?day=${dateOf(at)}` : `/c/${clinic}/b/${result.token}?new=1`);
}

export async function cancelBooking(clinic: string, token: string): Promise<{ problem: string } | null> {
  const { data, error } = await serviceClient().rpc("cancel_booking_by_token", { p_token: token });
  if (error) return { problem: "الإلغاء متمش. اتأكد من النت وجرب تاني." };
  if (!data.ok) return { problem: "الحجز ده مينفعش يتلغي من هنا. كلم العيادة." };
  await announce("booking.cancelled", clinic, data.id);
  revalidatePath(`/c/${clinic}/b/${token}`);
  return null;
}

/** Tells the automation, after the patient already has their answer. */
async function announce(type: "booking.received" | "booking.cancelled", slug: string, appointmentId: string) {
  const site = await siteUrl();
  after(async () => {
    const { data } = await serviceClient().from("clinics").select("id").eq("slug", slug).single();
    if (data) await emitSafely({ type, clinicId: data.id, appointmentId, siteUrl: site });
  });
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
