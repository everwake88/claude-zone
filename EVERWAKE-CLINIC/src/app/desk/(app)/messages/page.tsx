import Link from "next/link";
import { ActionButton } from "@/components/booking/ActionButton";
import { MessageLine } from "@/components/desk/MessageLine";
import { KeepFresh } from "@/components/KeepFresh";
import { sendsForReal } from "@/lib/adapters/automation";
import { toArabicDigits } from "@/lib/arabic";
import { countFailed, loadMessages } from "@/lib/desk-messages";
import { requireStaff } from "@/lib/session";
import { dateOf, longDate } from "@/lib/time";
import { writeDue } from "./actions";

export default async function MessagesPage({ searchParams }: PageProps<"/desk/messages">) {
  const staff = await requireStaff("owner", "secretary");
  const query = await searchParams;
  const before = typeof query.before === "string" && !Number.isNaN(Date.parse(query.before)) ? query.before : null;
  const failedOnly = query.show === "failed";
  const [{ list, more }, failed] = await Promise.all([loadMessages(staff, before, failedOnly), countFailed()]);
  const live = sendsForReal(staff.clinic);
  const today = dateOf(new Date(), staff.clinic.timezone);
  const days = [...Map.groupBy(list, (m) => m.day)];
  const href = (q: Record<string, string>) => `/desk/messages?${new URLSearchParams({ ...(failedOnly && { show: "failed" }), ...q })}`;

  return (
    <div className="max-w-4xl">
      <KeepFresh seconds={30} />
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="max-w-prose">
          <h1 className="text-[26px] font-bold">الرسايل المتبعتة</h1>
          <p className="text-muted">
            {live
              ? "التأكيدات والتذكيرات اللي بتتبعت لوحدها على واتساب، ووصلت ولا لأ."
              : "واتساب لسه متوصلش، فالرسايل دي مكتوبة بس ومحدش استلمها. دوس على زرار أي رسالة كأنك المريض وشوف اللي هيحصل."}
          </p>
        </div>
        {!live && (
          <div className="flex flex-col items-start gap-1">
            <ActionButton run={writeDue} busy="بنكتبها…" className="btn btn-gold">اكتب الرسايل اللي جه وقتها</ActionButton>
          </div>
        )}
      </header>

      {(failed > 0 || failedOnly) && (
        <nav aria-label="فلتر الرسايل" className="mt-5 flex gap-2">
          {[[false, "كل الرسايل", null] as const, [true, "موصلتش", failed] as const].map(([on, label, n]) => (
            <Link key={label} href={on ? "/desk/messages?show=failed" : "/desk/messages"} aria-current={on === failedOnly || undefined}
              className={`btn btn-sm ${on === failedOnly ? "bg-navy text-white" : "bg-white"}`}>
              {label} {n !== null && <span className={on === failedOnly ? "text-on-navy" : "text-critical"}>{toArabicDigits(n)}</span>}
            </Link>
          ))}
        </nav>
      )}

      {list.length === 0 ? (
        <p className="mt-6 rounded-panel bg-white p-6 text-muted">
          {failedOnly ? "كل الرسايل وصلت." : "لسه مفيش رسايل. أول ما حد يحجز أو تأكد حجز، رسالته هتظهر هنا."}
        </p>
      ) : days.map(([day, messages]) => (
        <section key={day} aria-label={longDate(day)} className="mt-6">
          <h2 className="text-[18px] font-bold">{day === today ? `النهارده، ${longDate(day)}` : longDate(day)}</h2>
          <ul className="mt-2 overflow-hidden rounded-panel bg-white">
            {messages.map((m) => <MessageLine key={m.id} m={m} />)}
          </ul>
        </section>
      ))}

      {(more || before) && (
        <div className="mt-5 flex gap-2">
          {before && <Link href={href({})} className="btn btn-plain">رجوع للأحدث</Link>}
          {more && <Link href={href({ before: list.at(-1)!.at })} className="btn btn-plain">رسايل أقدم</Link>}
        </div>
      )}
    </div>
  );
}
