import { afterEach, describe, expect, it, vi } from "vitest";
import { automation, KEY_HEADER, n8nAutomation, sendsForReal } from "./automation";
import { fill, readOutcome, TEMPLATES, templatesForMeta, toMeta, type TemplateName } from "./whatsapp";

afterEach(() => vi.unstubAllEnvs());

describe("n8n", () => {
  it("is a mock until both the address and the secret exist", () => {
    vi.stubEnv("N8N_BASE_URL", "");
    vi.stubEnv("N8N_WEBHOOK_SECRET", "");
    expect(automation().live).toBe(false);
    vi.stubEnv("N8N_BASE_URL", "https://n8n.example.test");
    expect(automation().live).toBe(false);
    vi.stubEnv("N8N_WEBHOOK_SECRET", "s");
    expect(automation().live).toBe(true);
    // Connected, but this clinic has no number of its own yet.
    expect(sendsForReal({ wa_phone_id: null })).toBe(false);
    expect(sendsForReal({ whatsapp: false })).toBe(false);
    expect(sendsForReal({ wa_phone_id: "123456" })).toBe(true);
    // Each app needs its own account, and Instagram also the Page it is linked to.
    expect(sendsForReal({ wa_phone_id: "123456" }, "messenger")).toBe(false);
    expect(sendsForReal({ fb_page_id: "123456" }, "messenger")).toBe(true);
    expect(sendsForReal({ ig_account_id: "123456" }, "instagram")).toBe(false);
    expect(sendsForReal({ fb_page_id: "1", ig_account_id: "2" }, "instagram")).toBe(true);
  });

  it("is woken with the shared key and nothing about any patient", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    await n8nAutomation("https://n8n.example.test/", "secret", fetcher).wake();
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://n8n.example.test/webhook/everwake-clinic-send");
    expect((init!.headers as Record<string, string>)[KEY_HEADER]).toBe("secret");
    expect(init!.body).toBeUndefined();
  });

  it("is asked to answer a message by its id alone", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    await n8nAutomation("https://n8n.example.test", "secret", fetcher).ask("m1");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://n8n.example.test/webhook/everwake-clinic-assistant");
    expect(init!.body).toBe('{"message":"m1"}');
  });

  it("reports a failure", async () => {
    const down = n8nAutomation("https://n8n.example.test", "s", async () => new Response(null, { status: 502 }));
    await expect(down.wake()).rejects.toThrow("502");
  });
});

// What Meta checks before it approves a template. Failing here is a day faster than there.
describe.each(Object.entries(TEMPLATES))("template %s", (_, t) => {
  const vars = [...t.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));

  it("has its variables in order, never first or last, with an example each", () => {
    expect(vars).toEqual(vars.map((_, i) => i + 1));
    expect(t.example).toHaveLength(vars.length);
    expect(t.body).not.toMatch(/^\s*\{\{|\}\}[\s.!؟،]*$/);
    expect(t.body).not.toMatch(/\}\}\s*\{\{/);
  });
  it("has enough fixed words around them", () => {
    const words = t.body.replace(/\{\{\d+\}\}/g, " ").split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;
    expect(words).toBeGreaterThanOrEqual(vars.length * 2 + 1);
  });
  it("fits, and uses no character Meta refuses", () => {
    expect(t.body.length).toBeLessThanOrEqual(550);
    expect(t.body).not.toMatch(/[#$%]|\n{3}/);
    for (const b of t.buttons) expect(b.text.length).toBeLessThanOrEqual(20);
    for (const e of t.example) expect(e).not.toMatch(/[\n\t]| {4}/);
  });
});

describe("templates", () => {
  it("never share a body: Meta refuses the second", () => {
    const bodies = Object.values(TEMPLATES).map((t) => t.body);
    expect(new Set(bodies).size).toBe(bodies.length);
  });
  it("never mix a reply button with a link: WhatsApp on a computer hides those", () => {
    for (const t of Object.values(TEMPLATES)) expect(new Set(t.buttons.map((b) => Object.keys(b)[1])).size).toBeLessThanOrEqual(1);
  });
  it("are submitted with an example for every blank", () => {
    const all = templatesForMeta("https://clinic.example.test");
    expect(all).toHaveLength(Object.keys(TEMPLATES).length);
    const received = all.find((t) => t.name === "booking_received")!;
    expect(received).toMatchObject({ language: "ar_EG", category: "UTILITY" });
    expect(JSON.stringify(received.components)).toContain('"url":"https://clinic.example.test/{{1}}"');
    expect(all.find((t) => t.name === "waitlist_slot_taken")!.components).toHaveLength(1);
  });
  it("drop a place in the line that couldn't be delivered while it was true", () => {
    const limits = templatesForMeta("https://x.test").map((t) => [t.name, "message_send_ttl_seconds" in t ? t.message_send_ttl_seconds : null]);
    expect(limits.filter(([, ttl]) => ttl)).toEqual([["queue_update", 600], ["your_turn_next", 600], ["result_link_code", 600]]);
  });
  it("leave a code's words to Meta, which writes them itself", () => {
    expect(templatesForMeta("https://x.test").find((t) => t.name === "result_link_code")).toEqual({
      name: "result_link_code", language: "ar_EG", category: "authentication", message_send_ttl_seconds: 600,
      components: [
        { type: "body", add_security_recommendation: true }, { type: "footer", code_expiration_minutes: 10 },
        { type: "buttons", buttons: [{ type: "otp", otp_type: "copy_code", text: "انسخ الكود" }] },
      ],
    });
  });
});

describe("one message to Meta", () => {
  const send = (name: TemplateName, values: string[], target: string[], to = "+201012345678") =>
    toMeta({ id: "n1", to, ...fill(name, values, target) }) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

  it("fills the words and gives every button its own code", () => {
    const token = "a".repeat(24);
    const m = send("reminder_24h", ["محمد", "مركز  النور\nالطبي", "د. منى خليل", "بكرة"], [token, token, token]);
    expect(m).toMatchObject({ to: "+201012345678", biz_opaque_callback_data: "n1", type: "template" });
    expect(m.template.components[0].parameters[1].text).toBe("مركز النور الطبي");
    expect(m.template.components.slice(1).map((c: any) => [c.sub_type, c.index, c.parameters[0].payload])).toEqual([ // eslint-disable-line @typescript-eslint/no-explicit-any
      ["quick_reply", "0", `confirm:${token}`], ["quick_reply", "1", `cancel:${token}`], ["quick_reply", "2", `move:${token}`],
    ]);
    const offer = send("waitlist_slot_offer", ["أ", "ب", "ج"], Array(2).fill(`${token}:${"0".repeat(36)}`));
    for (const c of offer.template.components.slice(1)) expect(c.parameters[0].payload.length).toBeLessThanOrEqual(128);
  });
  it("sends only the end of a link, as the template holds the rest", () => {
    expect(send("booking_moved", ["أ", "ب", "ج"], ["c/x/b/t"]).template.components[1])
      .toEqual({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "c/x/b/t" }] });
  });
  it("sends a code twice, once to read and once to copy", () => {
    expect(send("result_link_code", ["204618"], ["204618"]).template.components).toEqual([
      { type: "body", parameters: [{ type: "text", text: "204618" }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "204618" }] },
    ]);
  });
  it("reaches someone who hides their number, and sends a plain reply as text", () => {
    const m = toMeta({ id: "n2", to: "EG.123", body: "تمام", message: { buttons: [] } });
    expect(m).toMatchObject({ recipient: "EG.123", type: "text", text: { body: "تمام" } });
    expect(m).not.toHaveProperty("to");
  });
});

describe("Meta's answer", () => {
  it.each([
    ["accepted", 200, { messages: [{ id: "wamid.1" }] }, true, false],
    ["accepted on a Page", 200, { recipient_id: "1", message_id: "mid.1" }, true, false],
    ["busy", 400, { error: { code: 130429, message: "Rate limit hit" } }, false, true],
    ["down", 503, "<html>", false, true],
    ["not on WhatsApp", 400, { error: { code: 131026, message: "Message undeliverable" } }, false, false],
    // As n8n words them (n8n/workflows/1-send.json).
    ["never found", null, { error: "ENOTFOUND The connection cannot be established getaddrinfo ENOTFOUND graph.facebook.com" }, false, true],
    ["never let in", null, { error: "ECONNREFUSED The service refused the connection - perhaps it is offline" }, false, true],
    // These may have arrived before the line dropped, so they are not sent twice.
    ["lost on the way", null, { error: "ECONNRESET The connection to the server was closed unexpectedly socket hang up" }, false, false],
    ["no answer in time", null, { error: "ECONNABORTED The connection was aborted timeout of 20000ms exceeded" }, false, false],
  ] as const)("%s", (_, status, answer, ok, retry) => {
    expect(readOutcome(status, answer)).toMatchObject({ ok, retry });
  });
});
