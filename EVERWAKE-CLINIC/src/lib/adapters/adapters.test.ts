import { afterEach, describe, expect, it, vi } from "vitest";
import { automation, n8nAutomation, sign, type ClinicEvent } from "./automation";
import { mockTranscript, sttProvider } from "./stt";
import { mockWhatsApp, templates } from "./whatsapp";

const event: ClinicEvent = {
  type: "booking.received", clinicId: "c", appointmentId: "a", siteUrl: "https://example.test",
};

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
  });

  it("signs what it sends, and sends ids rather than patient details", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    await n8nAutomation("https://n8n.example.test/", "secret", fetcher).emit(event);
    const [url, init] = fetcher.mock.calls[0]!;
    const headers = init!.headers as Record<string, string>;
    expect(url).toBe("https://n8n.example.test/webhook/everwake-clinic");
    expect(headers["x-everwake-signature"]).toBe(sign("secret", headers["x-everwake-timestamp"]!, init!.body as string));
    expect(JSON.parse(init!.body as string)).toEqual(event);
  });

  it("reports a failure", async () => {
    const down = n8nAutomation("https://n8n.example.test", "s", async () => new Response(null, { status: 502 }));
    await expect(down.emit(event)).rejects.toThrow("502");
  });
});

describe("whatsapp", () => {
  it("never claims a mock message was sent", async () => {
    expect(await mockWhatsApp.send({ to: "+201012345678", template: "booking_received", text: "" })).toEqual({ status: "mock" });
  });

  it("fills the template", () => {
    const text = templates.booking_confirmed({
      patient: "محمد", clinic: "مركز النور الطبي", doctor: "د. منى خليل",
      when: "السبت ٢٦ ديسمبر الساعة ١١:٠٠ ص", address: null, link: "https://x.test",
    });
    expect(text).toContain("محمد");
    expect(text).not.toMatch(/undefined|null|العنوان/);
  });
});

describe("speech to text", () => {
  it("defaults to the mock and refuses a provider that is not connected", async () => {
    vi.stubEnv("STT_PROVIDER", "");
    expect((await sttProvider().createSession({ visitId: "v", vocabulary: [] })).provider).toBe("mock");
    vi.stubEnv("STT_PROVIDER", "soniox");
    expect(() => sttProvider()).toThrow("not connected");
  });

  it("streams interim words, then settles each turn once", async () => {
    const turns = [];
    for await (const turn of mockTranscript(0)) turns.push(turn);
    const settled = turns.filter((t) => t.final);
    expect(settled.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);
    expect(settled.map((t) => t.speaker).slice(0, 2)).toEqual(["doctor", "patient"]);
    expect(turns.length).toBeGreaterThan(settled.length);
  });
});
