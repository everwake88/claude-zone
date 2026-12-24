import "server-only";
import type { Channel } from "./adapters/automation";
import { kindText } from "./assistant/brief";
import type { HandoverReason } from "./assistant/types";
import { count, toArabicDigits } from "./arabic";
import { bookingLinks, type Status } from "./desk";
import { formatPhone, TRIAL_PHONE } from "./phone";
import type { Staff } from "./session";
import { staffClient } from "./supabase/server";
import { addDays, dateOf, dayMonth, formatTime, longDate, relativeDay, type IsoDate } from "./time";

export type Mode = "bot" | "human" | "closed";
export type Tag = "new_booking" | "from_assistant" | "question" | "booking" | "lab" | "complaint";
export type View = "waiting" | "assistant" | "all";

type Row = {
  id: string; channel: Channel; external_thread_id: string; name: string | null; phone: string | null; mode: Mode; tags: Tag[];
  assigned_to: string | null; unread_count: number; waiting_since: string | null; last_message_at: string; last_patient_at: string | null;
  preview: string | null; preview_author: string | null; handover_reason: HandoverReason | null; handover_note: string | null; is_demo: boolean;
};
const COLUMNS = `id, channel, external_thread_id, name, phone, mode, tags, assigned_to, unread_count, waiting_since, last_message_at,
  last_patient_at, preview, preview_author, handover_reason, handover_note, is_demo`;

/** One line of the list. */
export type ChatLine = {
  id: string; channel: Channel; who: string; preview: string; when: string; mode: Mode; tags: Tag[]; unread: number;
  /** "من ١٢ دقيقة", while a person has to answer. */
  waiting: string | null;
  urgent: boolean; handler: string | null; trial: boolean;
};

const CHANNEL_FROM: Record<Channel, string> = { whatsapp: "رقم واتساب", instagram: "حساب إنستجرام", messenger: "حساب ماسنجر" };
const isTrial = (v: Row) => v.external_thread_id.startsWith("trial:");
const whoIs = (v: Row) => v.name ?? (isTrial(v) && (v.phone ?? TRIAL_PHONE) === TRIAL_PHONE ? "تجربة من الديسك"
  : v.phone ? formatPhone(v.phone) : CHANNEL_FROM[v.channel]);

/** "من ساعتين": how long somebody has been waiting. */
export function since(at: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  if (minutes < 1) return "من لحظات";
  if (minutes < 60) return `من ${count(minutes, ["دقيقة", "دقيقتين", "دقايق"])}`;
  if (minutes < 24 * 60) return `من ${count(Math.floor(minutes / 60), ["ساعة", "ساعتين", "ساعات"])}`;
  return `من ${count(Math.floor(minutes / 1440), ["يوم", "يومين", "أيام"])}`;
}

function whenLabel(at: string, tz: string): string {
  const [day, today] = [dateOf(at, tz), dateOf(new Date(), tz)];
  return day === today ? formatTime(at, tz) : day === addDays(today, -1) ? "امبارح" : dayMonth(day);
}

/** A complaint is named first: the end of a long line is cut. */
const sorted = (tags: Tag[]) => tags.toSorted((a, b) => Number(b === "complaint") - Number(a === "complaint"));

const PAGE = 60;
export const isView = (v: unknown): v is View => v === "waiting" || v === "assistant" || v === "all";

export async function loadInbox(staff: Staff, view: View, search: string): Promise<{ list: ChatLine[]; more: boolean; assistant: number }> {
  const db = await staffClient();
  let query = db.from("conversations").select(COLUMNS).limit(PAGE + 1);
  if (search) {
    // Commas, brackets and quotes would end the filter; a name or a number has none.
    const word = search.replace(/[^\p{L}\p{N}@._ ]/gu, " ").trim();
    const digits = word.replace(/\D/g, "").replace(/^0/, "");
    query = query.or([`name.ilike.%${word}%`, ...(digits.length >= 3 ? [`phone.like.%${digits}%`] : [])].join(","));
  } else if (view === "waiting") query = query.eq("mode", "human").not("waiting_since", "is", null);
  else if (view === "assistant") query = query.eq("mode", "bot");
  // Whoever has waited longest comes first, but only where waiting is what the list is about.
  query = view === "waiting" && !search ? query.order("waiting_since") : query.order("last_message_at", { ascending: false });

  const [{ data, error }, names, assistant] = await Promise.all([
    query.returns<Row[]>(), staffNames(),
    db.from("conversations").select("id", { count: "exact", head: true }).eq("mode", "bot"),
  ]);
  if (error) throw new Error(`conversations: ${error.message}`);
  const tz = staff.clinic.timezone;
  return {
    more: data.length > PAGE,
    assistant: assistant.count ?? 0,
    list: data.slice(0, PAGE).map((v) => ({
      id: v.id, channel: v.channel, who: whoIs(v), when: whenLabel(v.last_message_at, tz), mode: v.mode, tags: sorted(v.tags), unread: v.unread_count,
      // The assistant's last words are "I passed it on"; what it passed on says more.
      preview: v.mode === "human" && v.waiting_since && v.preview_author === "bot" && v.handover_note ? v.handover_note : `${v.preview_author === "bot" ? "المساعد: " : v.preview_author === "staff" ? "العيادة: " : ""}${v.preview || "بعت حاجة مش نص"}`,
      waiting: v.mode === "human" && v.waiting_since ? since(v.waiting_since) : null,
      urgent: v.mode === "human" && (v.handover_reason === "emergency" || v.handover_reason === "complaint"),
      handler: v.assigned_to ? (v.assigned_to === staff.id ? "معاك" : `مع ${names.get(v.assigned_to) ?? "حد تاني"}`) : null,
      trial: v.is_demo,
    })),
  };
}

/** How many people are waiting for someone at the clinic. */
export async function countWaiting(): Promise<number> {
  const { count: n } = await (await staffClient()).from("conversations").select("id", { count: "exact", head: true })
    .eq("mode", "human").not("waiting_since", "is", null);
  return n ?? 0;
}

async function staffNames(): Promise<Map<string, string>> {
  const { data } = await (await staffClient()).from("profiles").select("id, name").returns<{ id: string; name: string }[]>();
  return new Map((data ?? []).map((p) => [p.id, p.name]));
}

export type ChatItem = {
  id: string; at: string; day: IsoDate; dayLabel: string; time: string;
  from: "patient" | "assistant" | "staff" | "clinic";
  /** Which staff member, or which automatic message. */
  by: string | null;
  text: string | null;
  file: { label: string; href: string | null } | null;
  status: string; error: string | null;
};

export type ChatBooking = {
  id: string; patient: string; doctor: string; when: string; status: Status; past: boolean;
  confirmLink: string | null; changeLink: string | null;
};

export type Chat = {
  id: string; channel: Channel; who: string; phone: string | null; mode: Mode; tags: Tag[]; assignee: string | null; handler: string | null;
  waiting: string | null; unread: number; reason: HandoverReason | null; note: string | null;
  /** Until when Meta lets the clinic write: freely, as a person only, or not at all. */
  window: "open" | "person" | "closed";
  demo: boolean; trial: boolean; items: ChatItem[]; earlier: boolean; bookings: ChatBooking[];
};

const MESSAGES_SHOWN = 80;

export async function loadChat(staff: Staff, id: string): Promise<Chat | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const db = await staffClient();
  const { data: v, error } = await db.from("conversations").select(COLUMNS).eq("id", id).maybeSingle<Row>();
  if (error) throw new Error(`conversations: ${error.message}`);
  if (!v) return null;

  const recipient = v.phone ?? v.external_thread_id;
  const [said, sent, names, bookings] = await Promise.all([
    db.from("messages").select("id, created_at, author, staff_id, body, media, status").eq("conversation_id", id)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(MESSAGES_SHOWN + 1)
      .returns<{ id: string; created_at: string; author: string; staff_id: string | null; body: string | null; media: { type: string; id?: string; url?: string } | null; status: string }[]>(),
    // Reminders and confirmations reach the same phone, so the patient reads them in this same chat.
    v.channel === "whatsapp"
      ? db.from("notifications").select("id, created_at, type, body, status, error").eq("channel", "whatsapp").eq("recipient", recipient)
          .neq("type", "chat").neq("status", "skipped").order("created_at", { ascending: false }).limit(40)
          .returns<{ id: string; created_at: string; type: string; body: string; status: string; error: string | null }[]>()
      : null,
    staffNames(),
    loadChatBookings(staff, v),
  ]);
  if (said.error) throw new Error(`messages: ${said.error.message}`);
  // Why a reply failed is kept with what was sent, not with what was said.
  const failed = said.data.filter((m) => m.status === "failed").map((m) => m.id);
  const reasons = new Map(failed.length
    ? ((await db.from("notifications").select("message_id, error").in("message_id", failed)).data ?? []).map((n) => [n.message_id as string, n.error as string | null])
    : []);

  const tz = staff.clinic.timezone;
  const today = dateOf(new Date(), tz);
  const at = (created: string) => {
    const day = dateOf(created, tz);
    return { at: created, day, dayLabel: day === today ? "النهارده" : day === addDays(today, -1) ? "امبارح" : longDate(day), time: formatTime(created, tz) };
  };
  const earlier = said.data.length > MESSAGES_SHOWN;
  const shown = said.data.slice(0, MESSAGES_SHOWN);
  const from = earlier ? shown.at(-1)!.created_at : "";
  const items: ChatItem[] = [
    ...shown.map((m): ChatItem => ({
      id: m.id, ...at(m.created_at), status: m.status, error: reasons.get(m.id) ?? null, text: m.body,
      from: m.author === "patient" ? "patient" : m.author === "bot" ? "assistant" : "staff",
      by: m.author === "staff" ? (m.staff_id === staff.id ? "إنت" : m.staff_id ? (names.get(m.staff_id) ?? "العيادة") : "من تطبيق إنستجرام أو ماسنجر") : null,
      file: m.media && !["button", "interactive"].includes(m.media.type)
        ? { label: kindText(m.media.type), href: m.media.id || m.media.url ? `/desk/media/${m.id}` : null } : null,
    })),
    ...(sent?.data ?? []).filter((n) => n.created_at >= from).map((n): ChatItem => ({
      id: n.id, ...at(n.created_at), status: n.status, error: n.error, text: n.body, from: "clinic", by: n.type, file: null,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const age = v.last_patient_at ? Date.now() - Date.parse(v.last_patient_at) : Infinity;
  const DAY = 86_400_000;
  return {
    id, channel: v.channel, who: whoIs(v), phone: v.phone ? formatPhone(v.phone) : null, mode: v.mode, tags: v.tags,
    assignee: v.assigned_to, handler: v.assigned_to ? (v.assigned_to === staff.id ? "معاك" : `مع ${names.get(v.assigned_to) ?? "حد تاني"}`) : null,
    waiting: v.waiting_since ? since(v.waiting_since) : null, unread: v.unread_count, reason: v.handover_reason, note: v.handover_note,
    window: age < DAY ? "open" : v.channel !== "whatsapp" && age < 7 * DAY ? "person" : "closed",
    demo: v.is_demo, trial: isTrial(v), items, earlier, bookings,
  };
}

/** Theirs by the number they write from, and whatever was booked in this chat for someone else. */
async function loadChatBookings(staff: Staff, v: Row): Promise<ChatBooking[]> {
  const db = await staffClient();
  const columns = "id, starts_at, status, doctors(name), patients!inner(name, phone, is_demo)";
  type Booking = { id: string; starts_at: string; status: Status; doctors: { name: string }; patients: { name: string; phone: string; is_demo: boolean } };
  const [here, theirs] = await Promise.all([
    db.from("appointments").select(columns).eq("conversation_id", v.id).order("starts_at", { ascending: false }).limit(6).returns<Booking[]>(),
    v.phone ? db.from("appointments").select(columns).eq("patients.phone", v.phone).order("starts_at", { ascending: false }).limit(6).returns<Booking[]>() : null,
  ]);
  const all = [...new Map([...(here.data ?? []), ...(theirs?.data ?? [])].map((a) => [a.id, a])).values()];
  const links = await bookingLinks(staff, all);
  const tz = staff.clinic.timezone;
  const now = Date.now();
  const today = dateOf(new Date(), tz);
  return all
    .sort((a, b) => {
      const [pa, pb] = [Date.parse(a.starts_at) < now, Date.parse(b.starts_at) < now];
      return pa !== pb ? Number(pa) - Number(pb) : pa ? b.starts_at.localeCompare(a.starts_at) : a.starts_at.localeCompare(b.starts_at);
    })
    .slice(0, 5)
    .map((a) => ({
      id: a.id, patient: a.patients.name, doctor: a.doctors.name, status: a.status, past: Date.parse(a.starts_at) < now,
      when: `${relativeDay(dateOf(a.starts_at, tz), today)} ${formatTime(a.starts_at, tz)}`,
      confirmLink: links.get(a.id)?.confirm ?? null, changeLink: links.get(a.id)?.change ?? null,
    }));
}

/** Everyone who can take a conversation. */
export async function loadFrontDesk(): Promise<{ id: string; name: string }[]> {
  const { data } = await (await staffClient()).from("profiles").select("id, name").eq("active", true).in("role", ["owner", "secretary"])
    .order("name").returns<{ id: string; name: string }[]>();
  return data ?? [];
}

export const waitingText = (n: number) => (n === 0 ? "محدش مستني رد." : n === 1 ? "واحد مستني رد من العيادة." : `${toArabicDigits(n)} مستنيين رد من العيادة.`);
