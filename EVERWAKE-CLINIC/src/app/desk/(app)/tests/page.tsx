import { toArabicDigits } from "@/lib/arabic";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

type Test = { id: string; name: string; code: string; price: number; prep_instructions: string | null; turnaround_hours: number; sensitive: boolean };

function turnaround(hours: number): string {
  if (hours === 24) return "يوم";
  if (hours === 48) return "يومين";
  if (hours > 48) return `${toArabicDigits(Math.ceil(hours / 24))} أيام`;
  return hours <= 10 ? `${toArabicDigits(hours)} ساعات` : `${toArabicDigits(hours)} ساعة`;
}

export default async function TestsPage() {
  await requireStaff();
  const { data, error } = await (await staffClient()).from("lab_tests")
    .select("id, name, code, price, prep_instructions, turnaround_hours, sensitive")
    .eq("active", true).order("name").returns<Test[]>();
  if (error) throw new Error(`lab_tests: ${error.message}`);

  return (
    <>
      <h1 className="text-[26px] font-bold">تحاليل المعمل</h1>
      <p className="text-muted">السعر، والتحضير، والنتيجة بتطلع بعد قد إيه.</p>
      {data.length === 0 ? (
        <p className="mt-6 rounded-panel bg-white p-6 text-muted">مفيش تحاليل متسجلة لسه.</p>
      ) : (
        <table className="mt-6 block w-full max-w-5xl overflow-hidden rounded-panel bg-white text-start md:table">
          <thead className="hidden text-[15px] text-muted md:table-header-group">
            <tr>
              <th scope="col" className="px-4 py-3 text-start font-normal">التحليل</th>
              <th scope="col" className="px-4 py-3 text-start font-normal">التحضير</th>
              <th scope="col" className="px-4 py-3 text-start font-normal whitespace-nowrap">النتيجة بعد</th>
              <th scope="col" className="px-4 py-3 text-start font-normal">السعر</th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {data.map((t) => (
              <tr key={t.id} className="grid grid-cols-[1fr_auto] gap-x-4 border-t border-line px-4 py-3 first:border-t-0 md:table-row md:p-0 md:first:border-t">
                <th scope="row" className="text-start font-semibold md:px-4 md:py-3">
                  {t.name} <span dir="ltr" className="text-[14px] font-normal text-muted">{t.code}</span>
                  {t.sensitive && <span className="block text-[14px] font-normal text-caution">النتيجة بتتسلم في المعمل بس</span>}
                </th>
                <td className="order-3 col-span-2 text-[15px] text-muted md:px-4 md:py-3">{t.prep_instructions}</td>
                <td className="order-4 col-span-2 text-[15px] whitespace-nowrap md:px-4 md:py-3">
                  <span className="text-muted md:hidden">النتيجة بعد </span>{turnaround(t.turnaround_hours)}
                </td>
                <td className="order-2 font-semibold whitespace-nowrap md:px-4 md:py-3">{toArabicDigits(t.price)} جنيه</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
