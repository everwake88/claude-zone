import type { Metadata } from "next";
import Link from "next/link";
import { ClosedDays, type ClosedLine } from "@/components/desk/ClosedDays";
import { CloseDays } from "@/components/desk/CloseDays";
import { Live } from "@/components/desk/Live";
import { messageFate } from "@/components/desk/words";
import { sendsForReal } from "@/lib/adapters/automation";
import { bookingText, pagePath, type Facts } from "@/lib/messages";
import { formatPhone, whatsappLink } from "@/lib/phone";
import { requireStaff } from "@/lib/session";
import { siteUrl } from "@/lib/site";
import { staffClient } from "@/lib/supabase/server";
import { dateOf, formatTime, relativeDay } from "@/lib/time";

export const metadata: Metadata = { title: "أيام الإجازة" };

type DaysOff = {
  off: ClosedLine[];
  waiting: {
    id: string; patient: string; phone: string; is_demo: boolean; doctor: string; starts_at: string; token: string;
    told: { status: string; error: string | null } | null;
  }[];
};

export default async function DaysOffPage() {
  const staff = await requireStaff("owner", "secretary");
  const db = await staffClient();
  const { clinic } = staff;
  const today = dateOf(new Date(), clinic.timezone);
  const [{ data, error }, { data: doctors }, site] = await Promise.all([
    db.rpc("days_off").returns<DaysOff>(),
    db.from("doctors").select("id, name").eq("active", true).order("sort").order("name").returns<{ id: string; name: string }[]>(),
    siteUrl(),
  ]);
  if (error) throw new Error(`days_off: ${error.message}`);
  const { off, waiting } = data as DaysOff;
  const sendsItself = sendsForReal(clinic);

  return (
    <>
      <Live clinicId={clinic.id} tables={["appointments"]} />
      <p><Link href="/desk/appointments" className="link">المواعيد</Link></p>
      <h1 className="mt-1 text-[26px] font-bold">أيام الإجازة</h1>
      <p className="max-w-prose text-muted">اليوم اللي تقفله محدش يقدر يحجز فيه، واللي كان حاجز بيوصله اعتذار ويختار ميعاد تاني.</p>

      <div className="mt-6 grid max-w-6xl items-start gap-x-6 gap-y-8 xl:grid-cols-[1fr_360px]">
        <div className="space-y-8">
          {waiting.length > 0 && (
            <section aria-labelledby="waiting">
              <h2 id="waiting" className="text-[18px] font-bold">محتاجين ميعاد تاني</h2>
              <ul className="mt-2 overflow-hidden rounded-panel bg-white">
                {waiting.map((w) => {
                  const fate = w.told && messageFate(w.told.status, w.told.error);
                  const facts: Facts = { ...w, clinic };
                  return (
                    <li key={w.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-4 py-3 first:border-t-0">
                      <div className="min-w-0 leading-snug">
                        <p className="font-semibold [overflow-wrap:anywhere]">{w.patient}</p>
                        <p className="text-[15px]">{w.doctor}، كان {relativeDay(dateOf(w.starts_at, clinic.timezone), today)} {formatTime(w.starts_at, clinic.timezone)}</p>
                        <p className="text-[15px] text-muted">
                          {w.is_demo ? "مريض تجريبي" : <a href={`tel:${w.phone}`} dir="ltr" className="link">{formatPhone(w.phone)}</a>}
                          {fate && (w.is_demo || sendsItself) && <>، رسالة الاعتذار: <span className={fate.look}>{fate.text}</span></>}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {!sendsItself && !w.is_demo && (
                          <a href={whatsappLink(w.phone, bookingText("doctor_away", facts, site))} target="_blank" rel="noreferrer" className="btn btn-plain btn-sm">بلّغه على واتساب</a>
                        )}
                        <Link href={`/${pagePath.change({ clinic, token: w.token })}?src=desk`} prefetch={false} className="btn btn-plain btn-sm">اختارله ميعاد</Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          <ClosedDays lines={off} today={today} timezone={clinic.timezone} />
        </div>
        <CloseDays doctors={doctors ?? []} today={today} timezone={clinic.timezone} sendsItself={sendsItself} />
      </div>
    </>
  );
}
