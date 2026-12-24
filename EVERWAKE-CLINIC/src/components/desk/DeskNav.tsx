"use client";

import { CalendarDays, ChartColumn, FlaskConical, Hourglass, ListOrdered, MessagesSquare, QrCode, Send, Settings2, TestTubes, UsersRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { toArabicDigits } from "@/lib/arabic";
import type { Role } from "@/lib/session";

const ITEMS: { href: string; label: string; icon: typeof QrCode; roles?: Role[] }[] = [
  { href: "/desk/dashboard", label: "الأرقام", icon: ChartColumn, roles: ["owner"] },
  { href: "/desk/appointments", label: "المواعيد", icon: CalendarDays, roles: ["owner", "secretary", "doctor"] },
  { href: "/desk/queue", label: "الدور", icon: ListOrdered, roles: ["owner", "secretary", "doctor"] },
  { href: "/desk/inbox", label: "المحادثات", icon: MessagesSquare, roles: ["owner", "secretary"] },
  { href: "/desk/waitlist", label: "الانتظار", icon: Hourglass, roles: ["owner", "secretary"] },
  { href: "/desk/messages", label: "المتبعت", icon: Send, roles: ["owner", "secretary"] },
  { href: "/desk/lab", label: "المعمل", icon: TestTubes, roles: ["owner", "secretary", "lab_staff", "lab_doctor"] },
  { href: "/desk/tests", label: "التحاليل", icon: FlaskConical },
  { href: "/desk/qr", label: "الكروت", icon: QrCode, roles: ["owner", "secretary"] },
  { href: "/desk/staff", label: "الحسابات", icon: UsersRound, roles: ["owner"] },
  { href: "/desk/settings", label: "الإعدادات", icon: Settings2, roles: ["owner"] },
];

export function DeskNav({ role, waiting }: { role: Role; waiting: number }) {
  const path = usePathname();
  // On a phone the row is wider than the screen: keep the open section in sight.
  const current = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, and React would call it as a cleanup.
    current.current?.scrollIntoView({ inline: "center", block: "nearest", behavior: "instant" });
  }, [path]);
  return (
    <nav aria-label="أقسام الديسك" className="mt-2 overflow-x-auto [scrollbar-width:none] lg:mt-5 lg:overflow-visible">
      <ul className="flex px-2 pb-2 sm:gap-1 sm:px-3 lg:flex-col lg:p-0">
        {ITEMS.filter((i) => !i.roles || i.roles.includes(role)).map(({ href, label, icon: Icon }) => {
          // A consultation belongs to the line it was started from.
          const on = path.startsWith(href) || (href === "/desk/queue" && path.startsWith("/desk/visit/"));
          return (
            <li key={href} ref={on ? current : undefined}>
              <Link href={href} aria-current={on ? "page" : undefined}
                className={`flex min-h-11 items-center gap-2.5 rounded-control px-3 whitespace-nowrap ${on ? "bg-white font-semibold" : "text-muted hover:text-navy"}`}>
                <Icon aria-hidden size={19} strokeWidth={1.9} className="hidden sm:block" /> {label}
                {href === "/desk/inbox" && waiting > 0 && (
                  <span className="rounded-full bg-navy px-2 text-[14px] leading-[22px] font-semibold text-white lg:ms-auto">
                    {toArabicDigits(waiting)}<span className="sr-only"> مستنيين رد</span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
