import "server-only";
import { matchesQuery, toWesternDigits } from "./arabic";
import type { LabItemFull, LabOrder } from "./lab";
import type { Staff } from "./session";
import { serviceClient, staffClient } from "./supabase/server";

export const RESULTS = "lab-results"; // the private bucket

async function ask<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (await staffClient()).rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/** Everything the lab still has to do; or, with words, any order by the patient's name or the code on a label. */
export const loadBoard = (find: string | null) => ask<LabOrder[]>("lab_board", find ? { p_find: toWesternDigits(find) } : {});
export const loadOrder = (id: string) =>
  /^[0-9a-f-]{36}$/.test(id) ? ask<LabOrder<LabItemFull> | null>("lab_order", { p_order: id }) : Promise.resolve(null);

export type OrderStatus = { id: string; code: number; status: "ordered" | "in_progress" | "ready"; at: string; readyAt: string | null; patient: string; doctor: string };

/** For the front desk: where each patient's tests are, and not which tests they are. */
export async function loadStatuses(find: string | null): Promise<OrderStatus[]> {
  let query = (await staffClient()).from("lab_orders").select("id, code, status, created_at, ready_at, patients(name), doctors(name)")
    .neq("status", "cancelled").order("created_at", { ascending: false }).limit(find ? 1000 : 60);
  if (!find) query = query.gt("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString());
  const { data, error } = await query
    .returns<{ id: string; code: number; status: OrderStatus["status"]; created_at: string; ready_at: string | null; patients: { name: string }; doctors: { name: string } }[]>();
  if (error) throw new Error(`lab_orders: ${error.message}`);
  return data.filter((o) => !find || String(o.code) === toWesternDigits(find).trim() || matchesQuery(o.patients.name, find)).slice(0, 60)
    .map((o) => ({ id: o.id, code: o.code, status: o.status, at: o.created_at, readyAt: o.ready_at, patient: o.patients.name, doctor: o.doctors.name }));
}

/** Kept for compliance and shown to nobody (SPEC rule 6). */
export async function noteOpened(staff: Staff, items: string[]): Promise<void> {
  if (!items.length) return;
  const { error } = await serviceClient().from("access_log")
    .insert(items.map((id) => ({ clinic_id: staff.clinic.id, profile_id: staff.id, subject: "lab_result", subject_id: id })));
  if (error) console.error("access_log", error.message);
}

/** An address for one file that works for a minute: long enough to open it, too short to pass on. */
export async function fileAddress(path: string): Promise<string | null> {
  const { data, error } = await serviceClient().storage.from(RESULTS).createSignedUrl(path, 60);
  if (error) console.error("lab file", error.message);
  return data?.signedUrl ?? null;
}
