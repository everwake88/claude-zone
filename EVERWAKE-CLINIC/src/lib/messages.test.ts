import { describe, expect, it } from "vitest";
import { TEMPLATES, type TemplateName } from "./adapters/whatsapp";
import { bookingText, prepText, replies, soonText, write, writeDoctorDay, writeFollowUp, writeLab, writeReplyWaiting, type BookingTemplate, type Facts, type LabMessage } from "./messages";

const clinic = { id: "c", slug: "alnoor", name: "مركز النور الطبي", timezone: "Africa/Cairo", phone: "+20221234567", wa_phone_id: null };
const facts: Facts = {
  clinic, starts_at: "2026-12-26T16:30:00Z", doctor: "د. أحمد سامي", patient: "محمد عبد الرحمن", phone: "+201012345678",
  is_demo: false, token: "AbCdEfGhIjKlMnOpQrStUvWx", opening_id: "0b7d1c1e-0000-4000-8000-000000000001",
  ahead: 2, turn_at: "2026-12-26T16:48:00Z",
};
const now = new Date("2026-12-25T16:00:00Z");

describe("the words", () => {
  it.each((Object.keys(TEMPLATES) as TemplateName[]).filter((t): t is BookingTemplate => !/^(doctor_day_schedule|reply_waiting|lab_|result_|follow_up_)/.test(t)))("%s has no gap in it", (type) => {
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

describe("the follow-up", () => {
  const known = { clinic, doctor: "د. أحمد سامي", patient: "محمد عبد الرحمن", phone: "+201012345678", is_demo: false, token: facts.token, date: "2026-12-26" };
  const kept = { ...known, type: "follow_up_reminder" as const, starts_at: facts.starts_at, held_until: "2026-12-26T13:00:00Z" };
  it("offers the time that is kept, and says until when", () => {
    const { body, message } = writeFollowUp(kept, new Date("2026-12-25T10:00:00Z"));
    expect(body).toContain("متابعتك مع د. أحمد سامي في مركز النور الطبي قرّبت");
    expect(body).toContain("شايلينلك ميعاد: بكرة السبت الساعة ٦:٣٠ م.");
    expect(body).toContain("لحد بكرة السبت الساعة ٣:٠٠ م");
    expect(message.buttons).toEqual([
      { text: "تأكيد الميعاد", reply: `follow:${facts.token}:1798302600` }, { text: "ميعاد تاني", reply: `other:${facts.token}` },
    ]);
  });
  it("proposes no other day when the doctor's has no time left", () => {
    const { body, message } = writeFollowUp({ ...known, type: "follow_up_open" }, now);
    expect(body).toContain("على يوم السبت ٢٦ ديسمبر، ومفيش وقت فاضي في اليوم ده دلوقتي");
    expect(body.match(/ديسمبر|يناير/g)).toHaveLength(1);
    expect(message.buttons).toEqual([{ text: "اختار ميعاد", link: `c/alnoor/f/${facts.token}` }]);
  });
  it("answers a tap that came too late with a way to choose again", () => {
    expect(replies.chooseFollowUp(known, "https://x.test")).toContain(`https://x.test/c/alnoor/f/${facts.token}`);
    expect(replies.timeGone(known, "https://x.test")).toContain(`https://x.test/c/alnoor/f/${facts.token}`);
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

describe("the lab's messages", () => {
  const order = { clinic, order_id: "o1", patient: "محمد عبد الرحمن", phone: "+201012345678", is_demo: false, doctor: "د. أحمد سامي" };
  const FBS = { name: "سكر صايم", prep: "صايم من 8 لـ 10 ساعات", sensitive: false };
  const CBC = { name: "صورة دم كاملة", prep: null, sensitive: false };
  const HIV = { name: "نقص المناعة", prep: null, sensitive: true };

  it("say what each test needs, the ones that need something first", () => {
    expect(prepText([CBC, FBS])).toBe("سكر صايم: صايم من ٨ لـ ١٠ ساعات. صورة دم كاملة: من غير تحضير.");
    expect(prepText([FBS, { ...FBS, name: "دهون" }])).toBe("سكر صايم، دهون: صايم من ٨ لـ ١٠ ساعات.");
  });
  it("say so when nothing is needed", () => {
    expect(prepText([CBC])).toBe("مفيش تحضير مطلوب، تعالى في أي وقت المعمل فاتح فيه.");
  });
  it("don't name a test that is only handed over in person", () => {
    expect(prepText([FBS, HIV])).toBe("سكر صايم: صايم من ٨ لـ ١٠ ساعات. تحليل تاني: من غير تحضير.");
    expect(prepText([{ ...HIV, prep: "هات بطاقتك" }])).toBe("التحليل المطلوب: هات بطاقتك.");
  });
  it("never drop an instruction in silence", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `تحليل طويل الاسم رقم ${i}`, prep: `تعليمات مختلفة عن اللي قبلها ${"كلام ".repeat(12)}${i}`, sensitive: false }));
    const text = prepText([...many, CBC]);
    expect(text.length).toBeLessThanOrEqual(640);
    expect(text).toMatch(/وفيه تحاليل تانية ليها تحضير، اسأل المعمل عنها قبل ما تيجي\.$/);
    // Only names of tests that need nothing are left out: that is said another way.
    const free = Array.from({ length: 25 }, (_, i) => ({ name: `تحليل من غير تحضير واسمه طويل ${i}`, prep: null, sensitive: false }));
    expect(prepText([FBS, ...free])).toBe("سكر صايم: صايم من ٨ لـ ١٠ ساعات. باقي التحاليل من غير تحضير.");
  });
  it.each<[string, LabMessage]>([
    ["how to prepare", { ...order, type: "lab_prep", tests: [FBS, CBC, HIV] }],
    ["ready", { ...order, type: "lab_result_ready", token: facts.token }],
    ["to be collected", { ...order, type: "lab_result_pickup" }],
    ["the code", { ...order, type: "result_link_code", otp: "204618" }],
  ])("%s: whole for the patient, and nothing of it for the front desk", (_, m) => {
    const { body, message, note } = writeLab(m);
    expect(body).not.toMatch(/undefined|null|\{\{/);
    expect(body.length).toBeLessThanOrEqual(1024);
    expect(JSON.stringify(message)).not.toMatch(/undefined|null|نقص المناعة/);
    expect(note).not.toMatch(/سكر|دم|204618|AbCd|استلم/);
  });
  it("open the patient's own page", () => {
    expect(writeLab({ ...order, type: "lab_result_ready", token: facts.token }).message.buttons).toEqual([{ text: "شوف النتيجة", link: `c/alnoor/r/${facts.token}` }]);
  });
});
