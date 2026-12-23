import { automation } from "@/lib/adapters/automation";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

type Media = { type: string; id?: string; url?: string; mime?: string };

/** What a browser may show in place. Anything else is downloaded, so it can't run as a page of the desk. */
const SHOWN = /^(?:image\/(?:jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(?:mp4|3gpp)|application\/pdf)$/;

/** Opens what a patient sent, for the front desk only. It passes through and is never stored here. */
export async function GET(_: Request, { params }: RouteContext<"/desk/media/[message]">) {
  await requireStaff("owner", "secretary");
  const { message } = await params;
  if (!/^[0-9a-f-]{36}$/.test(message)) return gone();
  const { data } = await (await staffClient()).from("messages").select("media").eq("id", message).maybeSingle<{ media: Media | null }>();
  if (!data?.media) return gone();

  // Instagram and Messenger hand over a link of their own.
  if (data.media.url) {
    const url = URL.parse(data.media.url);
    return url?.protocol === "https:" && /(?:^|\.)(?:fbcdn\.net|fbsbx\.com|cdninstagram\.com)$/.test(url.hostname) ? Response.redirect(url) : gone();
  }
  if (!data.media.id) return gone();
  const file = await automation().media(data.media.id).catch((error) => (console.error("media", message, error), null));
  if (!file?.ok) return gone();
  const type = (data.media.mime ?? "").split(";")[0]!.trim().toLowerCase();
  const shown = SHOWN.test(type);
  return new Response(file.body, {
    headers: {
      "content-type": shown ? type : "application/octet-stream", "content-disposition": shown ? "inline" : "attachment",
      "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
    },
  });
}

const gone = () => new Response("الملف ده مبقاش متاح. واتساب بيحتفظ بيه ٣٠ يوم، وإنستجرام وماسنجر أقل.", {
  status: 404, headers: { "content-type": "text/plain; charset=utf-8" },
});
