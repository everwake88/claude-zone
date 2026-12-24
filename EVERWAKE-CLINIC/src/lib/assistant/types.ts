import type { Channel } from "../adapters/automation";
import type { MessageClinic } from "../messages";
import type { IsoDate } from "../time";
import type { Place } from "../turn";

export type HandoverReason = "complaint" | "medical" | "emergency" | "asked_for_person" | "unknown" | "confused" | "no_answer" | "other";

export type Conversation = {
  id: string; channel: Channel; thread: string; mode: "bot" | "human" | "closed";
  name: string | null; phone: string | null; is_demo: boolean;
  window: "open" | "person" | "closed"; last_patient_at: string;
  clinic: MessageClinic;
};

export type Said = { at: string; from: "patient" | "assistant" | "secretary" | "clinic"; text: string | null; kind: string | null };

/** One turn, as the database hands it out (agent_turn). */
export type Turn = {
  conversation: Conversation;
  history: Said[];
  bookings: {
    starts_at: string; doctor: string; patient: string; status: string; token: string;
    /** Can still be changed or cancelled. */
    open: boolean;
    /** The clinic closed that day since. */
    away: boolean;
    /** On the day itself, until they have been in. */
    turn: Place | null;
  }[];
  /** Days their doctors asked them back on, with nothing booked yet. */
  follow_ups: { patient: string; doctor: string; date: IsoDate; token: string; slot_at: string | null }[];
};
