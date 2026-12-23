import Link from "next/link";
import { toArabicDigits } from "@/lib/arabic";
import type { ChatLine } from "@/lib/desk-inbox";
import { ChannelIcon } from "./ChannelIcon";
import { TAGS } from "./words";

/** The page of names: who wrote, what they said last, and who has it. */
export function ChatList({ list, open, href }: { list: ChatLine[]; open: string | null; href: (id: string) => string }) {
  return (
    <ul className="overflow-hidden rounded-panel bg-white">
      {list.map((c) => {
        const on = c.id === open;
        const state = c.waiting ? `مستني ${c.waiting}` : c.mode === "bot" ? "المساعد بيرد" : c.mode === "closed" ? "خلصت" : "اترد عليه";
        return (
          <li key={c.id} className="border-t border-line first:border-t-0">
            <Link href={href(c.id)} scroll={false} aria-current={on ? "true" : undefined}
              className={`grid grid-cols-[auto_1fr_auto] gap-x-2.5 px-3.5 py-3 leading-snug ${on ? "bg-tint" : "hover:bg-paper"}`}>
              <span className="pt-0.5 text-muted"><ChannelIcon channel={c.channel} /></span>
              <span className={`truncate ${c.unread ? "font-bold" : "font-semibold"}`}><bdi>{c.who}</bdi></span>
              <span className="text-[14px] whitespace-nowrap text-muted">{c.when}</span>
              <span className={`col-start-2 truncate text-[15px] ${c.unread ? "" : "text-muted"}`}>{c.preview}</span>
              {c.unread > 0 && (
                <span className="justify-self-end rounded-full bg-navy px-2 text-[14px] leading-[22px] font-semibold text-white">
                  {toArabicDigits(c.unread)}<span className="sr-only"> رسايل متقرتش</span>
                </span>
              )}
              <span className="col-span-2 col-start-2 truncate text-[14px] text-muted">
                <span className={c.waiting ? `font-semibold ${c.urgent ? "text-critical" : "text-caution"}` : ""}>{state}</span>
                {c.handler && `، ${c.handler}`}
                {c.tags.map((t) => <span key={t} className={t === "complaint" ? "font-semibold text-critical" : ""}>، {TAGS[t]}</span>)}
                {c.trial && "، تجربة"}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
