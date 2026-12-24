import { expect, it } from "vitest";
import { TEMPLATES } from "./whatsapp";

/** Who gets it and when, for the page the clinic reads before the texts go to Meta. */
const WHEN: Record<keyof typeof TEMPLATES, [title: string, when: string]> = {
  booking_received: ["Booking received", "Right after a patient books."],
  booking_confirmed: ["Booking confirmed", "When the front desk confirms it."],
  booking_moved: ["Time changed", "When the patient or the front desk moves the booking."],
  booking_cancelled: ["Booking cancelled", "When it is cancelled, by either side."],
  doctor_away: ["The doctor is away", "When the front desk closes a day the patient had booked. It never says why."],
  reminder_24h: ["Reminder, the day before", "24 hours before, or as set in Settings."],
  reminder_2h: ["Reminder, the same day", "2 hours before, or as set in Settings."],
  waitlist_slot_offer: ["A time opened up", "To the first three on the waiting list. The first to answer gets it."],
  waitlist_slot_taken: ["Somebody was faster", "To the others who were offered the same time."],
  queue_update: ["Your turn is getting closer", "On the day, as the line moves. Four at most."],
  your_turn_next: ["You are next", "When they are the next to go in."],
  lab_prep: ["Before the lab", "When the doctor orders tests. Tests collected at the lab only are never named."],
  lab_result_ready: ["Result ready", "When the lab doctor approves it."],
  lab_result_pickup: ["Result ready, at the lab only", "For tests that are never sent on WhatsApp."],
  result_link_code: ["Code to open the result", "When the patient asks for it on the result page."],
  follow_up_reminder: ["Follow-up", "Before the date the doctor set. One tap confirms it."],
  follow_up_open: ["Follow-up, day already full", "The same, when that day has no free time."],
  doctor_day_schedule: ["The doctor's day", "To the doctor, every morning."],
  reply_waiting: ["Continue the conversation", "When the clinic wants to answer after WhatsApp's 24 hours have passed."],
};

it("keeps docs/MESSAGES.md the same as what is sent (after a change: npx vitest run -u)", async () => {
  const page = Object.entries(TEMPLATES).map(([name, t]) => {
    const [title, when] = WHEN[name as keyof typeof TEMPLATES];
    const body = t.body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => t.example[Number(n) - 1]!);
    const buttons = t.buttons.map((b) => `[ ${b.text} ]`).join(" &nbsp; ");
    return `## ${title}\n\n${when} \`${name}\`\n\n<div dir="rtl">\n\n> ${body}${buttons ? `\n>\n> ${buttons}` : ""}\n\n</div>\n`;
  });
  await expect(`# Every WhatsApp message

The ${page.length} texts the clinic sends first, with example names and times filled in. Read them before they
go to Meta: changing a text after it is approved means sending it for approval again.

This page is written from \`src/lib/adapters/whatsapp.ts\`; change them there.

${page.join("\n")}`).toMatchFileSnapshot("../../../docs/MESSAGES.md");
});
