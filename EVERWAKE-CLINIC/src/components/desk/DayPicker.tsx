"use client";

import { useRouter } from "next/navigation";

export function DayPicker({ day }: { day: string }) {
  const router = useRouter();
  return (
    <input type="date" aria-label="روح ليوم معين" value={day} dir="ltr"
      onChange={(e) => e.target.value && router.push(`/desk/appointments?day=${e.target.value}`)}
      className="field min-h-11 w-40 px-3 py-1.5 text-[16px]" />
  );
}
