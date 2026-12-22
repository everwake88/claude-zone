import type { Metadata } from "next";
import { SetupNeeded } from "@/components/SetupNeeded";
import { getClinic } from "@/lib/booking";
import { missingEnv } from "@/lib/env";

export async function generateMetadata({ params }: LayoutProps<"/c/[clinic]">): Promise<Metadata> {
  if (missingEnv().length) return {};
  const home = await getClinic((await params).clinic);
  if (!home) return {};
  return {
    title: { default: `احجز في ${home.clinic.name}`, template: `%s | ${home.clinic.name}` },
    description: `اختار الدكتور والميعاد واحجز في ${home.clinic.name} في دقيقة.`,
  };
}

export default function BookingLayout({ children }: LayoutProps<"/c/[clinic]">) {
  if (missingEnv().length) return <SetupNeeded />;
  return (
    <div className="flex min-h-dvh flex-col text-[17px]">
      {children}
      <footer className="mt-auto flex items-center justify-center gap-2 px-5 pt-12 pb-8 text-[14px] text-muted">
        الحجز شغال بـ
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/everwake-lockup-navy.svg" alt="Everwake" width={96} height={16} />
      </footer>
    </div>
  );
}
