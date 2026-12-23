import { describe, expect, it } from "vitest";
import { TEMPLATES, type TemplateName } from "./adapters/whatsapp";
import { bookingText, replies, soonText, write, writeDoctorDay, writeReplyWaiting, type BookingTemplate, type Facts } from "./messages";

const clinic = { id: "c", slug: "alnoor", name: "مركز النور الطبي", timezone: "Africa/Cairo", phone: "+20221234567", wa_phone_id: null };
const facts: Facts = {
  clinic, starts_at: "2026-12-26T16:30:00Z", doctor: "د. أحمد سامي", patient: "محمد عبد الرحمن", phone: "+201012345678",
  is_demo: false, token: "AbCdEfGhIjKlMnOpQrStUvWx", opening_id: "0b7d1c1e-0000-4000-8000-000000000001",
  ahead: 2, turn_at: "2026-12-26T16:48:00Z",
};
const now = new Date("2026-12-25T16:00:00Z");

describe("the words", () => {
  it.each((Object.keys(TEMPLATES) as TemplateName[]).filter((t): t is BookingTemplate => t !== "doctor_day_schedule" && t !== "reply_waiting"))("%s has no gap in it", (type) => {
    const { body, message } = write(type, facts, now);
    expect(body).not.toMatch(/undefined|null|\{\{/);
    expect(body).toContain("محمد");
    expect(body).not.toContain("عبد الرحمن");
    expect(JSON.stringify(message.buttons)).not.toMatch(/undefined|null/);
  });
  it("says tomorrow and today the way people do", () => {
    expect(soonText(facts.starts_at, clinic.timezone, now)).toBe("بكرة السبت الساعة ٦:٣٠ م");
    expect(soonText(facts.starts_at, clinic.timezone, new Date("2026-12-26T10:00:00Z"))).toBe("النهارده الساعة ٦:٣٠ م");
    expect(soonText(facts.starts_at, clinic.timezone, new Date("2026-12-20T10:00:00Z"))).toBe("السبت ٢٦ ديسمبر الساعة ٦:٣٠ م");
  });
  it("tells them their place the way the secretary would", () => {
    const at = new Date("2026-12-26T16:28:00Z");
    expect(write("queue_update", facts, at).body).toContain("قدامك اتنين، حوالي ٢٠ دقيقة، يعني على ٦:٥٠ م");
    expect(write("your_turn_next", { ...facts, turn_at: "2026-12-26T16:29:00Z" }, at).body).toContain("الدور الجاي دورك مع د. أحمد سامي: خلال دقايق.");
  });
  it("answers a late tap on the day with their place, not with a closed door", () => {
    const body = replies.inLine(facts, { ahead: 1, at: facts.turn_at!, next: false, running: true }, "https://x.test");
    expect(body).toContain("قدامك واحد");
    expect(body).toContain(`https://x.test/c/alnoor/b/${facts.token}\n`);
  });
  it("ties an offer's buttons to that patient and that time", () => {
    expect(write("waitlist_slot_offer", facts, now).message.buttons.map((b) => b.reply))
      .toEqual([`take:${facts.token}:${facts.opening_id}`, `skip:${facts.token}:${facts.opening_id}`]);
  });
  it("gives the secretary the link in the text", () => {
    expect(bookingText("booking_confirmed", facts, "https://x.test")).toMatch(/\nhttps:\/\/x\.test\/c\/alnoor\/b\/AbCdEfGhIjKlMnOpQrStUvWx$/);
  });
  it("asks for one tap when WhatsApp's day to answer is over", () => {
    const { body, message } = writeReplyWaiting(clinic, "c1");
    expect(body).toContain(clinic.name);
    expect(message.buttons).toEqual([{ text: "كمّل المحادثة", reply: "talk:c1" }]);
  });
});

describe("the doctor's morning", () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => ({
    at: new Date(Date.parse("2026-12-26T14:00:00Z") + i * 600_000).toISOString(), patient: "محمد عبد الرحمن السيد إبراهيم",
  }));
  it("lists the patients in order", () => {
    const { body } = writeDoctorDay({ clinic, doctor: "د. أحمد سامي", phone: null, list: list(2) });
    expect(body).toContain("كشفين. ٤:٠٠ م محمد عبد الرحمن السيد إبراهيم، ٤:١٠ م");
  });
  it("fits a very full day, and says how many are left out", () => {
    const { body } = writeDoctorDay({ clinic, doctor: "د. أحمد سامي", phone: null, list: list(60) });
    expect(body.length).toBeLessThanOrEqual(1024);
    expect(body).toMatch(/، و[٠-٩]+ غيرهم في الديسك/);
  });
  it("is still sent on an empty day", () => {
    expect(writeDoctorDay({ clinic, doctor: "د. أحمد سامي", phone: null, list: [] }).body).toContain("مفيش حجوزات لحد دلوقتي");
  });
});
