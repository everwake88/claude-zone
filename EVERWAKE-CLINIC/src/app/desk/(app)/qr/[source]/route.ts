import { QR_PLACES, bookingLink, qrPng } from "@/lib/qr";
import { getStaff } from "@/lib/session";
import { siteUrl } from "@/lib/site";

export async function GET(_request: Request, { params }: RouteContext<"/desk/qr/[source]">) {
  const staff = await getStaff();
  const { source } = await params;
  const place = QR_PLACES.find((p) => p.source === source);
  if (!staff || !place) return new Response(null, { status: 404 });
  const png = await qrPng(bookingLink(await siteUrl(), staff.clinic.slug, place.source));
  return new Response(new Uint8Array(png), {
    headers: {
      "content-type": "image/png",
      "content-disposition": `attachment; filename="${staff.clinic.slug}-${place.source}.png"`,
      "cache-control": "private, no-store",
    },
  });
}
