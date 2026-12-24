import { loadClinicData } from "@/lib/clinic-data";
import { writeClinicFile } from "@/lib/clinic-file/write";
import { requireStaff } from "@/lib/session";

/** The clinic's data as a workbook, with what is already there filled in. */
export async function GET() {
  const { clinic } = await requireStaff("owner");
  const file = writeClinicFile(await loadClinicData());
  return new Response(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${clinic.slug}-data.xlsx"; filename*=UTF-8''${encodeURIComponent(`بيانات ${clinic.name}.xlsx`)}`,
      "cache-control": "no-store",
    },
  });
}
