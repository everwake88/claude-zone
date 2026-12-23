import "server-only";

/**
 * n8n does the sending and receiving. The app only tells it "there is something to send";
 * n8n then asks the app what (see src/app/api/automation and n8n/README.md). Nothing about a
 * patient is in this call, and n8n never needs a key to the database.
 */
export interface Automation {
  readonly live: boolean;
  wake(): Promise<void>;
}

export const KEY_HEADER = "x-everwake-key";

export function n8nAutomation(baseUrl: string, secret: string, fetcher: typeof fetch = fetch): Automation {
  return {
    live: true,
    async wake() {
      const res = await fetcher(`${baseUrl.replace(/\/$/, "")}/webhook/everwake-clinic-send`, {
        method: "POST",
        headers: { [KEY_HEADER]: secret },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`n8n answered ${res.status}`);
    },
  };
}

/** No n8n yet: messages are written down and marked as a test. There is nobody to wake. */
export const mockAutomation: Automation = { live: false, wake: async () => {} };

export function automation(): Automation {
  const { N8N_BASE_URL, N8N_WEBHOOK_SECRET } = process.env;
  return N8N_BASE_URL && N8N_WEBHOOK_SECRET ? n8nAutomation(N8N_BASE_URL, N8N_WEBHOOK_SECRET) : mockAutomation;
}

/** Real messages need both: n8n connected, and this clinic's own WhatsApp number. */
export function sendsForReal(clinic: { wa_phone_id?: string | null; whatsapp?: boolean }): boolean {
  return automation().live && Boolean(clinic.wa_phone_id ?? clinic.whatsapp);
}
