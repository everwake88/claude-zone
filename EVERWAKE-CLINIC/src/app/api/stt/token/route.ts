import { z } from "zod";
import { demoStt, sttProvider } from "@/lib/adapters/stt";
import { getStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";
import { termsFor } from "@/lib/visit/load";

const ask = z.object({ visit: z.uuid() });
type Row = { id: string; ended_at: string | null; report_status: string; transcript: unknown[]; patients: { is_demo: boolean }; doctors: { id: string; specialties: { slug: string; name: string } } };
const no = (problem: string, status: number) => Response.json({ problem }, { status });

/** A key for one stream of sound, for the doctor of a consultation that is going on now. */
export async function POST(request: Request) {
  const parsed = ask.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return no("not_active", 400);
  if ((await getStaff())?.role !== "doctor") return no("not_active", 401);
  const { data: visit } = await (await staffClient()).from("visits")
    .select("id, ended_at, report_status, transcript, patients(is_demo), doctors(id, specialties(slug, name))").eq("id", parsed.data.visit).maybeSingle<Row>();
  if (!visit || visit.ended_at || visit.report_status !== "draft") return no("not_active", 409);

  // A written conversation must never end up in a real patient's file.
  const provider = sttProvider() ?? (visit.patients.is_demo ? demoStt : null);
  if (!provider) return no("not_connected", 409);
  try {
    return Response.json(await provider.createSession({
      specialty: visit.doctors.specialties, terms: provider === demoStt ? [] : await termsFor(visit.doctors.id), from: visit.transcript.length,
    }));
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.error("stt session:", why);
    // A refused key or an empty account stays refused; anything else is worth another try.
    return no(/ 40[0-3]\b/.test(why) ? "service" : "offline", 502);
  }
}
