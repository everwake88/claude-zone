import { toArabicDigits, toWesternDigits } from "../arabic";
import { addDays, dayMonth, isIsoDate, type IsoDate } from "../time";
import type { Speaker, Turn } from "./talk";

/** One line of a report, and the turns of the talk it came from. None: the doctor wrote it. */
export type Line = {
  text: string;
  turns: string[];
  bold?: boolean;
  /** Has a number or a Latin word that isn't in those turns: the doctor should look twice. Never saved. */
  check?: boolean;
};
export type Answer = Line & { question: string };
export type Section = "complaint" | "history" | "findings" | "diagnosis" | "plan" | "tests";
export type Report = Record<Section, Line[]> & {
  answers: Answer[];
  /** What the doctor said about coming back, in their words. The date itself is the visit's own. */
  follow_up: { said: string; turns: string[] } | null;
};
/** A report nobody has saved yet, with the date the doctor said out loud. */
export type Draft = Report & { date: IsoDate | null };

export const SECTIONS: { key: Section | "answers"; title: string; empty: string }[] = [
  { key: "complaint", title: "الشكوى", empty: "المريض جاي ليه" },
  { key: "answers", title: "أسئلة وإجابات", empty: "" },
  { key: "history", title: "تاريخ مرضي", empty: "أمراض أو عمليات أو أدوية قديمة" },
  { key: "findings", title: "نتيجة الفحص", empty: "اللي لقيته في الفحص" },
  { key: "diagnosis", title: "التشخيص", empty: "اكتب التشخيص" },
  { key: "plan", title: "العلاج والخطة", empty: "العلاج، والتعليمات" },
  { key: "tests", title: "تحاليل وأشعة مطلوبة", empty: "اسم التحليل أو الأشعة" },
];
/** What only the doctor can have said. A line here with no turn of the doctor's behind it is dropped. */
const DOCTORS = new Set<string>(["findings", "diagnosis", "plan", "tests"]);

export const emptyReport = (): Report =>
  ({ complaint: [], answers: [], history: [], findings: [], diagnosis: [], plan: [], tests: [], follow_up: null });

export const isEmpty = (r: Report) => SECTIONS.every(({ key }) => r[key].length === 0) && !r.follow_up;

/** Numbers and Latin words: where a slip would matter, a dose or the name of a drug. */
export const telltales = (text: string): string[] => toWesternDigits(text).toLowerCase().match(/[a-z]{3,}|\d+(?:[./]\d+)*/g) ?? [];

/**
 * The organizer's work, held against the talk itself (SPEC rule 4). A line that points at nothing that
 * was said is dropped, and so is one that puts words in the doctor's mouth.
 */
export function heldToTheTalk(draft: Draft, turns: Turn[], who: (t: Turn) => Speaker, today: IsoDate): Draft {
  const byId = new Map(turns.map((t) => [t.id, t]));
  const cited = (l: { turns: string[] }) => [...new Set(l.turns)].flatMap((id) => byId.get(id) ?? []);
  const check = <T extends Line>(lines: T[], doctors: boolean): T[] => lines.flatMap((l) => {
    const from = cited(l);
    const text = l.text.trim();
    if (!text || from.length === 0 || (doctors && !from.some((t) => who(t) === "doctor"))) return [];
    const said = new Set(from.flatMap((t) => telltales(t.text)));
    const odd = telltales(text).some((w) => !said.has(w));
    return [{ ...l, text, turns: from.map((t) => t.id), check: odd || undefined }];
  });
  const back = draft.follow_up && cited(draft.follow_up).filter((t) => who(t) === "doctor");
  const follow_up = back?.length ? { said: draft.follow_up!.said.trim(), turns: back.map((t) => t.id) } : null;
  return {
    ...(Object.fromEntries(SECTIONS.map(({ key }) => [key, check(draft[key], DOCTORS.has(key))])) as Omit<Report, "follow_up">),
    follow_up,
    date: follow_up && isIsoDate(draft.date) && draft.date > today && draft.date <= addDays(today, 800) ? draft.date : null,
  };
}

const MAX_LINES = 60;
/** What the browser sends back to be saved: only the shape above, only sane sizes, no empty lines. */
export function cleanReport(input: unknown, turns: Turn[]): Report | null {
  if (typeof input !== "object" || input === null) return null;
  const known = new Set(turns.map((t) => t.id));
  const text = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((id): id is string => typeof id === "string" && known.has(id)).slice(0, 40) : []);
  const raw = input as Record<string, unknown>;
  const report = emptyReport();
  for (const { key } of SECTIONS) {
    const lines = Array.isArray(raw[key]) ? (raw[key] as unknown[]).slice(0, MAX_LINES) : [];
    for (const l of lines) {
      if (typeof l !== "object" || l === null) continue;
      const row = l as Record<string, unknown>;
      const line: Line = { text: text(row.text), turns: ids(row.turns), ...(row.bold === true && { bold: true }) };
      if (key === "answers") {
        const question = text(row.question);
        if (line.text || question) report.answers.push({ ...line, question });
      } else if (line.text) report[key].push(line);
    }
  }
  const back = raw.follow_up as Record<string, unknown> | null | undefined;
  const said = text(back?.said, 300);
  if (said) report.follow_up = { said, turns: ids(back?.turns) };
  return report;
}

// ---------------------------------------------------------------- since last visit

export type PastVisit = { date: IsoDate; report: Report; followUp: IsoDate | null };

const list = (lines: Line[], max: number) => lines.slice(0, max).map((l) => l.text.replace(/[.،\s]+$/, "")).join("، ");

/**
 * What the last visit came to, in the report's own words. It is written the moment a report is saved,
 * and stays until (and unless) a better one, read from every report, replaces it.
 */
export function plainSummary(visits: PastVisit[]): string {
  const last = [...visits].sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!last) return "";
  const { report: r } = last;
  const parts = [
    r.complaint.length && `جه يوم ${dayMonth(last.date)}: ${list(r.complaint, 2)}.`,
    r.diagnosis.length ? `التشخيص: ${list(r.diagnosis, 2)}.` : r.findings.length && `الفحص: ${list(r.findings, 2)}.`,
    r.plan.length && `العلاج: ${list(r.plan, 4)}.`,
    r.tests.length && `اتطلب: ${list(r.tests, 6)}.`,
    last.followUp && `المتابعة يوم ${dayMonth(last.followUp)}.`,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : `آخر زيارة كانت يوم ${dayMonth(last.date)}.`;
}

/** A rewritten summary may only use numbers and names the reports have. */
export function heldToTheReports(summary: string, visits: PastVisit[]): boolean {
  const all = new Set(visits.flatMap((v) => [
    ...SECTIONS.flatMap(({ key }) => v.report[key].flatMap((l) => telltales("question" in l ? `${l.question} ${l.text}` : l.text))),
    ...telltales(v.report.follow_up?.said ?? ""), ...[v.date, v.followUp].flatMap((d) => (d ? telltales(toArabicDigits(dayMonth(d))) : [])),
    ...[v.date, v.followUp].flatMap((d) => (d ? [d.slice(0, 4)] : [])),
  ]));
  return summary.trim().length > 0 && summary.length <= 900 && telltales(summary).every((w) => all.has(w));
}
