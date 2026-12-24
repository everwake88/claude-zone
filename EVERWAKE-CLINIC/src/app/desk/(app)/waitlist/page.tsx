import { WaitingRow, type Waiting } from "@/components/desk/WaitingRow";
import { KeepFresh } from "@/components/KeepFresh";
import { count } from "@/lib/arabic";
import type { Preference } from "@/lib/booking";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";
import { addDays, dateOf, formatTime, longDate, relativeDay, startOfDay } from "@/lib/time";

type Row = {
  id: string; preference: Preference; from_date: string; to_date: string; created_at: string;
  doctors: { name: string };
  patients: { name: string; phone: string; is_demo: boolean };
  appointments: { starts_at: string; status: string } | null;
  waitlist_offers: { status: string; slot_openings: { starts_at: string; closed_at: string | null } }[];
};

const PARTS: Record<Preference, string> = { any: "أي وقت", morning: "الصبح", afternoon: "بعد الضهر", evening: "بالليل" };

export default async function WaitlistPage() {
  const staff = await requireStaff("owner", "secretary");
  const db = await staffClient();
  const tz = staff.clinic.timezone;
  const today = dateOf(new Date(), tz);
  const [{ data, error }, { count: filled }, { data: doctors }] = await Promise.all([
    db.from("waitlist_entries")
      .select(`id, preference, from_date, to_date, created_at, doctors(name), patients(name, phone, is_demo),
        appointments(starts_at, status), waitlist_offers(status, slot_openings(starts_at, closed_at))`)
      .eq("status", "waiting").gte("to_date", today).order("created_at").limit(200).returns<Row[]>(),
    db.from("waitlist_offers").select("id", { count: "exact", head: true })
      .eq("status", "accepted").gt("answered_at", startOfDay(addDays(today, -30), tz)),
    db.from("doctors").select("id, name").eq("active", true).order("sort").order("name").returns<{ id: string; name: string }[]>(),
  ]);
  if (error) throw new Error(`waitlist: ${error.message}`);

  const at = (iso: string) => `${relativeDay(dateOf(iso, tz), today)} ${formatTime(iso, tz)}`;
  const rows = data.map((r): Waiting => ({
    id: r.id, patient: r.patients.name, phone: r.patients.is_demo ? null : r.patients.phone, doctor: r.doctors.name,
    wants: `${r.from_date === r.to_date
      ? relativeDay(r.from_date, today)
      : `${r.from_date > today ? `من ${relativeDay(r.from_date, today)} ` : ""}لحد ${relativeDay(r.to_date, today)}`}، ${PARTS[r.preference]}`,
    since: at(r.created_at),
    held: r.appointments && ["booked", "confirmed"].includes(r.appointments.status) ? at(r.appointments.starts_at) : null,
    offers: r.waitlist_offers.filter((o) => o.status === "open" && !o.slot_openings.closed_at).map((o) => at(o.slot_openings.starts_at)),
  }));

  return (
    <>
      <KeepFresh seconds={30} />
      <h1 className="text-[26px] font-bold">قايمة الانتظار</h1>
      <p className="max-w-prose text-muted">
        لما ميعاد يتلغى بيتعرض على أول ٣ مستنيينه، واللي يرد الأول بياخده.
        {filled ? ` القايمة ملت ${count(filled, ["ميعاد", "ميعادين", "مواعيد"])} في آخر ٣٠ يوم.` : ""}
      </p>
      <div className="mt-6 grid max-w-6xl items-start gap-x-6 gap-y-8 xl:grid-cols-[1fr_340px]">
        <section aria-label="المستنيين">
          {rows.length === 0 ? (
            <p className="rounded-panel bg-white p-6 text-muted">مفيش حد مستني. المريض بيدخل القايمة لوحده من صفحة الحجز لما يلاقي اليوم كامل، أو ضيفه إنت من هنا.</p>
          ) : (
            <ul className="overflow-hidden rounded-panel bg-white">{rows.map((w) => <WaitingRow key={w.id} w={w} />)}</ul>
          )}
        </section>
        {/* A plain form that opens the same page patients use, as the desk. */}
        <form action={`/c/${staff.clinic.slug}/waitlist`} className="space-y-4 rounded-panel bg-white p-5">
          <h2 className="text-[18px] font-bold">ضيف مريض للقايمة</h2>
          <input type="hidden" name="src" value="desk" />
          <label className="block">
            <span className="font-semibold">عايز أنهي دكتور؟</span>
            <select name="doctor" required className="field mt-1.5">
              {(doctors ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="font-semibold">يوم إيه؟</span>
            <input type="date" name="day" required dir="ltr" min={today} defaultValue={addDays(today, 1)} aria-label={`اليوم، من ${longDate(today)}`} className="field mt-1.5" />
          </label>
          <button type="submit" className="btn btn-gold w-full">كمّل بيانات المريض</button>
        </form>
      </div>
    </>
  );
}
