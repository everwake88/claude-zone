"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { loadClinicData, MEDIA, mediaAddress, mediaPath } from "@/lib/clinic-data";
import { changesIn, nothingToSave, type Change } from "@/lib/clinic-file/changes";
import { readClinicFile, type Problem } from "@/lib/clinic-file/read";
import { requireStaff } from "@/lib/session";
import { serviceClient, staffClient } from "@/lib/supabase/server";

/** What reading a file came to. `calls`: bookings that the new hours no longer cover, by doctor. */
export type FileResult =
  | { at: "problems"; problems: Problem[]; more: number }
  | { at: "same" }
  | { at: "review"; changes: Change[]; calls: { doctor: string; n: number }[]; moved?: boolean }
  | { at: "saved"; calls: { doctor: string; n: number }[] };

const LARGEST = 900_000;
const NOT_SAVED: Problem = { tab: "", text: "الملف مقدرناش نحفظه. نزّله من جديد واكتب فيه تاني، ولو اتكررت كلّمنا." };

/** `seen` is what the owner was shown and agreed to: if the clinic changed since, they are shown again. */
async function run(form: FormData, seen: string | null): Promise<FileResult> {
  await requireStaff("owner");
  const file = form.get("file");
  const problem = (p: Problem): FileResult => ({ at: "problems", problems: [p], more: 0 });
  if (!(file instanceof File) || !file.size) return problem({ tab: "", text: "اختار الملف الأول." });
  if (file.size > LARGEST) return problem({ tab: "", text: "الملف كبير. شيل منه أي صور أو صفحات زيادة وارفعه تاني." });

  const now = await loadClinicData();
  const { data, problems } = readClinicFile(new Uint8Array(await file.arrayBuffer()), now);
  if (problems.length) return { at: "problems", problems: problems.slice(0, 60), more: Math.max(0, problems.length - 60) };
  const changes = changesIn(data, now);
  if (nothingToSave(changes)) return { at: "same" };

  const agreed = seen !== null && seen === JSON.stringify(changes);
  const listed = (data.doctors ?? now.doctors).map((d) => d.id);
  const { data: result, error } = await (await staffClient()).rpc("import_clinic", {
    p: { ...data, hours_for: [...new Set([...listed, ...(data.hours ?? []).map((h) => h.doctor)])] }, p_save: agreed,
  });
  if (error || !result.ok) {
    console.error("import_clinic:", error?.message ?? result.why);
    return problem(NOT_SAVED);
  }
  if (!agreed) return { at: "review", changes, calls: result.calls, moved: seen !== null };
  revalidatePath("/", "layout");
  return { at: "saved", calls: result.calls };
}

export async function checkFile(form: FormData): Promise<FileResult> {
  return run(form, null);
}

export async function saveFile(form: FormData, seen: string): Promise<FileResult> {
  return run(form, seen);
}

// ---------------------------------------------------------------- the logo and the photos

/** What a picture really is, by its first bytes: its name and type are only what the browser says. */
function pictureKind(b: Uint8Array): { ext: string; type: string } | null {
  const starts = (at: number, ...bytes: number[]) => bytes.every((x, i) => b[at + i] === x);
  if (starts(0, 0xff, 0xd8, 0xff)) return { ext: "jpg", type: "image/jpeg" };
  if (starts(0, 0x89, 0x50, 0x4e, 0x47)) return { ext: "png", type: "image/png" };
  if (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50)) return { ext: "webp", type: "image/webp" };
  return null;
}

/** `of` is a doctor's id, or null for the clinic's logo. No file takes the picture away. */
export async function savePicture(of: string | null, form: FormData): Promise<{ problem: string } | null> {
  const { clinic } = await requireStaff("owner");
  const failed = { problem: "الصورة متحفظتش. جرب تاني." };
  const db = await staffClient();
  const [table, column, id] = of === null ? ["clinics", "logo_url", clinic.id] as const : ["doctors", "photo_url", of] as const;
  const { data: row } = await db.from(table).select(column).eq("id", id).maybeSingle<Record<string, string | null>>();
  if (!row) return failed;

  const file = form.get("file");
  const store = serviceClient().storage.from(MEDIA);
  let path: string | null = null;
  if (file instanceof File) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = pictureKind(bytes);
    if (!kind) return { problem: "ده مش ملف صورة. اختار JPG أو PNG." };
    if (bytes.length > 500_000) return { problem: "الصورة كبيرة. جرب واحدة أصغر." };
    path = `${clinic.id}/${randomUUID()}.${kind.ext}`;
    // A new name each time, so nobody is shown the old one from their phone's memory.
    const { error } = await store.upload(path, bytes, { contentType: kind.type, cacheControl: "31536000" });
    if (error) return failed;
  }
  const { data: saved, error } = await db.from(table).update({ [column]: path && mediaAddress(path) }).eq("id", id).select("id");
  if (error || !saved.length) {
    if (path) await store.remove([path]);
    return failed;
  }
  const old = mediaPath(row[column] ?? null);
  if (old) await store.remove([old]);
  revalidatePath("/", "layout");
  return null;
}
