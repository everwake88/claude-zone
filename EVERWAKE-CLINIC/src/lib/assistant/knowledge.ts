import "server-only";
import { serviceClient } from "../supabase/server";
import type { IsoDate } from "../time";

/** What this clinic has written down about itself. The assistant knows nothing else. */
export type Knowledge = {
  clinic: { id: string; slug: string; name: string; about: string | null; address: string | null; map_url: string | null; phone: string | null; timezone: string };
  today: IsoDate;
  specialties: { slug: string; name: string; keywords: string[] }[];
  doctors: {
    id: string; name: string; title: string; bio: string; fee: number; specialty: string;
    next_free: string | null;
    hours: { weekday: number; start_time: string; end_time: string }[];
  }[];
  services: { name: string; description: string | null; price: number | null }[];
  tests: { code: string; name: string; price: number; prep_instructions: string | null; turnaround_hours: number }[];
  faqs: { question: string; answer: string }[];
};

type Home = { today: IsoDate; specialties: { slug: string; name: string; keywords: string[]; doctors: { id: string; next_free: string | null }[] }[] };

export async function loadKnowledge(clinicId: string): Promise<Knowledge> {
  const db = serviceClient();
  const own = <T>(table: string, columns: string, order: string) =>
    db.from(table).select(columns).eq("clinic_id", clinicId).eq("active", true).order(order).returns<T[]>();
  const clinic = await db.from("clinics").select("id, slug, name, about, address, map_url, phone, timezone").eq("id", clinicId)
    .single<Knowledge["clinic"]>();
  if (clinic.error) throw new Error(`clinics: ${clinic.error.message}`);
  const [home, doctors, services, tests, faqs] = await Promise.all([
    db.rpc("booking_clinic", { p_slug: clinic.data.slug }),
    own<{ id: string; name: string; title: string; bio: string; fee: number; doctor_schedules: Knowledge["doctors"][number]["hours"] }>(
      "doctors", "id, name, title, bio, fee, doctor_schedules(weekday, start_time, end_time)", "sort"),
    own<Knowledge["services"][number]>("services", "name, description, price", "name"),
    own<Knowledge["tests"][number]>("lab_tests", "code, name, price, prep_instructions, turnaround_hours", "name"),
    own<Knowledge["faqs"][number]>("faqs", "question, answer", "question"),
  ]);
  const failed = [home, doctors, services, tests, faqs].find((r) => r.error);
  if (failed) throw new Error(`knowledge: ${failed.error!.message}`);

  const { today, specialties } = home.data as Home;
  const known = new Map(doctors.data!.map((d) => [d.id, d]));
  return {
    clinic: clinic.data,
    today,
    specialties: specialties.map(({ slug, name, keywords }) => ({ slug, name, keywords })),
    doctors: specialties.flatMap((s) => s.doctors.flatMap(({ id, next_free }) => {
      const d = known.get(id);
      if (!d) return [];
      const { doctor_schedules: hours, ...rest } = d;
      return [{ ...rest, specialty: s.name, next_free, hours: hours.sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time)) }];
    })),
    services: services.data!,
    tests: tests.data!,
    faqs: faqs.data!,
  };
}
