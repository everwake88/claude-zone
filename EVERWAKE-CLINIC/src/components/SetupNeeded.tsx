import { missingEnv } from "@/lib/env";
import { Notice } from "./Notice";

/** Shown instead of a crash when the deployment has no Supabase keys yet. */
export function SetupNeeded() {
  return (
    <Notice title="السيستم محتاج مفاتيح Supabase">
      <p>ضيف دول في Vercel، في Settings ثم Environment Variables، واعمل Redeploy:</p>
      <ul dir="ltr" className="mt-4 space-y-1 text-start text-[15px] font-semibold text-navy">
        {missingEnv().map((name) => <li key={name} className="break-all">{name}</li>)}
      </ul>
    </Notice>
  );
}
