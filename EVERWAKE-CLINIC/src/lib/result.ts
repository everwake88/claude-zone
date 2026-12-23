import "server-only";
import type { Clinic } from "./booking";
import type { Value } from "./lab";
import { serviceClient } from "./supabase/server";

type Shared = { clinic: Clinic; is_demo: boolean; phone_end: string };
export type PatientResult = Shared & (
  | { state: "code"; code_sent: boolean; codes_left: number }
  | { state: "expired" } | { state: "being_checked" }
  | { state: "open"; patient: string; code: number; ordered_at: string; doctor: string; pickup: boolean; checking: boolean;
      items: { id: string; name: string; values: { items?: Value[] }; file: boolean; approved_at: string; approved_by: string | null }[] });

/** Holds the half hour a right code buys, on this phone and for this one page. */
export const VIEW_COOKIE = "result";

/** @param view what the cookie holds. Without the right one, nothing of the result comes back. */
export async function getResult(token: string, view: string | undefined): Promise<PatientResult | null> {
  const { data, error } = await serviceClient().rpc("result_by_token", { p_token: token, p_view: view ?? null });
  if (error) throw new Error(`result_by_token: ${error.message}`);
  return data as PatientResult | null;
}
