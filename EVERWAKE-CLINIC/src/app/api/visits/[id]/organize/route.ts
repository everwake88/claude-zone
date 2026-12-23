import { demoOrganizer, organizer, whatFailed, type Organized } from "@/lib/adapters/organizer";
import { getStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";
import { dateOf } from "@/lib/time";
import type { Turn, Voices } from "@/lib/visit/talk";

export const maxDuration = 300;

type Row = {
  id: string; started_at: string; report_status: string; transcript: Turn[]; voices: Voices; patient_id: string; doctor_id: string;
  patients: { is_demo: boolean }; doctors: { specialties: { slug: string; name: string } };
};
const no = (problem: string, status: number) => Response.json({ problem }, { status });

/** Sorts the words of a consultation into a draft report. The draft waits with the visit until the doctor saves it. */
export async function POST(_: Request, { params }: RouteContext<"/api/visits/[id]/organize">) {
  const staff = await getStaff();
  if (staff?.role !== "doctor") return no("not_allowed", 401);
  const db = await staffClient();
  const { data: v } = await db.from("visits")
    .select("id, started_at, report_status, transcript, voices, patient_id, doctor_id, patients(is_demo), doctors(specialties(slug, name))")
    .eq("id", (await params).id).maybeSingle<Row>();
  if (!v) return no("not_allowed", 404);
  if (v.report_status === "saved") return no("saved", 409);
  if (v.transcript.length === 0) return no("no_words", 409);
  const by = organizer() ?? (v.patients.is_demo ? demoOrganizer : null);
  if (!by) return no("not_connected", 409);

  const { data: summary } = await db.from("patient_doctor_summaries").select("summary").eq("patient_id", v.patient_id).eq("doctor_id", v.doctor_id).maybeSingle<{ summary: string }>();
  let made: Organized;
  try {
    made = await by.organize({
      turns: v.transcript, voices: v.voices, specialty: v.doctors.specialties, summary: summary?.summary ?? null, today: dateOf(v.started_at, staff.clinic.timezone),
    });
  } catch (e) {
    console.error("organizer:", whatFailed(e));
    return no("failed", 502);
  }
  const { draft, speakers } = made;
  const transcript = v.transcript.map((t) => (speakers[t.id] ? { ...t, speaker: speakers[t.id] } : t));
  const { error, count } = await db.from("visits").update({ report: draft, transcript }, { count: "exact" }).eq("id", v.id).eq("report_status", "draft");
  if (error || count !== 1) return no("failed", 502);
  return Response.json({ draft, transcript });
}
