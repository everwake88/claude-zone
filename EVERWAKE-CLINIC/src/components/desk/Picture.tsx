"use client";

import { useRef, useState } from "react";
import { savePicture } from "@/app/desk/(app)/settings/clinic/actions";

/** Phones take photos of several megabytes. The page shows them the size of a stamp. */
async function shrink(file: File, square: boolean): Promise<Blob | null> {
  const image = await createImageBitmap(file);
  const side = 512;
  const canvas = document.createElement("canvas");
  if (square) {
    canvas.width = canvas.height = side;
    const cut = Math.min(image.width, image.height);
    // From the middle across, and a little above it down: that is where a face is.
    canvas.getContext("2d")!.drawImage(image, (image.width - cut) / 2, (image.height - cut) / 4, cut, cut, 0, 0, side, side);
  } else {
    const scale = Math.min(1, side / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  }
  return new Promise((done) => canvas.toBlob(done, square ? "image/jpeg" : "image/png", 0.86));
}

/** One picture and its two buttons. `of` is a doctor's id, or null for the logo. */
export function Picture({ of, name, has, children }: { of: string | null; name: string; has: boolean; children: React.ReactNode }) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  const save = async (picked: File | null) => {
    setBusy(true);
    const form = new FormData();
    let failed: string | undefined;
    try {
      if (picked) {
        const small = await shrink(picked, of !== null).catch(() => null);
        if (small) form.set("file", small, "picture");
        else failed = "الصورة دي مبتفتحش. اختار JPG أو PNG.";
      }
      failed ??= (await savePicture(of, form))?.problem;
    } catch {
      failed = "الصورة متحفظتش. اتأكد من النت وجرب تاني.";
    }
    setProblem(failed);
    setBusy(false);
  };

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-3 first:border-t-0">
      {children}
      <span className="min-w-0 flex-1 basis-32 font-semibold">{name}</span>
      <span className="flex gap-1">
        <button type="button" disabled={busy} onClick={() => picker.current?.click()} aria-label={`${has ? "غيّر" : "حط"} صورة ${name}`} className="btn btn-plain btn-sm">{busy ? "بنحفظ…" : has ? "غيّرها" : "حط صورة"}</button>
        {has && <button type="button" disabled={busy} onClick={() => save(null)} aria-label={`شيل صورة ${name}`} className="btn btn-quiet btn-sm">شيلها</button>}
      </span>
      <input ref={picker} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-label={`صورة ${name}`}
        onChange={(e) => { const picked = e.target.files?.[0]; e.target.value = ""; if (picked) void save(picked); }} />
      {problem && <p role="alert" className="w-full text-[15px] font-semibold text-critical">{problem}</p>}
    </li>
  );
}
