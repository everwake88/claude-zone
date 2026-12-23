import Form from "next/form";
import Link from "next/link";
import { Search } from "lucide-react";
import { Awaiting } from "@/components/desk/Awaiting";
import { Chat } from "@/components/desk/Chat";
import { ChatList } from "@/components/desk/ChatList";
import { Live } from "@/components/desk/Live";
import { Trial } from "@/components/desk/Trial";
import { KeepFresh } from "@/components/KeepFresh";
import { automation, sendsForReal } from "@/lib/adapters/automation";
import { toArabicDigits } from "@/lib/arabic";
import { tend } from "@/lib/assistant/turn";
import { loadAwaiting } from "@/lib/desk";
import { countWaiting, isView, loadChat, loadFrontDesk, loadInbox, waitingText, type View } from "@/lib/desk-inbox";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";
import { dateOf } from "@/lib/time";

const EMPTY: Record<View, string> = {
  waiting: "محدش مستني رد. أي رسالة المساعد يحوّلها للعيادة هتظهر هنا.",
  assistant: "المساعد مش بيكلم حد دلوقتي.",
  all: "لسه مفيش محادثات. رسايل واتساب وإنستجرام وماسنجر هتيجي هنا، ولحد ما يتوصلوا تقدر تجرّب المساعد بنفسك.",
};

export default async function InboxPage({ searchParams }: PageProps<"/desk/inbox">) {
  const staff = await requireStaff("owner", "secretary");
  const query = await searchParams;
  // Anyone the assistant left unanswered is brought to a person before the list is read.
  await tend(staff.clinic.id);
  const waiting = await countWaiting();
  const view: View = isView(query.view) ? query.view : waiting ? "waiting" : "all";
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 60) : "";
  const open = typeof query.c === "string" ? query.c : null;

  const [{ list, more, assistant }, chat, awaiting, people, { data: clinic }] = await Promise.all([
    loadInbox(staff, view, search), open && open !== "new" ? loadChat(staff, open) : null, loadAwaiting(staff), loadFrontDesk(),
    (await staffClient()).from("clinics").select("settings").eq("id", staff.clinic.id).single<{ settings: { assistant?: boolean } }>(),
  ]);
  const href = (q: Record<string, string>) => `/desk/inbox?${new URLSearchParams({ view, ...(search && { q: search }), ...q })}`;
  const right = chat || open === "new";
  const assistantOn = clinic?.settings.assistant !== false;

  return (
    <div className="lg:-mx-8 lg:-mt-7 lg:grid lg:h-dvh lg:grid-cols-[minmax(320px,360px)_minmax(0,1fr)] max-lg:has-[[data-fill='']]:-mx-4 max-lg:has-[[data-fill='']]:-mt-5 max-lg:has-[[data-fill='']]:flex max-lg:has-[[data-fill='']]:min-h-0 max-lg:has-[[data-fill='']]:flex-1 sm:max-lg:has-[[data-fill='']]:-mx-6" data-inbox="">
      <Live clinicId={staff.clinic.id} tables={["conversations", "appointments"]} />
      <KeepFresh seconds={30} />

      <div className={`min-w-0 lg:min-h-0 lg:overflow-y-auto lg:px-4 lg:pt-7 lg:pb-6 ${right ? "hidden lg:block" : ""}`}>
        <header className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-[26px] font-bold">المحادثات</h1>
            <p className="text-muted">{waitingText(waiting)}</p>
          </div>
          <Link href={href({ c: "new" })} scroll={false} className="btn btn-plain btn-sm mt-1.5 shrink-0">جرّب المساعد</Link>
        </header>
        {!assistantOn && (
          <p className="mt-3 rounded-control bg-caution-wash px-3 py-2 text-[15px]">
            المساعد مقفول، فكل الرسايل بتيجي للعيادة على طول.{staff.role === "owner" && <> <Link href="/desk/settings" className="link font-semibold">شغّله من الإعدادات</Link></>}
          </p>
        )}

        {awaiting.total > 0 && !search && (
          <div className="mt-5">
            <Awaiting narrow items={awaiting.items} total={awaiting.total} sendsItself={sendsForReal(staff.clinic)} today={dateOf(new Date(), staff.clinic.timezone)} />
          </div>
        )}

        <Form action="/desk/inbox" scroll={false} role="search" className="relative mt-5">
          <input type="hidden" name="view" value={view} />
          <Search aria-hidden size={18} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" />
          <input key={search} name="q" type="search" defaultValue={search} placeholder="دوّر بالاسم أو الرقم" aria-label="دوّر في المحادثات"
            className="field min-h-11 py-1.5 ps-10 text-[16px]" />
        </Form>
        {search ? (
          <p className="mt-3 flex items-center justify-between gap-3">نتايج «{search}» <Link href={`/desk/inbox?view=${view}`} className="link font-semibold">امسح البحث</Link></p>
        ) : (
          <nav aria-label="فلتر المحادثات" className="mt-3 flex gap-2">
            {([["waiting", "مستنيين رد", waiting], ["assistant", "مع المساعد", assistant], ["all", "الكل", null]] as const).map(([v, label, n]) => (
              <Link key={v} href={`/desk/inbox?view=${v}`} scroll={false} aria-current={v === view || undefined} className={`btn btn-sm px-2.5 ${v === view ? "bg-navy text-white" : "bg-white"}`}>
                {label} {n ? <span className={v === view ? "text-on-navy" : "text-muted"}>{toArabicDigits(n)}</span> : null}
              </Link>
            ))}
          </nav>
        )}

        <div className="mt-3">
          {list.length ? <ChatList list={list} open={chat?.id ?? null} href={(id) => href({ c: id })} />
            : <p className="rounded-panel bg-white p-4 text-muted">{search ? "مفيش محادثة بالاسم أو الرقم ده." : EMPTY[view]}</p>}
          {more && <p className="mt-3 text-[15px] text-muted">دي أحدث ٦٠ محادثة. الأقدم بتلاقيها بالبحث.</p>}
        </div>
      </div>

      {chat ? (
        <Chat key={chat.id} chat={chat} back={href({})} staff={people} owner={staff.role === "owner"} assistantOn={assistantOn}
          sends={sendsForReal(staff.clinic, chat.channel) && !chat.demo} sendsItself={sendsForReal(staff.clinic)} bookHref={`/c/${staff.clinic.slug}?src=desk`} />
      ) : open === "new" ? (
        <Trial back={href({})} real={automation().live} />
      ) : (
        <div className="hidden border-s border-line bg-white p-8 lg:block" data-fill="lg">
          <h2 className="text-[20px] font-bold">{open ? "المحادثة دي مش موجودة" : "اختار محادثة"}</h2>
          <p className="mt-1 max-w-prose text-muted">
            المساعد بيرد على الأسعار والتحاليل وبيحجز لوحده. الشكاوى والأسئلة الطبية وأي حاجة مش متأكد منها بيحوّلها ليك، ومن ساعتها مش بيكتب فيها.
          </p>
        </div>
      )}
    </div>
  );
}
