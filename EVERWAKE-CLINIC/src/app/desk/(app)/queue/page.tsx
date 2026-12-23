import Link from "next/link";
import { Live } from "@/components/desk/Live";
import { QueueLane } from "@/components/desk/QueueLane";
import { KeepFresh } from "@/components/KeepFresh";
import { toArabicDigits } from "@/lib/arabic";
import { loadLanes } from "@/lib/desk-queue";
import { requireStaff } from "@/lib/session";

export default async function QueuePage({ searchParams }: PageProps<"/desk/queue">) {
  const staff = await requireStaff("owner", "secretary", "doctor");
  const frontDesk = staff.role !== "doctor";
  const [lanes, query] = await Promise.all([loadLanes(staff), searchParams]);
  const chosen = lanes.find((l) => l.doctor.id === query.doctor)?.doctor.id ?? null;
  const shown = chosen ? lanes.filter((l) => l.doctor.id === chosen) : lanes;

  return (
    <>
      <Live clinicId={staff.clinic.id} tables={["appointments"]} />
      <KeepFresh seconds={30} />
      <h1 className="text-[26px] font-bold">{frontDesk ? "الدور" : "دور المرضى"}</h1>
      {lanes.length === 0 ? (
        <p className="mt-6 max-w-2xl rounded-panel bg-white p-6 text-muted">
          مفيش مرضى النهارده{frontDesk ? "" : " عندك"}. يوم ما يكون فيه حجوزات، هتلاقي هنا مين جوه ومين اللي عليه الدور.
        </p>
      ) : (
        <>
          <p className="max-w-prose text-muted">
            الوقت اللي قدام كل اسم هو المتوقع يدخل فيه، وبيتعدل لوحده.{frontDesk && " كل ما حد يدخل، اللي بعده بيعرفوا مكانهم على واتساب."}
          </p>
          {lanes.length > 1 && (
            <nav aria-label="فلتر بالدكتور" className="mt-5 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
              {[null, ...lanes].map((l) => {
                const on = (l?.doctor.id ?? null) === chosen;
                const here = l?.line.filter((p) => p.here).length;
                return (
                  <Link key={l?.doctor.id ?? "all"} href={l ? `/desk/queue?doctor=${l.doctor.id}` : "/desk/queue"} scroll={false} aria-current={on || undefined}
                    className={`btn btn-sm relative shrink-0 ${on ? "bg-navy text-white" : "bg-white"}`}>
                    {l ? l.doctor.name : "كل الدكاترة"}
                    {here ? <span className={on ? "text-on-navy" : "text-muted"}>{toArabicDigits(here)}<span className="sr-only"> في الاستقبال</span></span> : null}
                  </Link>
                );
              })}
            </nav>
          )}
          <div className={shown.length === 1 ? "mt-5 max-w-2xl" : "mt-5 grid items-start gap-5 md:grid-cols-[repeat(auto-fit,minmax(350px,1fr))]"}>
            {shown.map((l) => <QueueLane key={l.doctor.id} lane={l} frontDesk={frontDesk} />)}
          </div>
        </>
      )}
    </>
  );
}
