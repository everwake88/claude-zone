import { initial } from "@/lib/arabic";

export function Avatar({ name, photo, size = 56 }: { name: string; photo: string | null; size?: number }) {
  const box = { width: size, height: size };
  if (photo) {
    // Clinic photos come from arbitrary hosts at small sizes; the image optimizer adds nothing here.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={photo} alt="" style={box} loading="lazy" className="shrink-0 rounded-full object-cover" />;
  }
  return (
    <span aria-hidden style={{ ...box, fontSize: size * 0.42 }}
      className="flex shrink-0 items-center justify-center rounded-full bg-tint font-semibold text-navy-soft">
      {initial(name)}
    </span>
  );
}
