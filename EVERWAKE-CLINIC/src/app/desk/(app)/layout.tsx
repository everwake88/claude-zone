import { DeskNav } from "@/components/desk/DeskNav";
import { ROLE_NAMES, requireStaff } from "@/lib/session";
import { signOut } from "../actions";

export default async function DeskLayout({ children }: LayoutProps<"/desk">) {
  const staff = await requireStaff();
  return (
    <div className="min-h-dvh text-[16px] lg:grid lg:grid-cols-[232px_1fr] print:block">
      <aside className="flex flex-col bg-sunk lg:sticky lg:top-0 lg:h-dvh lg:p-4 print:hidden">
        <div className="flex items-center justify-between gap-3 px-4 pt-3 lg:block lg:px-2 lg:pt-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/everwake-lockup-navy.svg" alt="Everwake" width={132} height={22} />
          <p className="truncate text-[15px] font-semibold lg:mt-5">{staff.clinic.name}</p>
        </div>
        <DeskNav role={staff.role} />
        <div className="hidden items-center justify-between gap-2 lg:mt-auto lg:flex lg:px-2">
          <div className="min-w-0 leading-snug">
            <p className="truncate font-semibold">{staff.name}</p>
            <p className="text-[14px] text-muted">{ROLE_NAMES[staff.role]}</p>
          </div>
          <form action={signOut}><button className="btn btn-quiet btn-sm">خروج</button></form>
        </div>
      </aside>
      <main className="min-w-0 px-4 pt-5 pb-16 sm:px-6 lg:px-8 lg:pt-7 print:p-0">
        {children}
        <form action={signOut} className="mt-12 flex items-center justify-between border-t border-line pt-4 lg:hidden print:hidden">
          <p className="text-[15px]">{staff.name}، <span className="text-muted">{ROLE_NAMES[staff.role]}</span></p>
          <button className="btn btn-quiet">خروج</button>
        </form>
      </main>
    </div>
  );
}
