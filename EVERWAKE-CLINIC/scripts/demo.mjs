// Fills the demo clinic: one account per role, and a believable fortnight of bookings.
//
//   npm run demo                 accounts (with one-time passwords) + bookings
//   npm run demo -- --bookings   bookings and conversations only, to freshen them
//
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Passwords are made up here,
// printed once, and never saved: this repo is public. It only ever deletes sample patients'
// bookings and trial conversations (is_demo).
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const clinic = must(await db.from("clinics").select("id, slug, name").eq("slug", "alnoor").single());
const doctors = must(await db.from("doctors").select("id, name, fee, profile_id, specialties(slug)").eq("clinic_id", clinic.id).order("sort"));

// ---------------------------------------------------------------- accounts
if (!process.argv.includes("--bookings")) {
  const domain = process.env.DEMO_EMAIL_DOMAIN ?? "demo.everwake.tech";
  const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
  const password = () => [0, 1, 2].map(() => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("")).join("-");
  const doctor = (name) => doctors.find((d) => d.name === name);
  const people = [
    ["owner", "صاحب العيادة"], ["secretary", "نهى إبراهيم"], ["lab_staff", "مصطفى رجب"], ["lab_doctor", "د. رانيا لطفي"],
    ["doctor", "د. أحمد سامي", "ahmed"], ["doctor", "د. منى خليل", "mona"], ["doctor", "د. كريم فؤاد", "karim"],
  ];
  const made = [];
  for (const [role, name, alias] of people) {
    const linked = role === "doctor" ? doctor(name) : null;
    if (linked?.profile_id) continue;
    const email = `${alias ?? role.replace("_", "-")}@${domain}`;
    const secret = password();
    const { data, error } = await db.auth.admin.createUser({ email, password: secret, email_confirm: true });
    if (error?.code === "email_exists") continue;
    if (error) throw error;
    const attached = await db.rpc("attach_staff", {
      p_user: data.user.id, p_clinic: clinic.id, p_role: role, p_name: name, p_phone: null, p_doctor: linked?.id ?? null,
    });
    if (attached.error) { await db.auth.admin.deleteUser(data.user.id); throw new Error(attached.error.message); }
    made.push({ role, email, "one-time password": secret });
  }
  if (made.length) {
    console.log("\nAccounts. Each password works until its first sign-in; copy them now:");
    console.table(made);
  } else console.log("\nAll demo accounts already exist. A lost password: «نسيت كلمة السر», or a new one from الحسابات.");
}

// ---------------------------------------------------------------- bookings
const demoPatients = must(await db.from("patients").select("id").eq("clinic_id", clinic.id).eq("is_demo", true)).map((p) => p.id);
// By the hundred: the ids travel in the address of the request, which has a limit.
for (let i = 0; i < demoPatients.length; i += 100) {
  const some = demoPatients.slice(i, i + 100);
  must(await db.from("waitlist_entries").delete().in("patient_id", some));
  must(await db.from("appointments").delete().in("patient_id", some));
}

const NAMES = [
  ["محمد عبد الرحمن", 52, "بنهج لما بطلع السلم من أسبوعين."], ["سعاد حسين", 61, "الضغط بيعلى بالليل."], ["مروة السيد", 34],
  ["إبراهيم الشافعي", 58, "عايز أتابع بعد الدعامة."], ["ليلى محمد", 6, "كحة بقالها أسبوع."], ["هاني جرجس", 45], ["نادية فتحي", 49, "خفقان مع القهوة."],
  ["عمرو صلاح", 29], ["فاطمة الزهراء علي", 38, "دوخة أول ما بقوم."], ["سيد عبد الله", 66], ["دينا مجدي", 31], ["يوسف طارق", 3, "سخونية بتروح وتيجي."],
  ["كمال الدين محمود", 71, "ورم بسيط في الرجلين."], ["رضوى أشرف", 27], ["ماجد نبيل", 41, "وجع في الركبة مع السلم."], ["أمينة رزق", 55],
];
const SOURCES = ["qr", "qr", "instagram", "whatsapp", "facebook", "desk", "qr", "instagram"];

// ---------------------------------------------------------------- the line, right now
// Written straight in rather than booked: it has to be moving whatever the hour, also when the
// clinic is closed. Run again with --bookings to bring it back to now.
const MINUTE = 60_000;
const clock = Math.round(Date.now() / (5 * MINUTE)) * 5 * MINUTE;
const time = (minutes) => new Date(clock + minutes * MINUTE).toISOString();
let inLine = 0;
/** @param people [name, booked at, status, arrived, went in, came out], in minutes from now */
async function line(doctor, people) {
  for (const [name, at, status, arrived = null, called = null, finished = null] of people) {
    inLine++;
    const patient = must(await db.from("patients").upsert({
      clinic_id: clinic.id, name, name_key: name, phone: `+20100000980${String(inLine).padStart(2, "0")}`, birth_year: 1950 + inLine * 3, consent_at: time(-4000), is_demo: true,
    }, { onConflict: "clinic_id,phone,name_key" }).select("id").single());
    const { id } = must(await db.from("appointments").insert({
      clinic_id: clinic.id, doctor_id: doctor.id, patient_id: patient.id, starts_at: time(at), ends_at: time(at + 15), status, fee: doctor.fee,
      source: ["qr", "desk", "whatsapp", "instagram"][inLine % 4], created_at: time(-3000), confirmed_at: status === "booked" ? null : time(-2900),
      arrived_at: arrived === null ? null : time(arrived), called_at: called === null ? null : time(called), finished_at: finished === null ? null : time(finished),
    }).select("id").single());
    must(await db.from("appointment_tokens").insert({ appointment_id: id, clinic_id: clinic.id, token: randomBytes(18).toString("base64url") }));
  }
}
const named = (name) => doctors.find((d) => d.name === name);
if (named("د. أحمد سامي")) {
  await line(named("د. أحمد سامي"), [
    ["عزت فهمي", -130, "done", -140, -128, -115], ["سامية عوض", -115, "done", -120, -115, -104], ["رمضان بدوي", -100, "done", -110, -104, -90],
    ["هدى المصري", -85, "done", -90, -90, -77], ["جورج عزيز", -70, "done", -80, -77, -64], ["نجلاء فؤاد", -55, "confirmed"],
    ["شريف حمدي", -40, "done", -50, -36, -24], ["عبد العزيز منصور", -25, "in_consultation", -45, -7], ["كوثر إبراهيم", -10, "arrived", -28],
    ["أشرف زكي", 5, "arrived", -12], ["إيمان صبري", 20, "confirmed"], ["مدحت الجندي", 35, "confirmed"], ["وفاء عبد الحليم", 50, "booked"],
  ]);
}
if (named("د. منى خليل")) {
  await line(named("د. منى خليل"), [["آدم حسام", 10, "arrived", -5], ["جنى وائل", 25, "confirmed"], ["زين الدين عمر", 40, "confirmed"]]);
}

const home = must(await db.rpc("booking_clinic", { p_slug: clinic.slug }));
let made = 0, turn = 0, full = null;
for (const specialty of home.specialties) {
  const first = must(await db.rpc("booking_day", { p_slug: clinic.slug, p_specialty: specialty.slug }));
  const days = first.days.filter((d) => d.total > 0).slice(0, 9);
  for (const [n, { date }] of days.entries()) {
    const day = must(await db.rpc("booking_day", { p_slug: clinic.slug, p_specialty: specialty.slug, p_date: date }));
    // Fuller today, thinner further out, like a real calendar.
    const share = Math.max(0.12, 0.62 - n * 0.09);
    for (const doctor of day.doctors) {
      // One doctor is fully booked on their next day, so there is something to wait for.
      const packed = !full && n > 0 && doctor.slots.length > 0;
      if (packed) full = { doctor, date };
      for (const slot of doctor.slots.filter((s) => s.free)) {
        turn++;
        if (!packed && (turn * 37) % 100 >= share * 100) continue;
        const [name, age, complaint = null] = NAMES[(turn * 7) % NAMES.length];
        // Plainly made up, and these patients are marked is_demo: never messaged, no call button.
        const phone = `+2010000${String(turn % 1000).padStart(5, "0")}`;
        const booked = must(await db.rpc("book_appointment", {
          p_slug: clinic.slug, p_doctor: doctor.id, p_at: slot.at, p_name: name, p_phone: phone, p_age: age, p_complaint: complaint,
          p_consent: true, p_source: SOURCES[turn % SOURCES.length], p_request: randomUUID(), p_ip_hash: null, p_demo: true,
        }));
        if (!booked.ok) continue;
        made++;
        // Booked days ago, as most are, so today's and tomorrow's reminders are due.
        const ago = Date.now() - (1 + (turn % 5)) * 86_400_000 - (turn % 600) * 60_000;
        must(await db.from("appointments").update({ created_at: new Date(ago).toISOString() }).eq("id", booked.id));
        const soon = n < 2;
        if (soon ? turn % 6 !== 0 : turn % 2 === 0) {
          must(await db.from("appointments").update({ status: "confirmed", confirmed_at: new Date().toISOString() }).eq("id", booked.id));
        } else if (turn % 9 === 0 && !packed) {
          must(await db.from("appointments").update({ status: "cancelled", cancelled_at: new Date().toISOString() }).eq("id", booked.id));
        }
      }
    }
  }
}
let waiting = 0;
if (full) {
  const people = [["شيماء عادل", 33, "any"], ["عبد الحميد مراد", 64, "any"], ["نرمين حسن", 42, "evening"], ["طارق السعيد", 50, "any"]];
  for (const [i, [name, age, preference]] of people.entries()) {
    const joined = must(await db.rpc("join_waitlist", {
      p_slug: clinic.slug, p_doctor: full.doctor.id, p_from: full.date, p_to: full.date, p_preference: preference,
      p_name: name, p_phone: `+2010000990${10 + i}`, p_age: age, p_consent: true, p_source: SOURCES[i], p_ip_hash: null, p_demo: true,
    }));
    if (joined.ok) waiting++;
  }
  console.log(`\n${waiting} people waiting for ${full.doctor.name} on ${full.date}. Cancel a booking that day and it is offered to them.`);
}

// ---------------------------------------------------------------- conversations
must(await db.from("conversations").delete().eq("clinic_id", clinic.id).eq("is_demo", true));
const secretary = must(await db.from("profiles").select("id").eq("clinic_id", clinic.id).eq("role", "secretary").limit(1))[0]?.id ?? null;
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const PATIENT = "patient", BOT = "bot", STAFF = "staff";

/** @param lines [who, minutes ago, text, kind?], oldest first */
async function chat({ channel, name, phone = null, tags = [], mode = "human", reason = null, note = null, mine = false, lines }) {
  const last = lines.at(-1), patient = lines.findLast((l) => l[0] === PATIENT);
  const answered = lines.findLastIndex((l) => l[0] === STAFF || (l[0] === BOT && mode === "bot"));
  const open = lines.slice(answered + 1).filter((l) => l[0] === PATIENT);
  const waiting = mode === "human" && open.length > 0;
  const { id } = must(await db.from("conversations").insert({
    clinic_id: clinic.id, channel, external_thread_id: `trial:${randomUUID()}`, name, phone, tags, mode, is_demo: true,
    handover_reason: reason, handover_note: note, handed_over_at: reason && ago(open[0]?.[1] ?? last[1]), assigned_to: mine ? secretary : null,
    unread_count: waiting ? open.length : 0, waiting_since: waiting ? ago(open[0][1]) : null, last_patient_at: ago(patient[1]),
    last_message_at: ago(last[1]), preview: (last[2] ?? "").slice(0, 160), preview_author: last[0],
  }).select("id").single());
  must(await db.from("messages").insert(lines.map(([who, minutes, body, kind], i) => ({
    clinic_id: clinic.id, conversation_id: id, direction: who === PATIENT ? "in" : "out", author: who, body, media: kind ? { type: kind } : null,
    staff_id: who === STAFF ? secretary : null, status: who === PATIENT ? "received" : "mock",
    created_at: new Date(Date.now() - minutes * 60_000 + i * 1000).toISOString(),
  }))));
  return id;
}

const digits = (n) => new Intl.NumberFormat("ar-EG-u-nu-arab", { useGrouping: false }).format(n);
const heart = doctors.find((d) => d.specialties.slug === "cardiology") ?? doctors[0];
const sugar = must(await db.from("lab_tests").select("name, price, prep_instructions, turnaround_hours").eq("clinic_id", clinic.id).eq("code", "FBS").single());
const hello = `أهلًا بيك في ${clinic.name}، معاك المساعد الآلي.\n`;
await chat({
  channel: "whatsapp", name: "عادل منصور", phone: "+201000099021", tags: ["from_assistant", "complaint"], reason: "complaint",
  note: "استنى ساعة ونص امبارح عن ميعاده وعايز حد من الإدارة يكلمه.",
  lines: [
    [PATIENT, 14, "امبارح كان عندي ميعاد الساعة ٦ ودخلت ٧ ونص، ومحدش اعتذر حتى"],
    [BOT, 13, `${hello}حقك علينا. وصّلت كلامك للعيادة، وحد منهم هيرد عليك هنا بنفسه.`],
    [PATIENT, 12, "مستني حد يكلمني"],
  ],
});
await chat({
  channel: "instagram", name: "هبة سالم", tags: ["question", "from_assistant"], reason: "medical", note: "بتسأل تكمّل دوا الضغط ولا توقفه بعد ما الضغط نزل.",
  lines: [
    [PATIENT, 41, "الكشف عند دكتور القلب بكام؟"],
    [BOT, 40, `${hello}الكشف مع ${heart.name} ${digits(heart.fee)} جنيه. تحبي أشوفلك أقرب ميعاد؟`],
    [PATIENT, 33, "ماشي بس الأول، الضغط عندي نزل ١١/٧ أوقف الدوا؟"],
    [BOT, 33, "سؤالك ده لازم يرد عليه حد من العيادة مش أنا، فوصّلته لهم وهيردوا عليك هنا. لو تعبان أوي دلوقتي، كلم الإسعاف ١٢٣."],
  ],
});
await chat({
  channel: "messenger", name: "Mostafa Abd El-Rahman", tags: ["lab"], mode: "bot",
  lines: [
    [PATIENT, 95, "بكام تحليل السكر الصايم ومحتاج أصوم قد ايه"],
    [BOT, 94, `${hello}${sugar.name}: ${digits(sugar.price)} جنيه. ${sugar.prep_instructions} النتيجة بعد ${digits(sugar.turnaround_hours)} ساعات.`],
    [PATIENT, 92, "تمام شكرا"], [BOT, 92, "العفو، تحت أمرك في أي وقت."],
  ],
});
await chat({
  channel: "whatsapp", name: "سناء فهمي", phone: "+201000099022", tags: ["question", "from_assistant"], mode: "closed",
  lines: [
    [PATIENT, 1500, "بتتعاملوا مع شركات تأمين؟"],
    [BOT, 1499, `${hello}الإجابة دي مش عندي، فوصّلت سؤالك للعيادة وحد منهم هيرد عليك هنا.`],
    [STAFF, 1480, "مساء الخير، للأسف لسه مش متعاقدين مع شركات تأمين، بس بنديلك فاتورة تقدمها للشركة."], [PATIENT, 1475, "تمام متشكرة جدًا"],
  ],
});
await chat({
  channel: "whatsapp", name: null, phone: "+201000099023", tags: ["from_assistant"], reason: "asked_for_person", note: "عايز يأكد على ميعاد والدته بالتليفون.", mine: true,
  lines: [[PATIENT, 2 * 1440 + 30, "عايز اكلم حد من العيادة بخصوص ميعاد والدتي"], [BOT, 2 * 1440 + 29, `${hello}تمام، بلّغت العيادة وحد منهم هيكمّل معاك هنا.`]],
});
// One the assistant booked by itself, in the clinic's real calendar.
const booker = { channel: "whatsapp", name: "أحمد لطفي", phone: "+201000099024", mode: "bot" };
const at = must(await db.rpc("doctor_openings", { p_clinic: clinic.id, p_doctor: heart.id }))[1]?.times[0];
if (at) {
  const arabic = (o) => new Intl.DateTimeFormat("ar-EG-u-nu-arab", { timeZone: "Africa/Cairo", ...o }).format(new Date(at));
  const when = `${arabic({ weekday: "long", day: "numeric", month: "long" })} الساعة ${arabic({ hour: "numeric", minute: "2-digit" })}`;
  const id = await chat({
    ...booker, tags: ["question"], lines: [
      [PATIENT, 58, "عايز احجز لوالدي عند دكتور قلب"], [BOT, 57, `${hello}أقرب ميعاد مع ${heart.name} ${when}. يناسبكم؟`],
      [PATIENT, 55, "اه تمام"], [BOT, 55, "تمام. اسم الوالد بالكامل وسنه؟"], [PATIENT, 53, "لطفي عبد الحميد ٦٨ سنة"],
      [BOT, 52, `${heart.name}، ${when}، باسم لطفي عبد الحميد، ٦٨ سنة. الدكتور بيستخدم مساعد ذكي يكتب ملاحظات الكشف، والعيادة بتحفظ بياناتك عشان تتابع معاك. أحجز؟`],
      [PATIENT, 50, "احجز"], [BOT, 50, `تم الحجز باسم لطفي عبد الحميد، ${when}. العيادة هتأكد معاكم.`],
    ],
  });
  must(await db.rpc("agent_book", {
    p_conversation: id, p_doctor: heart.id, p_at: at, p_name: "لطفي عبد الحميد", p_phone: booker.phone, p_age: 68, p_complaint: null, p_consent: true, p_request: randomUUID(),
  }));
}
if (inLine) console.log("\nA line that is moving right now in «الدور». Press «دخّل», then see what each patient was told in «المتبعت».");
console.log("\n6 sample conversations in المحادثات. Open one and write as the patient, or press «جرّب المساعد».");
console.log(`\n${made} sample bookings in ${clinic.name}. Booking page: /c/${clinic.slug}`);
