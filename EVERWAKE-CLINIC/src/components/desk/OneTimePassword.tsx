import { CopyButton } from "./CopyButton";

export function OneTimePassword({ email, password }: { email?: string; password: string }) {
  return (
    <div role="status" className="rounded-control bg-positive-wash p-4">
      <p className="font-semibold">سلّمه كلمة السر دي. مش هتظهر تاني.</p>
      {email && <p dir="ltr" className="mt-2 text-start break-all">{email}</p>}
      <p dir="ltr" className="mt-1 text-start text-[20px] font-bold tracking-wide">{password}</p>
      <p className="mt-1 mb-3 text-[15px] text-muted">أول ما يدخل بيها هيختار كلمة سر خاصة بيه.</p>
      <CopyButton label="انسخ" text={[email, password].filter(Boolean).join("\n")} />
    </div>
  );
}
