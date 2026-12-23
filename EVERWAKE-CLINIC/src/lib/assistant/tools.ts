import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { foldArabic, matchesQuery, toArabicDigits } from "../arabic";
import { whenText } from "../messages";
import { formatPhone, parseEgyptianMobile } from "../phone";
import { rpc } from "../outbox";
import { formatTime, hourOf, isIsoDate, longDate, type IsoDate } from "../time";
import { CONSENT, hoursText, siteLinks } from "./brief";
import type { Knowledge } from "./knowledge";
import type { HandoverReason, Turn } from "./types";

export const TOOLS = ["list_services", "list_lab_tests", "list_doctors", "find_free_slots", "create_booking", "handover_to_secretary"] as const;
export type ToolName = (typeof TOOLS)[number];

export type Context = {
  turn: Turn;
  knowledge: Knowledge;
  site: string;
  /** Hands the conversation to a person and tells the patient. */
  handOver: (reason: HandoverReason, note: string) => Promise<void>;
  /** After a booking: messages to other numbers, and whatever else became due. */
  booked: (appointmentId: string, phone: string) => void;
};

const price = (n: number | null) => (n === null ? "السعر مش متسجل" : n === 0 ? "من غير رسوم" : `${toArabicDigits(n)} جنيه`);
/** Models leave a field out, send null, or a number for a phone. */
const text = (max: number) => z.preprocess((v) => String(v ?? "").trim().slice(0, max), z.string());

/** A time on offer: whose, and when. Only an id this app made for a time that is still free is accepted. */
const slotId = (doctor: string, at: string) => `${doctor}@${new Date(at).toISOString().slice(0, 16)}Z`;
function readSlot(id: string): { doctor: string; at: string } | null {
  const m = /^([0-9a-f-]{36})@(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/.exec(id.trim());
  return m ? { doctor: m[1]!, at: `${m[2]}:00.000Z` } : null;
}

export type Openings = { day: IsoDate; times: string[] }[];
export const openings = (clinicId: string, doctorId: string) => rpc<Openings>("doctor_openings", { p_clinic: clinicId, p_doctor: doctorId });

const inPart = (at: string, part: string, tz: string) => {
  const h = hourOf(at, tz);
  return part === "morning" ? h < 12 : part === "afternoon" ? h >= 12 && h < 17 : part === "evening" ? h >= 17 : true;
};
/** A few, from the whole of the day rather than its first hour. */
const spread = <T,>(all: T[], n: number) => (all.length <= n ? all : Array.from({ length: n }, (_, i) => all[Math.floor((i * all.length) / n)]!));

const tag = (c: Context, name: "question" | "lab") => rpc("tag_conversation_for", { p_conversation: c.turn.conversation.id, p_tag: name });

/** Runs one tool the assistant asked for. The answer is what the model reads next. */
export async function runTool(name: ToolName, raw: unknown, c: Context): Promise<unknown> {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const { knowledge: k, turn } = c;
  const { conversation: v } = turn;
  const tz = k.clinic.timezone;

  switch (name) {
    case "list_services": {
      await tag(c, "question");
      return { services: k.services.map((s) => ({ name: s.name, price: price(s.price), about: s.description })) };
    }

    case "list_lab_tests": {
      await tag(c, "lab");
      const search = text(100).parse(input.search);
      const found = search ? k.tests.filter((t) => matchesQuery(`${t.name} ${t.code}`, search)) : k.tests;
      // Nothing by that name: the names there are, so it can recognise "سكر تلات شهور".
      if (!found.length) return { found: [], all_tests: k.tests.slice(0, 200).map((t) => t.name) };
      return {
        found: found.slice(0, 25).map((t) => ({
          name: t.name, price: price(t.price), preparation: t.prep_instructions, result_ready_after: `${toArabicDigits(t.turnaround_hours)} ساعة`,
        })),
        ...(found.length > 25 && { more: "There are more. Search by name." }),
      };
    }

    case "list_doctors": {
      const search = text(100).parse(input.specialty);
      const found = search
        ? k.doctors.filter((d) => matchesQuery(`${d.specialty} ${d.name} ${d.title} ${k.specialties.find((s) => s.name === d.specialty)?.keywords.join(" ") ?? ""}`, search))
        : k.doctors;
      return {
        doctors: (found.length ? found : k.doctors).map((d) => ({
          doctor_id: d.id, name: d.name, specialty: d.specialty, title: d.title, about: d.bio || undefined, consultation_price: price(d.fee),
          usual_hours: hoursText(d.hours) || "مفيش مواعيد ثابتة",
          nearest_free_time: d.next_free ? { slot_id: slotId(d.id, d.next_free), time: whenText(d.next_free, tz) } : null,
        })),
        ...(!found.length && { note: `No match for "${search}". These are all the doctors here.` }),
      };
    }

    case "find_free_slots": {
      const id = text(60).parse(input.doctor_id);
      const doctor = k.doctors.find((d) => d.id === id) ?? k.doctors.find((d) => matchesQuery(d.name, id));
      if (!doctor) return { error: "No doctor with this id. Get the ids from list_doctors." };
      const date = isIsoDate(input.date) ? input.date : null;
      const part = text(20).parse(input.part_of_day);
      const all = (await openings(k.clinic.id, doctor.id))
        .map((o) => ({ ...o, times: o.times.filter((t) => inPart(t, part, tz)) })).filter((o) => o.times.length);
      const day = (o: Openings[number], n: number) => ({
        day: longDate(o.day), date: o.day, free: spread(o.times, n).map((t) => ({ slot_id: slotId(doctor.id, t), time: formatTime(t, tz) })),
        ...(o.times.length > n && { also_free: `${o.times.length - n} more times that day` }),
      });
      const wanted = date ? all.filter((o) => o.day === date) : all.slice(0, 3);
      return {
        doctor: doctor.name, consultation_price: price(doctor.fee),
        days: wanted.map((o) => day(o, date ? 12 : 6)),
        ...(date && !wanted.length && { note: "Nothing free then. The nearest days that have room:", nearest: all.slice(0, 3).map((o) => day(o, 4)) }),
        ...(!all.length && { note: `Nothing free in the coming weeks. They can join the waiting list from ${siteLinks(k.clinic, c.site).book}` }),
      };
    }

    case "create_booking": {
      const slot = readSlot(text(80).parse(input.slot_id));
      const doctor = slot && k.doctors.find((d) => d.id === slot.doctor);
      if (!slot || !doctor) return { booked: false, error: "Unknown slot_id. Call find_free_slots and use one it returns." };
      const patient = text(80).parse(input.patient_name);
      const age = Number(toDigits(input.age));
      const typed = text(40).parse(input.phone);
      const phone = typed ? parseEgyptianMobile(typed) : v.phone && parseEgyptianMobile(v.phone);
      if (patient.length < 3) return { booked: false, error: "Ask for the patient's full name." };
      if (!Number.isInteger(age) || age < 0 || age > 120 || toDigits(input.age) === "") return { booked: false, error: "Ask for the patient's age in years." };
      if (!phone) return { booked: false, error: "Ask for an Egyptian mobile number, eleven digits starting with 01." };
      if (input.patient_agreed !== true || !agreed(turn)) {
        return {
          booked: false,
          error: `Not yet. First send the summary with this sentence word for word: "${CONSENT}". Then wait for the patient to agree in their next message.`,
        };
      }
      const r = await rpc<{ ok: boolean; code?: string; id?: string; token?: string; repeat?: boolean }>("agent_book", {
        p_conversation: v.id, p_doctor: doctor.id, p_at: slot.at, p_name: patient, p_phone: phone, p_age: age,
        p_complaint: text(1000).parse(input.complaint) || null, p_consent: true,
        p_request: sameRequest(v.id, doctor.id, slot.at, foldArabic(patient), phone),
      });
      if (!r.ok) return { booked: false, error: REFUSED[r.code ?? ""] ?? "It could not be booked. Hand over to the secretary." };
      if (!r.repeat) c.booked(r.id!, phone);
      return {
        booked: true, doctor: doctor.name, time: whenText(slot.at, tz), patient, price: price(doctor.fee), mobile: formatPhone(phone),
        booking_page: siteLinks(k.clinic, c.site).manage(r.token!),
        status: "Booked. The clinic will confirm it. Give the patient the booking_page link: they can change or cancel there.",
      };
    }

    case "handover_to_secretary": {
      const reason = z.enum(["complaint", "medical", "emergency", "asked_for_person", "unknown", "confused", "other"]).catch("other").parse(input.reason);
      await c.handOver(reason, text(600).parse(input.summary));
      return { handed_over: true, note: "The patient has been told. Write nothing more." };
    }
  }
}

const REFUSED: Record<string, string> = {
  slot_taken: "Someone just took this time. Call find_free_slots and offer the nearest ones.",
  slot_unavailable: "This time can't be booked. Call find_free_slots and offer one it returns.",
  too_many_bookings: "This number already has five coming bookings. Hand over to the secretary.",
  invalid: "A detail is missing or wrong. Check the name, the age and the mobile number.",
  taken_over: "A person has taken over this conversation. Stop here.",
};

const toDigits = (v: unknown) => String(v ?? "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, "");

/** The sentence was sent, and the patient has written since. What they wrote is the assistant's to read. */
export function agreed({ history }: Turn): boolean {
  const asked = history.findLastIndex((s) => s.from === "assistant" && foldArabic(s.text ?? "").includes(foldArabic(CONSENT)));
  return asked >= 0 && history.slice(asked + 1).some((s) => s.from === "patient" && s.text);
}

/** The same booking asked for twice gets the same id, so it is made once. */
function sameRequest(...parts: string[]): string {
  const h = createHash("sha256").update(parts.join("|")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
