import { templates, type TemplateName } from "./adapters/whatsapp";
import { dateOf, formatTime, longDate } from "./time";

export function bookingText(template: TemplateName, siteUrl: string, a: {
  starts_at: string; token: string | null; patient: string; doctor: string;
  clinic: { name: string; slug: string; address: string | null; timezone: string };
}): string {
  const home = `${siteUrl}/c/${a.clinic.slug}`;
  return templates[template]({
    patient: a.patient.split(" ")[0]!,
    clinic: a.clinic.name,
    doctor: a.doctor,
    when: `${longDate(dateOf(a.starts_at, a.clinic.timezone))} الساعة ${formatTime(a.starts_at, a.clinic.timezone)}`,
    address: a.clinic.address,
    link: template === "booking_cancelled" || !a.token ? home : `${home}/b/${a.token}`,
  });
}
