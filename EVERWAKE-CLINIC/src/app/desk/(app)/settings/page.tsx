import Link from "next/link";
import { DoctorPhone, ReminderSettings } from "@/components/desk/MessageSettings";
import { automation } from "@/lib/adapters/automation";
import { toArabicDigits } from "@/lib/arabic";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

type Doctor = { id: string; name: string; profiles: { id: string; phone: string | null; active: boolean } | null };

const MORNINGS = Array.from({ length: 14 }, (_, i) => {
  const [hour, half] = [5 + Math.floor(i / 2), i % 2 ? "30" : "00"];
  return { value: `${String(hour).padStart(2, "0")}:${half}`, label: `${toArabicDigits(`${hour}:${half}`)} ص` };
});

export default async function SettingsPage() {
  const owner = await requireStaff("owner");
  const db = await staffClient();
  const [{ data: clinic, error }, { data: doctors }] = await Promise.all([
    db.from("clinics").select("settings").eq("id", owner.clinic.id)
      .single<{ settings: { reminder_hours?: number[]; doctor_schedule_time?: string } }>(),
    db.from("doctors").select("id, name, profiles(id, phone, active)").eq("active", true).order("sort").returns<Doctor[]>(),
  ]);
  if (error) throw new Error(`clinics: ${error.message}`);
  const hours = clinic.settings.reminder_hours ?? [24, 2];
  const morning = clinic.settings.doctor_schedule_time ?? "08:00";
  const [server, number] = [automation().live, Boolean(owner.clinic.wa_phone_id)];
  const accounts = (doctors ?? []).filter((d) => d.profiles?.active);
  const without = (doctors ?? []).filter((d) => !d.profiles?.active);

  return (
    <>
      <h1 className="text-[26px] font-bold">الإعدادات</h1>
      <div className="mt-6 grid max-w-5xl items-start gap-6 lg:grid-cols-2">
        <section aria-labelledby="wa" className="rounded-panel bg-white p-5 lg:col-span-2">
          <h2 id="wa" className="text-[18px] font-bold">
            واتساب: <span className={server && number ? "text-positive" : "text-caution"}>{server && number ? "متوصل وبيبعت" : "وضع التجربة"}</span>
          </h2>
          <p className="mt-1 max-w-prose">
            {server && number
              ? "الرسايل بتتبعت من رقم العيادة لوحدها."
              : `الرسايل بتتكتب ومش بتتبعت. ناقص ${[!server && "ربط n8n", !number && "رقم واتساب العيادة"].filter(Boolean).join(" و")}، وبعدها هتتبعت لوحدها من غير أي تغيير هنا.`}
            {" "}<Link href="/desk/messages" className="link font-semibold">شوف الرسايل</Link>
          </p>
        </section>

        <section aria-labelledby="times" className="rounded-panel bg-white p-5">
          <h2 id="times" className="mb-4 text-[18px] font-bold">الرسايل بتتبعت إمتى</h2>
          <ReminderSettings first={hours.find((h) => h >= 12) ?? 0} second={hours.find((h) => h < 12) ?? 0} morning={morning}
            mornings={MORNINGS.some((m) => m.value === morning) ? MORNINGS : [...MORNINGS, { value: morning, label: `${toArabicDigits(morning)} ص` }].sort((a, b) => a.value.localeCompare(b.value))} />
        </section>

        <section aria-labelledby="phones" className="rounded-panel bg-white p-5">
          <h2 id="phones" className="text-[18px] font-bold">واتساب الدكاترة</h2>
          <p className="mb-2 text-muted">كل دكتور بيوصله جدول يومه على الرقم ده الصبح.</p>
          {accounts.map((d) => <DoctorPhone key={d.id} profile={d.profiles!.id} name={d.name} phone={d.profiles!.phone} />)}
          {without.length > 0 && (
            <p className={accounts.length ? "border-t border-line pt-3" : ""}>
              {without.map((d) => d.name).join("، ")}: لسه من غير حساب. <Link href="/desk/staff" className="link font-semibold">اعمل حساب</Link>
            </p>
          )}
        </section>
      </div>
    </>
  );
}
