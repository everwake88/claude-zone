"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { automation, sendsForReal, type Channel } from "@/lib/adapters/automation";
import { split } from "@/lib/adapters/page";
import { answerAgain } from "@/lib/assistant/turn";
import type { Mode, Tag } from "@/lib/desk-inbox";
import { receiveTrial } from "@/lib/inbound";
import { askToContinue } from "@/lib/outbox";
import { requireStaff } from "@/lib/session";
import { siteUrl } from "@/lib/site";
import { staffClient } from "@/lib/supabase/server";

type Problem = { problem: string } | null;
type Conversation = { id: string; channel: Channel; external_thread_id: string; phone: string | null; name: string | null; is_demo: boolean; last_patient_at: string };

const PROBLEMS: Record<string, string> = {
  window_closed: "وقت الرد المسموح خلص. لما المريض يكتب تاني هتقدر ترد.",
  assistant_off: "المساعد مقفول من الإعدادات.",
  invalid: "الرسالة فاضية أو طويلة أوي.",
  not_allowed: "المحادثة دي مش متاحة ليك.",
};
const AGAIN = "محصلش حاجة. جرب تاني.";

/** Runs one database function as this person; the database decides whether they may. */
async function call(fn: string, args: Record<string, unknown>): Promise<{ ok: boolean; code?: string; answer?: string | null }> {
  await requireStaff("owner", "secretary");
  const { data, error } = await (await staffClient()).rpc(fn, args);
  if (error) console.error(fn, error.message);
  revalidatePath("/desk/inbox");
  return error ? { ok: false } : (data ?? { ok: true });
}
const problem = (r: { ok: boolean; code?: string }): Problem => (r.ok ? null : { problem: PROBLEMS[r.code ?? ""] ?? AGAIN });

/** RLS returns it only to this clinic's front desk. */
async function find(id: string): Promise<Conversation | null> {
  const { data } = await (await staffClient()).from("conversations")
    .select("id, channel, external_thread_id, phone, name, is_demo, last_patient_at").eq("id", id).maybeSingle<Conversation>();
  return data;
}

export async function reply(id: string, text: string): Promise<Problem> {
  const staff = await requireStaff("owner", "secretary");
  const v = await find(id);
  if (!v) return { problem: PROBLEMS.not_allowed! };
  if (!text.trim()) return { problem: PROBLEMS.invalid! };
  const live = sendsForReal(staff.clinic, v.channel) && !v.is_demo;
  const r = await call("send_chat", { p_conversation: id, p_parts: split(text, v.channel), p_live: live });
  if (r.ok && live) after(() => automation().wake().catch((e) => console.error("wake failed", e)));
  return problem(r);
}

export async function setMode(id: string, mode: Mode): Promise<Problem> {
  const r = await call("set_conversation_mode", { p_conversation: id, p_mode: mode });
  // Given back with a question still open: the assistant answers it now.
  if (r.ok && r.answer) {
    await answerAgain(r.answer, await siteUrl());
    revalidatePath("/desk/inbox");
  }
  return problem(r);
}

export async function markRead(id: string): Promise<void> {
  await call("read_conversation", { p_conversation: id });
}

export async function assign(id: string, to: string | null): Promise<Problem> {
  return problem(await call("assign_conversation", { p_conversation: id, p_to: to }));
}

export async function setTag(id: string, tag: Tag, on: boolean): Promise<Problem> {
  return problem(await call("tag_conversation", { p_conversation: id, p_tag: tag, p_on: on }));
}

/** WhatsApp only: the day to answer is over, so the patient is asked to tap first. */
export async function askPatientBack(id: string): Promise<Problem> {
  const staff = await requireStaff("owner", "secretary");
  const v = await find(id);
  if (!v || v.channel !== "whatsapp") return { problem: PROBLEMS.not_allowed! };
  await askToContinue({ ...v, clinic: staff.clinic, to: v.phone ?? v.external_thread_id });
  return problem(await call("set_conversation_mode", { p_conversation: id, p_mode: "human" }));
}

/** Writes as a patient would, to see what the assistant does. Nothing is sent to anyone. */
export async function writeAsPatient(trial: string, channel: Channel, text: string): Promise<{ id: string } | { problem: string }> {
  const staff = await requireStaff("owner", "secretary");
  if (!/^[0-9a-f-]{36}$/.test(trial) || !text.trim()) return { problem: PROBLEMS.invalid! };
  try {
    const id = await receiveTrial(staff.clinic.id, trial, channel, text.trim(), await siteUrl());
    revalidatePath("/desk/inbox");
    return { id };
  } catch (error) {
    console.error("trial", error);
    return { problem: AGAIN };
  }
}

/** The same, in a trial that is already open. */
export async function continueTrial(id: string, text: string): Promise<Problem> {
  const v = (await requireStaff("owner", "secretary")) && await find(id);
  if (!v?.external_thread_id.startsWith("trial:")) return { problem: PROBLEMS.not_allowed! };
  const r = await writeAsPatient(v.external_thread_id.slice("trial:".length), v.channel, text);
  return "problem" in r ? r : null;
}
