"use client";

import { CalendarDays, FlaskConical, QrCode, UsersRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Role } from "@/lib/session";

const ITEMS: { href: string; label: string; icon: typeof QrCode; roles?: Role[] }[] = [
  { href: "/desk/appointments", label: "المواعيد", icon: CalendarDays, roles: ["owner", "secretary", "doctor"] },
  { href: "/desk/tests", label: "التحاليل", icon: FlaskConical },
  { href: "/desk/qr", label: "الكروت", icon: QrCode, roles: ["owner", "secretary"] },
  { href: "/desk/staff", label: "الحسابات", icon: UsersRound, roles: ["owner"] },
];

export function DeskNav({ role }: { role: Role }) {
  const path = usePathname();
  return (
    <nav aria-label="أقسام الديسك" className="mt-2 overflow-x-auto [scrollbar-width:none] lg:mt-5 lg:overflow-visible">
      <ul className="flex px-2 pb-2 sm:gap-1 sm:px-3 lg:flex-col lg:p-0">
        {ITEMS.filter((i) => !i.roles || i.roles.includes(role)).map(({ href, label, icon: Icon }) => {
          const on = path.startsWith(href);
          return (
            <li key={href}>
              <Link href={href} aria-current={on ? "page" : undefined}
                className={`flex min-h-11 items-center gap-2.5 rounded-control px-3 whitespace-nowrap ${on ? "bg-white font-semibold" : "text-muted hover:text-navy"}`}>
                <Icon aria-hidden size={19} strokeWidth={1.9} className="hidden sm:block" /> {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
