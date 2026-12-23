import { getBooking } from "@/lib/booking";

const stamp = (at: string | Date) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, "");
const text = (value: string) => value.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");

/** iCalendar allows 75 bytes a line; Arabic letters take two each. */
function fold(line: string): string {
  let out = "", size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char);
    if (size + bytes > 74) { out += "\r\n "; size = 1; }
    out += char;
    size += bytes;
  }
  return out;
}

export async function GET(_request: Request, { params }: RouteContext<"/c/[clinic]/b/[token]/calendar">) {
  const { clinic, token } = await params;
  const b = await getBooking(token);
  if (!b || b.clinic.slug !== clinic || b.status === "cancelled") return new Response(null, { status: 404 });
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Everwake//Clinic//AR", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${b.id}@everwake.tech`,
    // Higher each time, so adding it again after a change moves the old entry.
    `DTSTAMP:${stamp(new Date())}`, `SEQUENCE:${Math.floor(Date.now() / 60_000)}`,
    `DTSTART:${stamp(b.starts_at)}`,
    `DTEND:${stamp(b.ends_at)}`,
    `SUMMARY:${text(`كشف مع ${b.doctor.name}`)}`,
    `LOCATION:${text([b.clinic.name, b.clinic.address].filter(Boolean).join("، "))}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${text(`كشف مع ${b.doctor.name}`)}`, "TRIGGER:-PT2H", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ];
  return new Response(lines.map(fold).join("\r\n") + "\r\n", {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": 'attachment; filename="appointment.ics"',
      "cache-control": "private, no-store",
    },
  });
}
