import { count, foldArabic, toArabicDigits } from "../arabic";
import { CLINIC_LINES, COLUMNS, DOCTOR_CODE, TABS, WEEK, type ClinicData, type ListTab, type Tab } from "./tabs";
import { hoursIn, minutesOf, pounds, slugFor, timeOf, weekdays, westernText, yesNo } from "./words";
import { readBook, type Cell, type ReadSheet } from "./xlsx";

export type Problem = { tab: string; row?: number; text: string };
/** A part that is not in the file is not here, and stays as it is. */
export type FileData = Partial<ClinicData>;

type Row = { row: number; cells: Partial<Record<string, Cell>> };
const same = (a: string, b: string) => foldArabic(a) === foldArabic(b);
const MINUTES = ["دقيقة", "دقيقتين", "دقايق"] as const;

export function readClinicFile(bytes: Uint8Array, now: ClinicData): { data: FileData; problems: Problem[] } {
  let book: ReadSheet[];
  try {
    book = readBook(bytes);
  } catch {
    return { data: {}, problems: [{ tab: "", text: "ده مش ملف Excel نقدر نقراه. لازم يكون من نوع xlsx." }] };
  }
  const problems: Problem[] = [];
  const sheet = (tab: Tab) => book.find((s) => same(s.name, TABS[tab]));
  const wrong = (tab: Tab, row: number | undefined, text: string) => { problems.push({ tab: TABS[tab], row, text }); };
  if (!(Object.keys(TABS) as Tab[]).some((t) => t !== "read" && sheet(t))) {
    return { data: {}, problems: [{ tab: "", text: "ده مش ملف بيانات العيادة. نزّل الملف من هنا، واكتب فيه من غير ما تغيّر أسامي الصفحات." }] };
  }

  /** The lines of a tab, or null when the file doesn't have it. */
  function lines(tab: ListTab): Row[] | null {
    const found = sheet(tab);
    if (!found) return null;
    const columns = Object.entries(COLUMNS[tab]) as [string, { head: string; hint: string; needed?: boolean }][];
    const headAt = found.rows.findIndex((cells) => cells && columns.filter(([, c]) => cells.some((x) => x && same(x.text, c.head))).length >= 2);
    if (headAt < 0) { wrong(tab, undefined, "سطر العناوين مش موجود. رجّعه زي ما كان في الملف اللي نزّلته."); return []; }
    const at = new Map(columns.map(([key, c]) => [key, found.rows[headAt]!.findIndex((x) => x && same(x.text, c.head))]));
    for (const [key, c] of columns) if (c.needed && at.get(key)! < 0) wrong(tab, headAt + 1, `عمود «${c.head}» مش موجود.`);
    const rows: Row[] = [];
    for (let i = headAt + 1; i < found.rows.length; i++) {
      const cells = Object.fromEntries(columns.map(([key]) => [key, found.rows[i]?.[at.get(key)!]]).filter(([, x]) => x)) as Row["cells"];
      if (!Object.keys(cells).length) continue;
      if (columns.some(([key, c]) => cells[key] && same(cells[key].text, c.hint))) continue; // the line that explains
      rows.push({ row: i + 1, cells });
    }
    return rows;
  }

  /** The words in a cell, or null and a problem when they are missing or too long. */
  function words(tab: ListTab, r: Row, key: string, max: number, needed = false): string | null {
    const { head } = (COLUMNS[tab] as Record<string, { head: string }>)[key]!;
    const text = r.cells[key]?.text.trim() ?? "";
    if (!text) { if (needed) wrong(tab, r.row, `«${head}» فاضي.`); return null; }
    if (text.length > max) { wrong(tab, r.row, `«${head}» طويل. أقصى حاجة ${toArabicDigits(max)} حرف.`); return null; }
    return text;
  }
  /** What a cell means, or `otherwise` when it is empty. */
  function meaning<T, E>(tab: ListTab, r: Row, key: string, read: (cell: Cell) => T | null, how: string, otherwise: E): T | E {
    const { head, needed } = (COLUMNS[tab] as Record<string, { head: string; needed?: boolean }>)[key]!;
    const cell = r.cells[key];
    if (!cell) { if (needed) wrong(tab, r.row, `«${head}» فاضي.`); return otherwise; }
    const value = read(cell);
    if (value === null) { wrong(tab, r.row, `«${head}» مكتوب فيه «${cell.text.slice(0, 40)}». ${how}`); return otherwise; }
    return value;
  }
  const PRICE = "اكتب الرقم بالجنيه بس، زي 300.";
  const YES_NO = "اكتب أيوه أو لأ.";
  const data: FileData = {};

  // ---------------------------------------------------------------- the clinic
  const clinic = sheet("clinic");
  if (clinic) {
    const value = (key: keyof typeof CLINIC_LINES) => {
      const row = clinic.rows.findIndex((cells) => cells?.[0] && same(cells[0].text, CLINIC_LINES[key].label));
      return { row: row + 1 || undefined, cell: clinic.rows[row]?.[1], missing: row < 0 };
    };
    // A line someone deleted is left as it was; one they emptied is emptied.
    const line = (key: "name" | "about" | "address" | "map_url" | "phone", max: number) => {
      const { row, cell, missing } = value(key);
      if (missing) return now.clinic[key];
      const text = cell?.text.trim() || null;
      if (text && text.length > max) wrong("clinic", row, `«${CLINIC_LINES[key].label}» طويل. أقصى حاجة ${toArabicDigits(max)} حرف.`);
      return text;
    };
    const name = line("name", 80);
    if (!name) wrong("clinic", value("name").row, "اسم العيادة فاضي.");
    const map = line("map_url", 500);
    if (map && !/^https:\/\/\S+$/.test(map)) wrong("clinic", value("map_url").row, "لينك الخريطة لازم يبدأ بـ https://. انسخه من «مشاركة» في خرايط جوجل.");
    const days = value("days");
    const open = days.cell ? Number(westernText(days.cell).replace(/\s*(يوم|ايام|أيام)$/, "")) : now.clinic.days;
    if (!Number.isInteger(open) || open < 1 || open > 60) wrong("clinic", days.row, "الحجز مفتوح لكام يوم: اكتب رقم من ١ لـ ٦٠.");
    data.clinic = { name: name ?? "", about: line("about", 200), address: line("address", 200), map_url: map, phone: westernText({ text: line("phone", 40) ?? "" }) || null, days: open };
  }

  // ---------------------------------------------------------------- specialties
  const specialtyRows = lines("specialties");
  if (specialtyRows) {
    const list: ClinicData["specialties"] = [];
    // The links people chose, then the ones already in use; only what is left is made up.
    const taken = [...now.specialties.map((s) => s.slug), ...specialtyRows.map((r) => westernText(r.cells.slug).toLowerCase()).filter(Boolean)];
    for (const r of specialtyRows) {
      const name = words("specialties", r, "name", 60, true);
      if (!name) continue;
      if (list.some((s) => same(s.name, name))) { wrong("specialties", r.row, `«${name}» مكتوب مرتين.`); continue; }
      const typed = westernText(r.cells.slug).toLowerCase();
      if (typed && (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(typed) || typed.length > 40)) {
        wrong("specialties", r.row, `«${typed.slice(0, 40)}» مينفعش في اللينك. حروف إنجليزي وأرقام من غير مسافات، زي cardiology.`);
        continue;
      }
      const slug = typed || now.specialties.find((s) => same(s.name, name))?.slug || slugFor(name, taken);
      if (list.some((s) => s.slug === slug)) { wrong("specialties", r.row, `الاسم في اللينك «${slug}» واخده تخصص تاني.`); continue; }
      taken.push(slug);
      const keywords = [...new Set((words("specialties", r, "keywords", 600) ?? "").split(/[،,;\n]+/).map((k) => k.trim()).filter(Boolean))];
      list.push({ slug, name, keywords });
    }
    data.specialties = list;
  }
  // By the name in the file; failing that, by the one it had until now.
  const specialtyOf = (name: string) => (data.specialties ?? []).find((s) => same(s.name, name))?.slug ?? now.specialties.find((s) => same(s.name, name))?.slug;

  // ---------------------------------------------------------------- doctors
  const doctorRows = lines("doctors");
  if (doctorRows) {
    const list: ClinicData["doctors"] = [];
    const codes = doctorRows.map((r) => westernText(r.cells.id).toLowerCase()).filter(Boolean);
    for (const r of doctorRows) {
      const name = words("doctors", r, "name", 80, true);
      const title = words("doctors", r, "title", 80, true);
      const specialtyName = words("doctors", r, "specialty", 60, true);
      const bio = words("doctors", r, "bio", 500) ?? "";
      const fee = meaning("doctors", r, "fee", pounds, PRICE, 0);
      const follow_up_fee = meaning("doctors", r, "follow_up_fee", pounds, PRICE, null);
      const active = meaning("doctors", r, "active", yesNo, YES_NO, true);
      const code = westernText(r.cells.id).toLowerCase();
      const known = code ? now.doctors.find((d) => d.id.startsWith(code) && code.length >= DOCTOR_CODE) : undefined;
      if (code && !known) { wrong("doctors", r.row, `الكود «${code.slice(0, 40)}» مش عندنا. لو الدكتور جديد امسح الكود.`); continue; }
      const id = known?.id ?? now.doctors.find((d) => name && same(d.name, name) && !codes.includes(d.id.slice(0, DOCTOR_CODE)))?.id ?? crypto.randomUUID();
      const twice = list.find((d) => d.id === id);
      if (twice) { wrong("doctors", r.row, `السطر ده واخد كود ${twice.name}. لو دكتور جديد امسح الكود.`); continue; }
      const specialty = specialtyName && specialtyOf(specialtyName);
      if (specialtyName && !specialty) wrong("doctors", r.row, `«${specialtyName}» مش في صفحة ${TABS.specialties}.`);
      if (!name) continue;
      if (list.some((d) => same(d.name, name))) { wrong("doctors", r.row, `«${name}» مكتوب مرتين. ضيف الاسم التالت عشان نفرّق بينهم.`); continue; }
      list.push({ id, name, title: title ?? "", specialty: specialty ?? "", bio, fee, follow_up_fee, active });
    }
    data.doctors = list;
  }
  const doctors = data.doctors ?? now.doctors;
  const doctorOf = (name: string) => {
    const old = now.doctors.find((d) => same(d.name, name))?.id;
    return doctors.find((d) => same(d.name, name)) ?? doctors.find((d) => d.id === old);
  };

  // ---------------------------------------------------------------- hours
  const hourRows = lines("hours");
  if (hourRows) {
    const list: (ClinicData["hours"][number] & { row: number })[] = [];
    const time = (r: Row, key: "from" | "to") => {
      const cell = r.cells[key];
      if (cell && timeOf(cell, key === "to") === "ask") {
        wrong("hours", r.row, `«${COLUMNS.hours[key].head}» مكتوب فيه «${cell.number === undefined ? cell.text : "وقت"}»: الصبح ولا بالليل؟ اكتبه زي 5:00 م أو 10:00 ص.`);
        return null;
      }
      return meaning("hours", r, key, (c) => timeOf(c, key === "to"), "اكتب الوقت زي 5:00 م.", null);
    };
    for (const r of hourRows) {
      const name = words("hours", r, "doctor", 80, true);
      const days = meaning("hours", r, "days", weekdays, "اكتب الأيام زي: السبت، الاتنين، الأربع. أو: كل يوم ما عدا الجمعة.", null);
      const [from, to] = [time(r, "from"), time(r, "to")];
      const slot = meaning("hours", r, "slot", (c) => { const n = Number(/^(\d{1,3})(\.0+)?(\s*(دقيقه|دقايق|د))?$/.exec(foldArabic(c.text))?.[1]); return n >= 5 && n <= 240 ? n : null; }, "اكتب رقم من ٥ لـ ٢٤٠.", 20);
      if (!name) continue;
      const doctor = doctorOf(name);
      if (!doctor) { wrong("hours", r.row, `«${name}» مش في صفحة ${TABS.doctors}.`); continue; }
      if (!days || !from || !to) continue;
      if (minutesOf(to) <= minutesOf(from)) {
        wrong("hours", r.row, "الوقت اللي بيخلص فيه قبل اللي بيبدأ فيه. لو بيعدي نص الليل اكتبه سطرين: لحد 12 بالليل، واليوم اللي بعده من 12 ص.");
        continue;
      }
      if (minutesOf(to) - minutesOf(from) < slot) { wrong("hours", r.row, `المدة أقل من كشف واحد (${count(slot, MINUTES)}).`); continue; }
      for (const weekday of days) {
        const clash = list.find((h) => h.doctor === doctor.id && h.weekday === weekday && minutesOf(h.from) < minutesOf(to) && minutesOf(from) < minutesOf(h.to));
        if (clash) { wrong("hours", r.row, `${doctor.name} يوم ${WEEK[weekday]}: الوقت ده داخل في سطر ${toArabicDigits(clash.row)}.`); break; }
        list.push({ doctor: doctor.id, weekday, from, to, slot, row: r.row });
      }
    }
    data.hours = list.map(({ doctor, weekday, from, to, slot }) => ({ doctor, weekday, from, to, slot }));
  }

  // ---------------------------------------------------------------- what the assistant answers from
  const serviceRows = lines("services");
  if (serviceRows) {
    data.services = [];
    for (const r of serviceRows) {
      const name = words("services", r, "name", 120, true);
      const description = words("services", r, "description", 500);
      const price = meaning("services", r, "price", pounds, PRICE, null);
      if (!name) continue;
      if (data.services.some((s) => same(s.name, name))) wrong("services", r.row, `«${name}» مكتوبة مرتين.`);
      else data.services.push({ name, description, price });
    }
  }
  const faqRows = lines("faqs");
  if (faqRows) {
    data.faqs = [];
    for (const r of faqRows) {
      const question = words("faqs", r, "question", 300, true);
      const answer = words("faqs", r, "answer", 1500, true);
      if (!question || !answer) continue;
      if (data.faqs.some((f) => same(f.question, question))) wrong("faqs", r.row, "السؤال ده مكتوب مرتين.");
      else data.faqs.push({ question, answer });
    }
  }

  // ---------------------------------------------------------------- the lab
  const testRows = lines("tests");
  if (testRows) {
    data.tests = [];
    for (const r of testRows) {
      const code = words("tests", r, "code", 20, true)?.toUpperCase();
      const name = words("tests", r, "name", 80, true);
      const price = meaning("tests", r, "price", pounds, PRICE, 0);
      const prep = words("tests", r, "prep", 200);
      const hours = meaning("tests", r, "hours", hoursIn, "اكتب عدد الساعات، زي 24.", 24);
      const sensitive = meaning("tests", r, "sensitive", yesNo, YES_NO, false);
      const active = meaning("tests", r, "active", yesNo, YES_NO, true);
      if (code && !/^[A-Z0-9][A-Z0-9 ._+/-]*$/.test(code)) { wrong("tests", r.row, `الكود «${code}» لازم يبقى حروف إنجليزي وأرقام، زي CBC.`); continue; }
      if (name && name.length < 2) { wrong("tests", r.row, "اسم التحليل قصير."); continue; }
      if (!code || !name) continue;
      if (data.tests.some((t) => t.code === code)) { wrong("tests", r.row, `الكود «${code}» مكتوب مرتين.`); continue; }
      data.tests.push({ code, name, price, prep, hours, sensitive, active, fields: now.tests.find((t) => t.code === code)?.fields ?? [] });
    }
  }
  const fieldRows = lines("fields");
  if (fieldRows) {
    const tests = data.tests ?? now.tests.map((t) => ({ ...t }));
    for (const t of tests) t.fields = [];
    for (const r of fieldRows) {
      const wanted = words("fields", r, "test", 80, true);
      const label = words("fields", r, "label", 80) ?? "";
      const unit = words("fields", r, "unit", 30) ?? "";
      const range = words("fields", r, "range", 60) ?? "";
      if (!wanted) continue;
      const test = tests.find((t) => t.code === wanted.toUpperCase()) ?? tests.find((t) => same(t.name, wanted));
      if (!test && now.tests.some((t) => t.code === wanted.toUpperCase())) continue; // its line was taken out, so it stays as it was
      if (!test) { wrong("fields", r.row, `«${wanted}» مش في صفحة ${TABS.tests}.`); continue; }
      if (test.fields.some((f) => same(f.label, label))) {
        wrong("fields", r.row, label ? `«${label}» مكتوب مرتين في ${test.code}.` : `${test.code} ليه أكتر من بند، فلازم كل بند يبقى له اسم.`);
        continue;
      }
      if (test.fields.length === 60) { wrong("fields", r.row, `${test.code} فيه أكتر من ٦٠ بند.`); continue; }
      test.fields.push({ label, unit, range });
    }
    data.tests = tests;
  }
  return { data, problems };
}
