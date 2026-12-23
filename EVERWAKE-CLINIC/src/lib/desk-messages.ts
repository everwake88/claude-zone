import "server-only";
import type { MessageButton } from "./adapters/whatsapp";
import type { Staff } from "./session";
import { serviceClient, staffClient } from "./supabase/server";
import { dateOf, formatTime, type IsoDate } from "./time";

export type SentMessage = {
  id: string; type: string; to: string; body: string; status: string; error: string | null;
  at: string; day: IsoDate; time: string;
  /** The code stays on the server; the page only knows which button is which. */
  buttons: { text: string; link: string | null }[];
};

const PAGE = 40;

/** Newest first. `before` is the `at` of the last one on the page above. */
export async function loadMessages(staff: Staff, before: string | null, failedOnly: boolean): Promise<{ list: SentMessage[]; more: boolean }> {
  let query = (await staffClient()).from("notifications")
    .select("id, type, recipient_name, body, status, error, created_at")
    .neq("type", "chat") // replies in a conversation are read there
    .order("created_at", { ascending: false }).order("id").limit(PAGE + 1);
  if (before) query = query.lt("created_at", before);
  if (failedOnly) query = query.eq("status", "failed");
  const { data, error } = await query.returns<{
    id: string; type: string; recipient_name: string | null; body: string; status: string; error: string | null; created_at: string;
  }[]>();
  if (error) throw new Error(`notifications: ${error.message}`);
  const rows = data.slice(0, PAGE);

  // Buttons are read apart, for rows this person was just allowed to see.
  // The link to a result is the patient's: only a sample patient's is shown.
  const { data: extra } = await serviceClient().from("notifications").select("id, message, lab_orders(patients(is_demo))")
    .eq("clinic_id", staff.clinic.id).in("id", rows.map((r) => r.id))
    .returns<{ id: string; message: { buttons?: MessageButton[] } | null; lab_orders: { patients: { is_demo: boolean } } | null }[]>();
  const buttons = new Map((extra ?? []).map((e) =>
    [e.id, e.lab_orders && !e.lab_orders.patients.is_demo ? [] : (e.message?.buttons ?? []).filter((b) => !b.copy)]));

  return {
    more: data.length > PAGE,
    list: rows.map((r) => ({
      id: r.id, type: r.type, to: r.recipient_name ?? "رقم مش متسجل", body: r.body, status: r.status, error: r.error,
      at: r.created_at, day: dateOf(r.created_at, staff.clinic.timezone), time: formatTime(r.created_at, staff.clinic.timezone),
      buttons: (buttons.get(r.id) ?? []).map((b) => ({ text: b.text, link: b.link ? `/${b.link}` : null })),
    })),
  };
}

export async function countFailed(): Promise<number> {
  const { count } = await (await staffClient()).from("notifications").select("id", { count: "exact", head: true })
    .eq("status", "failed").neq("type", "chat").gt("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString());
  return count ?? 0;
}
