import { CalendarPlus, FileText, Phone } from "lucide-react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NewLink, ResultCode } from "@/components/booking/ResultCode";
import { firstName, toArabicDigits } from "@/lib/arabic";
import { isToken } from "@/lib/booking";
import { arabicNumber, rangeWords, type Value } from "@/lib/lab";
import { getResult, VIEW_COOKIE, type PatientResult } from "@/lib/result";
import { dateOf, longDate } from "@/lib/time";

// "same-origin": the link itself is half a key, so no other site hears of it.
export const metadata: Metadata = { title: "نتيجتك", robots: { index: false }, referrer: "same-origin" };

export default async function ResultPage({ params }: PageProps<"/c/[clinic]/r/[token]">) {
  const { clinic: slug, token } = await params;
  const result = isToken(token) ? await getResult(token, (await cookies()).get(VIEW_COOKIE)?.value) : null;
  if (!result || result.clinic.slug !== slug) notFound();
  const phone = <>رقمك اللي آخره <bdi>{toArabicDigits(result.phone_end)}</bdi></>;

  return (
    <main className="mx-auto w-full max-w-lg px-5 pt-10">
      {result.state === "open" ? <Open r={result} token={token} />
        : result.state === "code" ? (
          <>
            <h1 className="text-[30px] font-bold">نتيجتك جاهزة</h1>
            <p className="mt-1.5 text-muted">من {result.clinic.name}. هنبعتلك كود على واتساب، على {phone}. اكتبه هنا والنتيجة تفتح.</p>
            <ResultCode clinic={slug} token={token} waiting={result.code_sent} />
          </>
        ) : result.state === "expired" ? (
          <>
            <h1 className="text-[30px] font-bold">اللينك ده خلص وقته</h1>
            <p className="mt-1.5 text-muted">نتيجتك لسه موجودة. ابعت لنفسك لينك جديد على واتساب، على {phone}.</p>
            <NewLink clinic={slug} token={token} />
          </>
        ) : (
          <>
            <h1 className="text-[30px] font-bold">المعمل بيراجع نتيجتك</h1>
            <p className="mt-1.5 text-muted">هنبلغك على واتساب أول ما تبقى جاهزة تاني.</p>
          </>
        )}
      {result.state !== "open" && result.clinic.phone && (
        <a href={`tel:${result.clinic.phone}`} className="btn btn-plain mt-3 min-h-13 w-full"><Phone aria-hidden size={19} /> كلم العيادة</a>
      )}
    </main>
  );
}

function Open({ r, token }: { r: Extract<PatientResult, { state: "open" }>; token: string }) {
  const { clinic } = r;
  return (
    <>
      <h1 className="text-[30px] font-bold">نتيجتك يا {firstName(r.patient)}</h1>
      <p className="mt-1.5 text-muted">تحاليل {longDate(dateOf(r.ordered_at, clinic.timezone))} في {clinic.name}. النتيجة ظاهرة كمان عند {r.doctor}.</p>
      <ul className="mt-6 overflow-hidden rounded-panel bg-white">
        {r.items.map((i) => {
          const values = i.values.items ?? [];
          const alone = values.length === 1 && !values[0]!.label;
          return (
            <li key={i.id} className="border-t border-line px-5 py-4 first:border-t-0">
              <h2 className={alone ? "text-muted" : "text-[19px] font-bold"}>{i.name}</h2>
              {values.length > 0 && <dl className={alone ? "" : "mt-1 divide-y divide-line"}>{values.map((v, n) => <Line key={n} v={v} name={i.name} alone={alone} />)}</dl>}
              {i.file && (
                <a href={`/c/${clinic.slug}/r/${token}/file/${i.id}`} target="_blank" rel="noreferrer" className="btn btn-plain mt-3 w-full"><FileText aria-hidden size={19} /> افتح ملف {i.name}</a>
              )}
            </li>
          );
        })}
      </ul>
      {r.checking && <p className="mt-4 px-1">فيه تحليل المعمل لسه بيراجعه. هنبلغك أول ما يبقى جاهز.</p>}
      {r.pickup && <p className="mt-4 px-1">وليك نتيجة تانية بتتسلم في المعمل نفسه. عدّي استلمها في الوقت اللي يناسبك.</p>}
      <p className="mt-4 px-1 text-muted">لأي سؤال عن النتيجة، أو للمتابعة مع {r.doctor}، احجز ميعاد أو كلم العيادة.</p>
      <div className={`mt-4 grid gap-3 ${clinic.phone ? "grid-cols-2" : ""}`}>
        <Link href={`/c/${clinic.slug}`} className="btn btn-plain min-h-13 px-2"><CalendarPlus aria-hidden size={20} /> احجز ميعاد</Link>
        {clinic.phone && <a href={`tel:${clinic.phone}`} className="btn btn-plain min-h-13 px-2"><Phone aria-hidden size={19} /> كلم العيادة</a>}
      </div>
    </>
  );
}

/** A number, what it measures, and where most people's falls. Nothing about what it means: that is the doctor's to say. */
function Line({ v, name, alone }: { v: Value; name: string; alone: boolean }) {
  const words = v.range && rangeWords(v.range);
  return (
    <div className={alone ? "" : "flex items-baseline justify-between gap-4 py-2.5"}>
      <dt className={alone ? "sr-only" : "min-w-0"}><bdi>{v.label || name}</bdi></dt>
      <dd className={alone ? "" : "shrink-0 text-end"}>
        <span className={`font-bold ${alone ? "text-[34px] leading-tight" : "text-[19px]"}`}><bdi>{arabicNumber(v.value)}</bdi></span>
        {v.unit && <span className="ms-1.5 text-[15px] text-muted"><bdi dir="ltr">{v.unit}</bdi></span>}
        {(v.range || v.flag) && (
          <span className="block text-[15px] text-muted">
            {v.flag && <span className="font-semibold text-navy">{v.flag === "high" ? "أعلى من الطبيعي" : "أقل من الطبيعي"}{v.range && "، "}</span>}
            {v.range && <>الطبيعي {words ?? <bdi dir="ltr">{v.range}</bdi>}</>}
          </span>
        )}
      </dd>
    </div>
  );
}
