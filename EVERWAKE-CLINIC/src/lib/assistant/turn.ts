import "server-only";
import { automation, sendsForReal } from "../adapters/automation";
import { split } from "../adapters/page";
import { announce, passItOn, rpc } from "../outbox";
import { brief, handoverText, intro, turnText } from "./brief";
import { plain, problemIn } from "./guard";
import { loadKnowledge } from "./knowledge";
import { standIn } from "./stand-in";
import { runTool, type Context, type ToolName } from "./tools";
import type { Conversation, HandoverReason, Turn } from "./types";

/**
 * One turn of the assistant: a patient wrote, and somebody has to answer. n8n runs the model;
 * what it is told, what it may do and what goes out in the end are all decided here.
 */

/** Null once it is no longer this message's turn: they wrote again, or a person took over. */
const getTurn = (message: string) => rpc<Turn | null>("agent_turn", { p_message: message });

/** Everything n8n needs to run the model on one message. */
export async function openTurn(message: string, site: string) {
  const turn = await getTurn(message);
  if (!turn) return null;
  const knowledge = await loadKnowledge(turn.conversation.clinic.id);
  return { system: brief(knowledge, site), text: turnText(turn, site) };
}

export async function handOver(v: Conversation, reason: HandoverReason, note: string | null): Promise<void> {
  await rpc("hand_over", {
    p_conversation: v.id, p_reason: reason, p_note: note, p_say: handoverText(reason, v.clinic), p_live: sendsForReal(v.clinic, v.channel),
  });
}

async function context(turn: Turn, site: string): Promise<Context> {
  const v = turn.conversation;
  return {
    turn, site, knowledge: await loadKnowledge(v.clinic.id),
    handOver: (reason, note) => handOver(v, reason, note),
    // The chat tells them. A number other than the one they are writing from hasn't heard yet.
    booked: (id, phone) => void (v.phone === phone ? passItOn() : announce("booking_received", id)),
  };
}

export async function callTool(message: string, name: ToolName, input: unknown, site: string): Promise<unknown> {
  const turn = await getTurn(message);
  if (!turn) return { error: "The patient wrote again or a person took over. Stop here and write nothing." };
  return runTool(name, input, await context(turn, site));
}

export type Outcome = "sent" | "dropped" | "handed_over";

/** What the model wrote, checked and sent. Empty means it failed: a person answers instead. */
export async function closeTurn(message: string, reply: string, site: string): Promise<Outcome> {
  const turn = await getTurn(message);
  if (!turn) return "dropped";
  const { conversation: v, history, bookings } = turn;
  const text = plain(reply);
  if (!text) return handOver(v, "no_answer", null).then(() => "handed_over");

  const problem = problemIn(text, await loadKnowledge(v.clinic.id), {
    site, hasBooking: bookings.length > 0, patientText: history.filter((s) => s.from === "patient").map((s) => s.text ?? "").join("\n"),
  });
  if (problem) {
    await handOver(v, "unknown", `المساعد كان هيرد رد مش مظبوط، فمتبعتش (${problem}).`);
    return "handed_over";
  }
  const first = !history.some((s) => s.from === "assistant");
  const sent = await rpc<{ ok: boolean }>("agent_reply", {
    p_message: message, p_parts: split(first ? `${intro(v.clinic)}\n${text}` : text, v.channel), p_live: sendsForReal(v.clinic, v.channel),
  });
  return sent.ok ? "sent" : "dropped";
}

/**
 * A new message for the assistant. With n8n connected it runs there and answers through the
 * endpoints above. Without, or when a trial can't reach it, the scripted stand-in answers.
 */
export async function answerMessage(message: string, v: Conversation, site: string): Promise<void> {
  try {
    if (automation().live) {
      try {
        return await automation().ask(message);
      } catch (error) {
        console.error("the assistant could not be reached", error);
        if (!v.is_demo) return await handOver(v, "no_answer", null);
      }
    }
    const turn = await getTurn(message);
    if (!turn) return;
    const reply = await standIn(await context(turn, site));
    if (reply !== null) await closeTurn(message, reply, site);
  } catch (error) {
    // Still marked as waiting, so tend() brings it to a person.
    console.error("no answer", message, error);
  }
}

/** A conversation given back to the assistant with a question still open. */
export async function answerAgain(message: string, site: string): Promise<void> {
  const turn = await getTurn(message);
  if (turn) await answerMessage(message, turn.conversation, site);
}

/** Nobody is left waiting for an assistant that didn't answer. Run with every collection, and when the inbox opens. */
export async function tend(clinic?: string): Promise<void> {
  const forgotten = await rpc<Conversation[]>("tend_conversations", { p_clinic: clinic ?? null });
  for (const v of forgotten) await handOver(v, "no_answer", null);
}
