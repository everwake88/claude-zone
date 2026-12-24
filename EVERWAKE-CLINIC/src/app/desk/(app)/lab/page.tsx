import { Search } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Live } from "@/components/desk/Live";
import { KeepFresh } from "@/components/KeepFresh";
import { Board } from "@/components/lab/Board";
import { Statuses } from "@/components/lab/Statuses";
import { count, toArabicDigits, toWesternDigits } from "@/lib/arabic";
import { loadBoard, loadStatuses } from "@/lib/desk-lab";
import { inStage, isLate, STAGES, type Stage } from "@/lib/lab";
import { requireStaff } from "@/lib/session";

export const metadata = { title: "المعمل" };
const clock = () => Date.now();

export default async function LabPage({ searchParams }: PageProps<"/desk/lab">) {
  const staff = await requireStaff("owner", "secretary", "lab_staff", "lab_doctor");
  const query = await searchParams;
  const find = typeof query.find === "string" ? query.find.trim().slice(0, 60) : "";
  const lab = staff.role === "lab_staff" || staff.role === "lab_doctor";
  const now = clock();
  const tz = staff.clinic.timezone;
  const search = (
    <form action="/desk/lab" role="search" className="relative w-full sm:w-72">
      <Search aria-hidden size={18} className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-muted" />
      <input key={find} type="search" name="find" defaultValue={find} aria-label="دوّر على مريض أو كود" placeholder={lab ? "اسم المريض أو كود العينة" : "اسم المريض أو رقم الطلب"} maxLength={60} className="field min-h-11 ps-10 text-[16px]" />
    </form>
  );

  if (!lab) {
    const orders = await loadStatuses(find || null);
    return (
      <>
        <Live clinicId={staff.clinic.id} tables={["lab_orders"]} />
        <header className="flex max-w-3xl flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div>
            <h1 className="text-[26px] font-bold">تحاليل المرضى</h1>
            <p className="text-muted">وصلت لفين، ومين نتيجته جاهزة.</p>
          </div>
          {search}
        </header>
        {orders.length > 0 ? <Statuses orders={orders} timezone={tz} now={now} />
          : <Nothing find={find} otherwise="لسه مفيش تحاليل اتطلبت." />}
      </>
    );
  }

  const orders = await loadBoard(find || null);
  // A label was scanned or its code typed: there is only one place to go.
  if (/^\d+(-\d+)?$/.test(toWesternDigits(find)) && orders.length === 1) redirect(`/desk/lab/${orders[0]!.id}`);
  const late = orders.flatMap((o) => o.items).filter((i) => isLate(i, now)).length;
  const open = orders.filter((o) => o.status !== "ready").length;
  const first: Stage[] = staff.role === "lab_doctor" ? ["review", "ordered", "collected", "processing", "ready"] : ["ordered", "collected", "processing", "review", "ready"];
  const shown = STAGES.find((s) => s.key === query.stage)?.key ?? first.find((s) => inStage(orders, s).length > 0) ?? "ordered";

  return (
    <>
      <Live clinicId={staff.clinic.id} tables={["lab_orders", "lab_order_items"]} />
      <KeepFresh seconds={60} />
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-[26px] font-bold">المعمل</h1>
          <p className="text-muted">
            {find ? <>نتايج البحث عن «<bdi>{find}</bdi>». <Link href="/desk/lab" className="link">ارجع للكل</Link></>
              : open === 0 ? "مفيش تحاليل مستنية شغل دلوقتي."
              : <>{count(open, ["مريض", "مريضين", "مرضى"])} تحاليلهم في المعمل{late > 0 && <span className="font-semibold text-critical">، {late === 1 ? "وعينة متأخرة" : late === 2 ? "وعينتين متأخرين" : `و${toArabicDigits(late)} عينات متأخرة`}</span>}.</>}
          </p>
        </div>
        {search}
      </header>
      {find && orders.length === 0 ? <Nothing find={find} otherwise="" /> : <Board orders={orders} shown={shown} timezone={tz} now={now} />}
    </>
  );
}

function Nothing({ find, otherwise }: { find: string; otherwise: string }) {
  return (
    <p className="mt-6 max-w-3xl rounded-panel bg-white p-6 text-muted">
      {find ? <>مفيش حاجة باسم أو كود «<bdi>{find}</bdi>». <Link href="/desk/lab" className="link">شوف الكل</Link></> : otherwise}
    </p>
  );
}
