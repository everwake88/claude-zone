import "server-only";
import { createHmac } from "node:crypto";
import { serviceClient } from "@/lib/supabase/server";
import { runBookingWorkflow } from "./mock-workflows";

/**
 * n8n: everything that happens after the app has saved something. The app only says what
 * happened; what to send, and when, belongs to the workflow. Contract: n8n/README.md.
 */
export type ClinicEvent = {
  type: "booking.received" | "booking.confirmed" | "booking.cancelled";
  clinicId: string;
  appointmentId: string;
  siteUrl: string;
};

export interface Automation {
  readonly live: boolean;
  emit(event: ClinicEvent): Promise<void>;
}

/** What n8n checks before it trusts a call: HMAC-SHA256 of "<timestamp>.<body>". */
export function sign(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export function n8nAutomation(baseUrl: string, secret: string, fetcher: typeof fetch = fetch): Automation {
  return {
    live: true,
    async emit(event) {
      const body = JSON.stringify(event);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const res = await fetcher(`${baseUrl.replace(/\/$/, "")}/webhook/everwake-clinic`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-everwake-timestamp": timestamp,
          "x-everwake-signature": sign(secret, timestamp, body),
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`n8n answered ${res.status}`);
    },
  };
}

export const mockAutomation: Automation = { live: false, emit: runBookingWorkflow };

export function automation(): Automation {
  const { N8N_BASE_URL, N8N_WEBHOOK_SECRET } = process.env;
  return N8N_BASE_URL && N8N_WEBHOOK_SECRET ? n8nAutomation(N8N_BASE_URL, N8N_WEBHOOK_SECRET) : mockAutomation;
}

/** Sample patients have made-up numbers that could belong to someone, so they never reach n8n. */
async function isSample(appointmentId: string): Promise<boolean> {
  const { data, error } = await serviceClient().from("appointments").select("patients(is_demo)")
    .eq("id", appointmentId).single<{ patients: { is_demo: boolean } }>();
  if (error) throw error;
  return data.patients.is_demo;
}

/** For after(): the booking is already saved, so a failed message is logged, not shown. */
export async function emitSafely(event: ClinicEvent): Promise<void> {
  try {
    const target = automation();
    await (target.live && (await isSample(event.appointmentId)) ? mockAutomation : target).emit(event);
  } catch (error) {
    console.error("automation event failed", event.type, event.appointmentId, error);
  }
}
