import { SECTIONS, type Line, type Report } from "@/lib/visit/report";

/** A saved report, as a page of the patient's file: what on one side, what was written on the other. */
export function ReportView({ report, onSource }: { report: Report; onSource?: (turns: string[]) => void }) {
  return (
    <dl>
      {SECTIONS.filter(({ key }) => report[key].length > 0).map(({ key, title }) => (
        <div key={key} className="gap-x-5 border-t border-line py-3 first:border-t-0 sm:grid sm:grid-cols-[132px_1fr]">
          <dt className="text-[15px] font-semibold text-muted">{title}</dt>
          <dd className="min-w-0 space-y-1.5">
            {report[key].map((l, i) => (
              <div key={i} className="leading-relaxed [overflow-wrap:anywhere]">
                {"question" in l && l.question && <p className="text-[15px] text-muted">{l.question as string}</p>}
                <p className={l.bold ? "font-semibold" : ""}>
                  {l.text} <Source line={l} onSource={onSource} />
                </p>
              </div>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Source({ line, onSource }: { line: Line; onSource?: (turns: string[]) => void }) {
  if (!onSource || line.turns.length === 0) return null;
  return <button type="button" onClick={() => onSource(line.turns)} className="ms-1 text-[14px] font-normal text-muted underline decoration-line decoration-[1.5px] underline-offset-4 hover:decoration-gold">من الكلام</button>;
}
