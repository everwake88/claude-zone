import "server-only";
import { serviceClient } from "@/lib/supabase/server";
import { bookingText } from "@/lib/messages";
import type { ClinicEvent } from "./automation";
import { mockWhatsApp, type TemplateName } from "./whatsapp";

const TEMPLATE_FOR: Record<ClinicEvent["type"], TemplateName> = {
  "booking.received": "booking_received",
  "booking.confirmed": "booking_confirmed",
  "booking.cancelled": "booking_cancelled",
};

type Row = {
  starts_at: string;
  patients: { name: string; phone: string };
  doctors: { name: string };
  clinics: { name: string; slug: string; address: string | null; timezone: string };
  appointment_tokens: { token: string } | null;
};

/**
 * Does what n8n workflows 5 and 7 will do, minus the sending: writes the message to
 * `notifications`, once per event, where the desk can show it.
 */
export async function runBookingWorkflow(event: ClinicEvent): Promise<void> {
  const db = serviceClient();
  const { data, error } = await db
    .from("appointments")
    .select("starts_at, patients(name, phone), doctors(name), clinics(name, slug, address, timezone), appointment_tokens(token)")
    .eq("id", event.appointmentId)
    .single<Row>();
  if (error) throw error;

  const { patients: patient, starts_at } = data;
  const template = TEMPLATE_FOR[event.type];
  const text = bookingText(template, event.siteUrl, {
    starts_at, token: data.appointment_tokens?.token ?? null,
    patient: patient.name, doctor: data.doctors.name, clinic: data.clinics,
  });

  const result = await mockWhatsApp.send({ to: patient.phone, template, text });
  const { error: saveError } = await db.from("notifications").upsert(
    {
      clinic_id: event.clinicId,
      type: event.type,
      appointment_id: event.appointmentId,
      template,
      recipient: patient.phone,
      body: text,
      status: result.status,
      dedupe_key: `${event.type}:${event.appointmentId}`,
    },
    { onConflict: "clinic_id,dedupe_key", ignoreDuplicates: true },
  );
  if (saveError) throw saveError;
}
