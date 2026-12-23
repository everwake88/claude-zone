import "server-only";

/**
 * n8n does the sending and receiving, and runs the assistant. The app only tells it "there is
 * something to send" or "this message needs an answer"; n8n then asks the app for the rest (see
 * src/app/api/automation and n8n/README.md). Nothing about a patient is in these calls, and
 * n8n never needs a key to the database.
 */
export interface Automation {
  readonly live: boolean;
  wake(): Promise<void>;
  /** @param message the id of the patient's message the assistant should answer. */
  ask(message: string): Promise<void>;
  /** A photo or a voice note a patient sent on WhatsApp, by Meta's id. Passed through, never kept. */
  media(id: string): Promise<Response>;
}

export const KEY_HEADER = "x-everwake-key";

export function n8nAutomation(baseUrl: string, secret: string, fetcher: typeof fetch = fetch): Automation {
  const call = async (hook: string, body?: object) => {
    const res = await fetcher(`${baseUrl.replace(/\/$/, "")}/webhook/${hook}`, {
      method: "POST",
      headers: { [KEY_HEADER]: secret, ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`n8n answered ${res.status}`);
    return res;
  };
  return {
    live: true,
    wake: async () => void (await call("everwake-clinic-send")),
    ask: async (message) => void (await call("everwake-clinic-assistant", { message })),
    media: (id) => call("everwake-clinic-media", { id }),
  };
}

/** No n8n yet: messages are written down and marked as a test. There is nobody to wake. */
export const mockAutomation: Automation = { live: false, wake: async () => {}, ask: async () => {}, media: async () => new Response(null, { status: 404 }) };

export function automation(): Automation {
  const { N8N_BASE_URL, N8N_WEBHOOK_SECRET } = process.env;
  return N8N_BASE_URL && N8N_WEBHOOK_SECRET ? n8nAutomation(N8N_BASE_URL, N8N_WEBHOOK_SECRET) : mockAutomation;
}

export type Channel = "whatsapp" | "instagram" | "messenger";
export type Accounts = { wa_phone_id?: string | null; fb_page_id?: string | null; ig_account_id?: string | null };

/** The clinic has its own account there. Instagram is reached through the Page it is linked to. */
export function hasChannel(clinic: Accounts, channel: Channel): boolean {
  if (channel === "whatsapp") return Boolean(clinic.wa_phone_id);
  return Boolean(clinic.fb_page_id && (channel === "messenger" || clinic.ig_account_id));
}

/** Real messages need both: n8n connected, and this clinic's own account on that app. */
export function sendsForReal(clinic: Accounts & { whatsapp?: boolean }, channel: Channel = "whatsapp"): boolean {
  return automation().live && (hasChannel(clinic, channel) || (channel === "whatsapp" && Boolean(clinic.whatsapp)));
}
