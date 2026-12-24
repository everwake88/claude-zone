import { MapPin } from "lucide-react";
import { notFound } from "next/navigation";
import { SpecialtyFinder, type Entry } from "@/components/booking/SpecialtyFinder";
import { Logo } from "@/components/Logo";
import { bookingHref, getClinic, readSource } from "@/lib/booking";
import { dateOf, formatTime, relativeDay } from "@/lib/time";

export default async function ClinicPage({ params, searchParams }: PageProps<"/c/[clinic]">) {
  const { clinic: slug } = await params;
  const source = readSource((await searchParams).src);
  const home = await getClinic(slug);
  if (!home) notFound();
  const { clinic, today, specialties } = home;

  const nearest = (times: (string | null)[]) => {
    const first = times.filter((t) => t !== null).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    return first
      ? { day: relativeDay(dateOf(first, clinic.timezone), today), time: formatTime(first, clinic.timezone) }
      : null;
  };

  const entries: Entry[] = specialties.map((s) => ({
    href: bookingHref(slug, `/${s.slug}`, source),
    name: s.name,
    search: [s.name, ...s.keywords].join(" "),
    nearest: nearest(s.doctors.map((d) => d.next_free)),
    doctors: s.doctors.map((d) => ({
      id: d.id,
      name: d.name,
      title: d.title,
      photo: d.photo_url,
      nearest: nearest([d.next_free]),
      href: `${bookingHref(slug, `/${s.slug}`, source, d.next_free ? { day: dateOf(d.next_free, clinic.timezone) } : {})}#${d.id}`,
    })),
  }));

  return (
    <SpecialtyFinder entries={entries}>
      {clinic.logo_url && <Logo src={clinic.logo_url} className="mb-3 h-14 min-w-14" />}
      <p className="text-[19px] font-semibold">{clinic.name}</p>
      {clinic.address && (
        <p className="mt-1 flex items-start gap-1.5 text-[15px] text-on-navy">
          <MapPin aria-hidden size={17} className="mt-1 shrink-0" />
          {clinic.map_url
            ? <a href={clinic.map_url} className="underline underline-offset-4">{clinic.address}</a>
            : clinic.address}
        </p>
      )}
    </SpecialtyFinder>
  );
}
