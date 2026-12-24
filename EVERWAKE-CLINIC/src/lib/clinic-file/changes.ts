import { count, priceText, toArabicDigits } from "../arabic";
import type { FileData } from "./read";
import { CLINIC_LINES, COLUMNS, TABS, type ClinicData } from "./tabs";
import { daysText, groupHours, timeText } from "./words";

/** What saving a file would do to one part of the clinic, in words. */
export type Change = {
  tab: string;
  added: string[];
  changed: { name: string; what: { field: string; was: string; now: string }[] }[];
  removed: string[];
  /** Not in the file, and staying as they are. */
  kept: string[];
  /** The new order, when it is one: patients see them in it. */
  order?: string[];
};

const MINUTES = ["دقيقة", "دقيقتين", "دقايق"] as const;
const HOURS = ["ساعة", "ساعتين", "ساعات"] as const;
const DAYS = ["يوم", "يومين", "أيام"] as const;
const yes = (v: boolean) => (v ? "أيوه" : "لأ");
const nothing = "فاضي";

/** «كل يوم ما عدا الجمعة من ٥:٠٠ م لـ ٩:٠٠ م، الكشف ٢٠ دقيقة» */
export function hoursText(hours: ClinicData["hours"]): string {
  return groupHours(hours).map((g) => toArabicDigits(`${daysText(g.days)} من ${timeText(g.from)} لـ ${timeText(g.to)}، الكشف ${count(g.slot, MINUTES)}`)).join(". ") || "من غير مواعيد";
}

type Shown = Record<string, string>;
function compare<T>(tab: string, was: T[], now: T[], key: (item: T) => string, name: (item: T) => string, show: (item: T) => Shown, missing: "kept" | "removed"): Change {
  const old = new Map(was.map((item) => [key(item), item]));
  const found = new Set(now.map(key));
  const change: Change = { tab, added: [], changed: [], removed: [], kept: [] };
  for (const item of now) {
    const before = old.get(key(item));
    if (!before) { change.added.push(name(item)); continue; }
    const [a, b] = [show(before), show(item)];
    const what = Object.keys(b).filter((field) => a[field] !== b[field]).map((field) => ({ field, was: a[field] || nothing, now: b[field] || nothing }));
    if (what.length) change.changed.push({ name: name(before), what });
  }
  change[missing] = was.filter((item) => !found.has(key(item))).map(name);
  return change;
}
function ordered<T>(change: Change, was: T[], now: T[], key: (item: T) => string, name: (item: T) => string): Change {
  const [a, b] = [was.filter((x) => now.some((y) => key(x) === key(y))), now.filter((x) => was.some((y) => key(x) === key(y)))];
  return a.some((x, i) => key(x) !== key(b[i]!)) ? { ...change, order: now.map(name) } : change;
}

/** Every difference between the file and the clinic as it is now. Parts with none are left out. */
export function changesIn(file: FileData, now: ClinicData): Change[] {
  const doctors = COLUMNS.doctors, tests = COLUMNS.tests;
  const names = new Map([...now.specialties, ...(file.specialties ?? [])].map((s) => [s.slug, s.name]));
  const oldNames = new Map(now.specialties.map((s) => [s.slug, s.name]));
  const changes: Change[] = [];

  if (file.clinic) {
    const show = (c: ClinicData["clinic"]): Shown => ({
      [CLINIC_LINES.name.label]: c.name, [CLINIC_LINES.about.label]: c.about ?? "", [CLINIC_LINES.address.label]: c.address ?? "",
      [CLINIC_LINES.map_url.label]: c.map_url ?? "", [CLINIC_LINES.phone.label]: c.phone ?? "", [CLINIC_LINES.days.label]: count(c.days, DAYS),
    });
    changes.push(compare(TABS.clinic, [now.clinic], [file.clinic], () => "clinic", (c) => c.name || "العيادة", show, "kept"));
  }
  if (file.specialties) {
    changes.push(ordered(compare(TABS.specialties, now.specialties, file.specialties, (s) => s.slug, (s) => s.name,
      (s) => ({ [COLUMNS.specialties.name.head]: s.name, [COLUMNS.specialties.keywords.head]: s.keywords.join("، ") }), "kept"),
    now.specialties, file.specialties, (s) => s.slug, (s) => s.name));
  }
  if (file.doctors) {
    const show = (d: ClinicData["doctors"][number], specialty: Map<string, string>): Shown => ({
      [doctors.name.head]: d.name, [doctors.title.head]: d.title, [doctors.specialty.head]: specialty.get(d.specialty) ?? "", [doctors.bio.head]: d.bio,
      [doctors.fee.head]: priceText(d.fee), [doctors.follow_up_fee.head]: d.follow_up_fee === null ? "زي الكشف" : priceText(d.follow_up_fee), [doctors.active.head]: yes(d.active),
    });
    // A specialty that only changed its name is not a change to each of its doctors.
    changes.push(ordered(compare(TABS.doctors, now.doctors, file.doctors, (d) => d.id, (d) => d.name,
      (d) => show(d, now.doctors.some((x) => x.id === d.id && x.specialty === d.specialty) ? oldNames : names), "kept"),
    now.doctors, file.doctors, (d) => d.id, (d) => d.name));
  }
  if (file.hours) {
    const all = file.doctors ? [...file.doctors, ...now.doctors.filter((d) => !file.doctors!.some((x) => x.id === d.id))] : now.doctors;
    const of = (list: ClinicData["hours"]) => all.map((d) => ({ id: d.id, name: d.name, hours: list.filter((h) => h.doctor === d.id) })).filter((d) => d.hours.length);
    // A doctor whose own line was taken out keeps the hours they have.
    const stay = file.doctors ? now.hours.filter((h) => !file.doctors!.some((d) => d.id === h.doctor) && !file.hours!.some((x) => x.doctor === h.doctor)) : [];
    const c = compare(TABS.hours, of(now.hours), of([...file.hours, ...stay]), (d) => d.id, (d) => d.name, (d) => ({ [TABS.hours]: hoursText(d.hours) }), "removed");
    const text = new Map(of(file.hours).map((d) => [d.name, hoursText(d.hours)]));
    changes.push({ ...c, added: c.added.map((name) => `${name}: ${text.get(name)}`) });
  }
  if (file.services) {
    changes.push(compare(TABS.services, now.services, file.services, (s) => s.name, (s) => s.name, (s) => ({
      [COLUMNS.services.price.head]: s.price === null ? "من غير سعر" : priceText(s.price), [COLUMNS.services.description.head]: s.description ?? "",
    }), "removed"));
  }
  if (file.tests) {
    changes.push(compare(TABS.tests, now.tests, file.tests, (t) => t.code, (t) => `${t.name} (${t.code})`, (t) => ({
      [tests.name.head]: t.name, [tests.price.head]: priceText(t.price), [tests.prep.head]: t.prep ?? "", [tests.hours.head]: count(t.hours, HOURS),
      [tests.sensitive.head]: yes(t.sensitive), [tests.active.head]: yes(t.active),
      [TABS.fields]: t.fields.map((f) => [f.label, f.unit, f.range].filter(Boolean).join(" ")).join("، "),
    }), "kept"));
  }
  if (file.faqs) {
    changes.push(compare(TABS.faqs, now.faqs, file.faqs, (f) => f.question, (f) => f.question, (f) => ({ [COLUMNS.faqs.answer.head]: f.answer }), "removed"));
  }
  return changes.filter((c) => c.added.length || c.changed.length || c.removed.length || c.kept.length || c.order);
}

export const nothingToSave = (changes: Change[]) => changes.every((c) => !c.added.length && !c.changed.length && !c.removed.length && !c.order);
