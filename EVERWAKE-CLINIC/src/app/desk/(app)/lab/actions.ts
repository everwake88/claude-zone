"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { loadOrder, RESULTS } from "@/lib/desk-lab";
import { cleanValues, type SampleStatus, type Value } from "@/lib/lab";
import { passItOn } from "@/lib/outbox";
import { requireStaff } from "@/lib/session";
import { serviceClient, staffClient } from "@/lib/supabase/server";

const OFFLINE = "متمش. اتأكد من النت وجرب تاني.";
const PROBLEMS: Record<string, string> = {
  changed: "حد تاني سبقك وغيّر حالة العينة. الصفحة اتحدثت، بص عليها وكمّل.",
  not_allowed: "الخطوة دي مش من صلاحيات حسابك.",
  empty: "النتيجة فاضية. اكتب قيمة واحدة على الأقل، أو ارفع ملف PDF.",
  invalid: "فيه سطر مكتوب بشكل مش مظبوط. راجع القيم وجرب تاني.",
  no_file: "الملف موصلش. ارفعه تاني.",
};
type Done = { ok: boolean; code?: string; ready?: boolean; files?: string[]; replaced?: string | null };

async function step(fn: string, args: Record<string, unknown>): Promise<{ problem: string | null; done?: Done }> {
  await requireStaff("lab_staff", "lab_doctor");
  const { data, error } = await (await staffClient()).rpc(fn, args);
  revalidatePath("/desk/lab", "layout");
  if (error) return { problem: OFFLINE };
  const done = data as Done;
  return done.ok ? { problem: null, done } : { problem: PROBLEMS[done.code ?? ""] ?? OFFLINE };
}

/** @param items without them, every sample of the order that is waiting for this step. */
export async function moveSamples(order: string, to: SampleStatus, items?: string[], note?: string): Promise<string | null> {
  const { problem, done } = await step("move_samples", { p_order: order, p_to: to, ...(items && { p_items: items }), ...(note && { p_note: note }) });
  if (done?.files?.length) await serviceClient().storage.from(RESULTS).remove(done.files);
  return problem;
}

/** Permission for this browser to put one PDF straight into the lab's private store. */
export async function uploadTicket(order: string, item: string): Promise<{ path: string; token: string } | null> {
  const staff = await requireStaff("lab_staff", "lab_doctor");
  const found = (await loadOrder(order))?.items.find((i) => i.id === item);
  if (!found || !["collected", "processing", "review"].includes(found.status)) return null;
  const { data, error } = await serviceClient().storage.from(RESULTS).createSignedUploadUrl(`${staff.clinic.id}/${item}/${randomUUID()}.pdf`);
  if (error) console.error("upload ticket", error.message);
  return data && { path: data.path, token: data.token };
}

export async function saveResult(order: string, item: string, rows: Value[], file: string | null, send: boolean): Promise<string | null> {
  const staff = await requireStaff("lab_staff", "lab_doctor");
  const { problem } = await step("save_result", { p_order: order, p_item: item, p_values: cleanValues(rows.slice(0, 60)), p_file: file, p_send: send });
  if (!problem) after(() => tidy(`${staff.clinic.id}/${item}`, file));
  return problem;
}

/** Files that were replaced, or uploaded and then taken off, are not kept. */
async function tidy(folder: string, keep: string | null) {
  const store = serviceClient().storage.from(RESULTS);
  const { data } = await store.list(folder);
  const extra = (data ?? []).map((f) => `${folder}/${f.name}`).filter((path) => path !== keep);
  if (extra.length) await store.remove(extra);
}

export async function approveResults(order: string, items: string[]): Promise<string | null> {
  const { problem, done } = await step("approve_results", { p_order: order, p_items: items });
  if (done?.ready) after(passItOn); // the last one: the patient hears
  return problem;
}
export async function reopenResult(order: string, item: string): Promise<string | null> {
  return (await step("reopen_result", { p_order: order, p_item: item })).problem;
}
export async function handOver(order: string): Promise<string | null> {
  return (await step("hand_over", { p_order: order })).problem;
}
