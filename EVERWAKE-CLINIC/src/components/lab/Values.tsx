import { FileText } from "lucide-react";
import type { Flag, Value } from "@/lib/lab";

export const FLAG: Record<Flag, string> = { high: "عالي", low: "واطي" };

/** A result as staff read it, each number beside its normal range. Numbers stay as the lab's machines print them. */
export function Values({ values }: { values: Value[] }) {
  return values.map((v, i) => (
    <span key={i}>
      {v.label && <span className="text-[15px] text-muted">{v.label} </span>}
      <bdi dir="ltr" className={`font-semibold ${v.flag ? "text-critical" : ""}`}>{v.value}{v.unit && ` ${v.unit}`}</bdi>
      {v.flag && <span className="text-critical"> {FLAG[v.flag]}</span>}
      {v.range && <> <span className="inline-block text-[15px] text-muted">الطبيعي <bdi dir="ltr">{v.range}</bdi></span></>}
    </span>
  ));
}

/** The same, one under the other in columns: for the lab doctor, who compares each number with its range. */
export function ValueTable({ values, name }: { values: Value[]; name: string }) {
  return (
    <table className="text-start">
      <caption className="sr-only">نتيجة {name}</caption>
      <thead className="sr-only"><tr><th scope="col">البند</th><th scope="col">القيمة</th><th scope="col">العلامة</th><th scope="col">الطبيعي</th></tr></thead>
      <tbody>
        {values.map((v, i) => (
          <tr key={i} className="align-baseline">
            <th scope="row" className={`py-0.5 text-start font-normal ${v.label ? "pe-5" : ""}`}><bdi>{v.label}</bdi></th>
            <td className={`py-0.5 pe-3 font-semibold ${v.flag ? "text-critical" : ""}`}><bdi dir="ltr">{v.value}{v.unit && ` ${v.unit}`}</bdi></td>
            <td className="py-0.5 pe-5 font-semibold text-critical">{v.flag && FLAG[v.flag]}</td>
            <td className="py-0.5 text-[15px] text-muted">{v.range && <>الطبيعي <bdi dir="ltr">{v.range}</bdi></>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ResultFile({ item, name }: { item: string; name: string }) {
  return (
    <a href={`/desk/results/${item}`} target="_blank" rel="noreferrer" aria-label={`افتح ملف نتيجة ${name}`} className="link inline-flex items-center gap-1.5 font-semibold">
      <FileText aria-hidden size={16} /> ملف النتيجة
    </a>
  );
}
