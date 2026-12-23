"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { toWesternDigits } from "@/lib/arabic";
import { isToken } from "@/lib/booking";
import { rpc, sendForResult } from "@/lib/outbox";
import { VIEW_COOKIE } from "@/lib/result";

const TRY_AGAIN = "متمش. اتأكد من النت وجرب تاني.";
const PROBLEMS: Record<string, string> = {
  too_soon: "الكود لسه متبعت حالًا. لو موصلش بعد دقيقة، اطلب غيره.",
  too_many: "بعتنالك كذا مرة. كلم العيادة وهيساعدوك، أو استلم النتيجة من المعمل.",
  wrong: "الكود مش مظبوط. راجعه وجرب تاني.",
  code_over: "الكود ده خلص. اطلب كود جديد.",
};
/** `moved`: the page itself has something else to say now, so it is loaded again. `shown`: for sample patients only. */
export type Answer = { ok?: true; problem?: string; shown?: string };

function told(path: string, code: string | undefined): Answer {
  if (code && !PROBLEMS[code]) revalidatePath(path); // the link ran out, or the lab took the result back
  return { problem: PROBLEMS[code ?? ""] ?? TRY_AGAIN };
}

export async function askForCode(clinic: string, token: string): Promise<Answer> {
  if (!isToken(token)) return { problem: TRY_AGAIN };
  const sent = await sendForResult("ask_result_code", token).catch(() => null);
  return sent?.ok ? { ok: true, shown: sent.shown } : told(`/c/${clinic}/r/${token}`, sent?.code);
}

export async function openWithCode(clinic: string, token: string, typed: string): Promise<Answer> {
  const code = toWesternDigits(typed).replace(/\D/g, "");
  if (!isToken(token) || code.length !== 6) return { problem: "الكود ٦ أرقام. راجعه من الرسالة." };
  const path = `/c/${clinic}/r/${token}`;
  const opened = await rpc<{ ok: boolean; code?: string; view?: string }>("open_result", { p_token: token, p_code: code }).catch(() => null);
  if (!opened?.ok) return told(path, opened?.code);
  (await cookies()).set(VIEW_COOKIE, opened.view!, { path, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 30 * 60 });
  revalidatePath(path);
  return { ok: true };
}

export async function askForNewLink(clinic: string, token: string): Promise<Answer> {
  if (!isToken(token)) return { problem: TRY_AGAIN };
  const sent = await sendForResult("renew_result_link", token).catch(() => null);
  return sent?.ok ? { ok: true, shown: sent.shown } : told(`/c/${clinic}/r/${token}`, sent?.code);
}
