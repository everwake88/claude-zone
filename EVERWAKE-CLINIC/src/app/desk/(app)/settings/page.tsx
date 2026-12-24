import { ChevronLeft, FileSpreadsheet } from "lucide-react";
import Link from "next/link";
import { DoctorPhone, PriceSettings, ReminderSettings } from "@/components/desk/MessageSettings";
import { ActionButton } from "@/components/booking/ActionButton";
import { ChannelIcon } from "@/components/desk/ChannelIcon";
import { CHANNELS } from "@/components/desk/words";
import { automation, hasChannel, type Channel } from "@/lib/adapters/automation";
import { toArabicDigits } from "@/lib/arabic";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";
import { saveAssistant } from "./actions";

type Doctor = { id: string; name: string; fee: number; follow_up_fee: number | null; profiles: { id: string; phone: string | null; active: boolean } | null };

const MORNINGS = Array.from({ length: 14 }, (_, i) => {
  const [hour, half] = [5 + Math.floor(i / 2), i % 2 ? "30" : "00"];
  return { value: `${String(hour).padStart(2, "0")}:${half}`, label: `${toArabicDigits(`${hour}:${half}`)} ص` };
});

export default async function SettingsPage() {
  const owner = await requireStaff("owner");
  const db = await staffClient();
  const [{ data: clinic, error }, { data: doctors }] = await Promise.all([
    db.from("clinics").select("settings").eq("id", owner.clinic.id)
      .single<{ settings: { reminder_hours?: number[]; doctor_schedule_time?: string; queue_messages?: boolean; assistant?: boolean; follow_up_days?: number; follow_up_fee_days?: number } }>(),
    db.from("doctors").select("id, name, fee, follow_up_fee, profiles(id, phone, active)").eq("active", true).order("sort").order("name").returns<Doctor[]>(),
  ]);
  if (error) throw new Error(`clinics: ${error.message}`);
  const hours = clinic.settings.reminder_hours ?? [24, 2];
  const morning = clinic.settings.doctor_schedule_time ?? "08:00";
  const server = automation().live;
  const assistant = clinic.settings.assistant !== false;
  const accounts = (doctors ?? []).filter((d) => d.profiles?.active);
  const without = (doctors ?? []).filter((d) => !d.profiles?.active);

  return (
    <>
      <h1 className="text-[26px] font-bold">الإعدادات</h1>
      <Link href="/desk/settings/clinic" className="mt-5 flex max-w-5xl items-center gap-3 rounded-panel bg-white px-5 py-4 hover:bg-gold-wash">
        <FileSpreadsheet aria-hidden size={22} strokeWidth={1.8} className="shrink-0 text-muted" />
        <span className="min-w-0">
          <span className="block text-[18px] font-bold">بيانات العيادة</span>
          <span className="block text-muted">الدكاترة ومواعيدهم والأسعار والتحاليل من ملف Excel، واللوجو والصور.</span>
        </span>
        <ChevronLeft aria-hidden size={20} className="ms-auto shrink-0 text-muted" />
      </Link>
      <div className="mt-6 grid max-w-5xl items-start gap-6 lg:grid-cols-2">
        <section aria-labelledby="channels" className="rounded-panel bg-white p-5">
          <h2 id="channels" className="text-[18px] font-bold">منين بتيجي الرسايل</h2>
          <ul className="mt-1">
            {(Object.keys(CHANNELS) as Channel[]).map((c) => {
              const on = server && hasChannel(owner.clinic, c);
              return (
                <li key={c} className="flex items-center gap-2.5 border-t border-line py-2.5 first:border-t-0">
                  <span aria-hidden className="text-muted"><ChannelIcon channel={c} /></span>
                  <span className="font-semibold">{CHANNELS[c]}</span>
                  <span className={`ms-auto text-[15px] ${on ? "text-positive" : "text-caution"}`}>{on ? "متوصل" : "لسه متوصلش"}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-[15px] text-muted">
            {server ? "اللي لسه متوصلش رسايله بتتكتب على الديسك ومش بتتبعت." : "لحد ما يتوصلوا، الرسايل بتتكتب على الديسك ومش بتتبعت لحد."}
          </p>
        </section>

        <section aria-labelledby="assistant" className="rounded-panel bg-white p-5">
          <h2 id="assistant" className="text-[18px] font-bold">
            المساعد: <span className={assistant ? "text-positive" : "text-caution"}>{assistant ? "بيرد على المرضى" : "مقفول"}</span>
          </h2>
          <p className="mt-1">
            {assistant
              ? "بيرد على الأسعار والتحاليل وبيحجز، ٢٤ ساعة. الشكاوى والأسئلة الطبية وأي حاجة مش متأكد منها بيحوّلها للعيادة."
              : "كل الرسايل بتيجي للعيادة على طول، والمساعد مش بيكتب لحد."}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Link href="/desk/settings/answers" className="btn btn-plain">إجابات المساعد</Link>
            <ActionButton run={saveAssistant.bind(null, !assistant)} busy="بنحفظ…" className={`btn ${assistant ? "btn-quiet" : "btn-plain"}`}>
              {assistant ? "اقفل المساعد" : "شغّل المساعد"}
            </ActionButton>
          </div>
        </section>

        <section aria-labelledby="times" className="rounded-panel bg-white p-5">
          <h2 id="times" className="mb-4 text-[18px] font-bold">الرسايل بتتبعت إمتى</h2>
          <ReminderSettings first={hours.find((h) => h >= 12) ?? 0} second={hours.find((h) => h < 12) ?? 0} back={clinic.settings.follow_up_days ?? 2} queue={clinic.settings.queue_messages !== false} morning={morning}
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

        <section aria-labelledby="prices" className="rounded-panel bg-white p-5">
          <h2 id="prices" className="text-[18px] font-bold">أسعار الدكاترة</h2>
          <p className="mb-3 text-muted">السعر الجديد بيمشي على الحجوزات اللي جاية. اللي اتحجز خلاص بيفضل بسعره.</p>
          <PriceSettings doctors={(doctors ?? []).map((d) => ({ id: d.id, name: d.name, fee: d.fee, followUp: d.follow_up_fee }))} days={clinic.settings.follow_up_fee_days ?? 14} />
        </section>
      </div>
    </>
  );
}
