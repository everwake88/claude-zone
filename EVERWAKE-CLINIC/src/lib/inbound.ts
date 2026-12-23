import "server-only";
import { z } from "zod";
import type { Channel } from "./adapters/automation";
import { answerMessage } from "./assistant/turn";
import type { Conversation } from "./assistant/types";
import { answer, answered, rpc } from "./outbox";
import { TRIAL_PHONE } from "./phone";
import { serviceClient } from "./supabase/server";

/** Everything Meta tells the clinic, as n8n passes it on: messages, taps, receipts. */

type Received = { new: boolean; message_id: string | null; conversation: Conversation };
/** A message the assistant should answer once this delivery is dealt with. */
type Waiting = { message: string; conversation: Conversation };

const media = z.object({ id: z.string().optional(), mime_type: z.string().optional(), caption: z.string().optional(), filename: z.string().optional() });
const whatsapp = z.object({
  metadata: z.object({ phone_number_id: z.string() }).partial().optional(),
  contacts: z.array(z.object({ profile: z.object({ name: z.string() }).partial().optional() })).optional(),
  messages: z.array(z.object({
    id: z.string(), type: z.string(), from: z.string().optional(), from_user_id: z.string().optional(),
    text: z.object({ body: z.string() }).partial().optional(),
    button: z.object({ payload: z.string(), text: z.string() }).partial().optional(),
    interactive: z.object({ button_reply: z.object({ id: z.string(), title: z.string() }).partial().optional() }).optional(),
    image: media.optional(), video: media.optional(), document: media.optional(), audio: media.optional(), sticker: media.optional(),
  })).optional(),
  statuses: z.array(z.object({
    status: z.string(), biz_opaque_callback_data: z.string().optional(),
    errors: z.array(z.object({ code: z.number(), title: z.string(), message: z.string() }).partial()).optional(),
  })).optional(),
});

/** One `entry` of an Instagram or Messenger webhook. `profile` is n8n's lookup of who wrote. */
const page = z.object({
  channel: z.enum(["instagram", "messenger"]),
  profile: z.object({ name: z.string().nullish(), username: z.string().nullish(), first_name: z.string().nullish(), last_name: z.string().nullish() }).nullish().catch(null),
  entry: z.object({
    id: z.coerce.string(),
    messaging: z.array(z.object({
      sender: z.object({ id: z.coerce.string() }), recipient: z.object({ id: z.coerce.string() }),
      message: z.object({
        mid: z.string(), text: z.string().optional(), is_echo: z.boolean().optional(), is_deleted: z.boolean().optional(), is_unsupported: z.boolean().optional(),
        attachments: z.array(z.object({ type: z.string(), payload: z.object({ url: z.string() }).partial().nullish() })).optional(),
      }).optional(),
      postback: z.object({ mid: z.string().catch(() => crypto.randomUUID()), title: z.string().optional() }).optional(),
    })).optional(),
  }),
});

const NOT_WRITTEN_BY_ANYONE = ["reaction", "system", "unsupported", "ephemeral"];

/** Keeps the message, does what a tapped button says, and returns what the assistant must answer. */
export async function receive(delivery: unknown, site: string): Promise<Waiting[]> {
  if (delivery && typeof delivery === "object" && "channel" in delivery) return receivePage(page.parse(delivery));
  return receiveWhatsApp(whatsapp.parse(delivery), site);
}

export async function answerAll(waiting: Waiting[], site: string): Promise<void> {
  await Promise.all(waiting.map((w) => answerMessage(w.message, w.conversation, site)));
}

async function receiveWhatsApp(value: z.infer<typeof whatsapp>, site: string): Promise<Waiting[]> {
  for (const s of value.statuses ?? []) {
    if (!s.biz_opaque_callback_data || !/^[0-9a-f-]{36}$/.test(s.biz_opaque_callback_data)) continue;
    const e = s.errors?.[0];
    await rpc("message_receipt", {
      p_id: s.biz_opaque_callback_data, p_status: s.status, p_error: e ? `${e.code ?? "-"}: ${e.message ?? e.title ?? ""}` : null,
    });
  }

  const waiting: Waiting[] = [];
  for (const m of value.messages ?? []) {
    const thread = m.from_user_id ?? m.from;
    if (!thread || NOT_WRITTEN_BY_ANYONE.includes(m.type)) continue;
    const phone = m.from ? `+${m.from.replace(/^\+/, "")}` : null;
    const code = m.button?.payload ?? m.interactive?.button_reply?.id;
    const ours = Boolean(code && /^(confirm|cancel|move|take|skip):/.test(code));
    const file = m.image ?? m.video ?? m.document ?? m.audio ?? m.sticker;
    const kept = await rpc<Received | null>("receive_message", {
      p_channel: "whatsapp", p_account: value.metadata?.phone_number_id ?? "", p_thread: thread, p_external_id: m.id, p_kind: m.type,
      p_body: m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? file?.caption ?? null,
      p_phone: phone, p_name: value.contacts?.[0]?.profile?.name ?? null,
      p_media: file ? { id: file.id, mime: file.mime_type, name: file.filename } : null, p_handled: ours,
    });
    if (!kept) continue; // a number that isn't one of our clinics
    if (ours) {
      const key = `reply:${m.id}`;
      // Meta and n8n repeat a delivery they think was lost. Answered means it was acted on.
      if (!kept.new && (await answered(kept.conversation.clinic.id, key))) continue;
      await answer(code!, site, key, phone ?? thread);
    } else if (kept.new) waiting.push(...forAssistant(kept));
  }
  return waiting;
}

async function receivePage({ channel, entry, profile }: z.infer<typeof page>): Promise<Waiting[]> {
  const waiting: Waiting[] = [];
  const name = profile?.name ?? ([profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || (profile?.username ? `@${profile.username}` : null));
  for (const e of entry.messaging ?? []) {
    const m = e.message;
    if (m?.is_echo) {
      if (m.text) await rpc("note_outside_reply", { p_channel: channel, p_account: entry.id, p_thread: e.recipient.id, p_external_id: m.mid, p_body: m.text });
      continue;
    }
    if (!m && !e.postback) continue;
    if (m?.is_deleted || m?.is_unsupported) continue;
    const file = m?.attachments?.[0];
    if (file?.type === "story_mention") continue; // they mentioned the clinic in a story, not to it
    const kept = await rpc<Received | null>("receive_message", {
      p_channel: channel, p_account: entry.id, p_thread: e.sender.id, p_external_id: m?.mid ?? e.postback!.mid,
      p_kind: file?.type ?? "text", p_body: m?.text ?? e.postback?.title ?? null, p_name: name, p_media: file?.payload?.url ? { url: file.payload.url } : null,
    });
    if (kept?.new) waiting.push(...forAssistant(kept));
  }
  return waiting;
}

const forAssistant = (kept: Received): Waiting[] =>
  kept.conversation.mode === "bot" && kept.message_id ? [{ message: kept.message_id, conversation: kept.conversation }] : [];

/** Written from the desk, as a patient would: the same path, to a conversation that is never sent. */
export async function receiveTrial(clinic: string, trial: string, channel: Channel, body: string, site: string): Promise<string> {
  const kept = await rpc<Received>("receive_message", {
    p_channel: channel, p_account: null, p_thread: `trial:${trial}`, p_external_id: `trial:${crypto.randomUUID()}`, p_kind: "text", p_body: body,
    p_phone: channel === "whatsapp" ? TRIAL_PHONE : null, p_name: null, p_clinic: clinic,
  });
  await answerAll(forAssistant(kept), site);
  return kept.conversation.id;
}

/** Test mode: the patient taps «كمّل المحادثة», which opens the day to answer again. */
export async function tapToTalk(conversation: string): Promise<boolean> {
  const { data: v } = await serviceClient().from("conversations").select("clinic_id, channel, external_thread_id, phone").eq("id", conversation)
    .maybeSingle<{ clinic_id: string; channel: Channel; external_thread_id: string; phone: string | null }>();
  if (!v) return false;
  await rpc("receive_message", {
    p_channel: v.channel, p_account: null, p_thread: v.external_thread_id, p_external_id: `tap:${crypto.randomUUID()}`, p_kind: "button",
    p_body: "كمّل المحادثة", p_phone: v.phone, p_name: null, p_clinic: v.clinic_id,
  });
  return true;
}
