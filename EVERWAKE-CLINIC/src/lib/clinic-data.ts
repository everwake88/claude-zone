import "server-only";
import type { ClinicData } from "./clinic-file/tabs";
import { supabaseUrl } from "./env";
import { staffClient } from "./supabase/server";

/** Everything the owner can change with a file, as it is now. */
export async function loadClinicData(): Promise<ClinicData> {
  const { data, error } = await (await staffClient()).rpc("clinic_data");
  if (error || !data) throw new Error(`clinic_data: ${error?.message ?? "not the owner"}`);
  return data as ClinicData;
}

export const MEDIA = "clinic-media";
export const mediaAddress = (path: string) => `${supabaseUrl}/storage/v1/object/public/${MEDIA}/${path}`;
/** The path of a picture we keep, or null for one that lives somewhere else. */
export const mediaPath = (address: string | null) => {
  const start = mediaAddress("");
  return address?.startsWith(start) ? address.slice(start.length) : null;
};
