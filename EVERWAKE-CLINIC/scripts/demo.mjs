// Fills the demo clinic: one account per role, and a believable fortnight of bookings.
//
//   npm run demo                 accounts (with one-time passwords) + bookings
//   npm run demo -- --bookings   bookings only, to freshen the calendar
//
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Passwords are made up here,
// printed once, and never saved: this repo is public. It only ever deletes bookings of
// patients it created itself (patients.is_demo).
import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const clinic = must(await db.from("clinics").select("id, slug, name").eq("slug", "alnoor").single());
const doctors = must(await db.from("doctors").select("id, name, profile_id, specialties(slug)").eq("clinic_id", clinic.id).order("sort"));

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
if (demoPatients.length) {
  must(await db.from("waitlist_entries").delete().in("patient_id", demoPatients));
  must(await db.from("appointments").delete().in("patient_id", demoPatients));
}

const NAMES = [
  ["محمد عبد الرحمن", 52, "بنهج لما بطلع السلم من أسبوعين."], ["سعاد حسين", 61, "الضغط بيعلى بالليل."], ["مروة السيد", 34],
  ["إبراهيم الشافعي", 58, "عايز أتابع بعد الدعامة."], ["ليلى محمد", 6, "كحة بقالها أسبوع."], ["هاني جرجس", 45], ["نادية فتحي", 49, "خفقان مع القهوة."],
  ["عمرو صلاح", 29], ["فاطمة الزهراء علي", 38, "دوخة أول ما بقوم."], ["سيد عبد الله", 66], ["دينا مجدي", 31], ["يوسف طارق", 3, "سخونية بتروح وتيجي."],
  ["كمال الدين محمود", 71, "ورم بسيط في الرجلين."], ["رضوى أشرف", 27], ["ماجد نبيل", 41, "وجع في الركبة مع السلم."], ["أمينة رزق", 55],
];
const SOURCES = ["qr", "qr", "instagram", "whatsapp", "facebook", "desk", "qr", "instagram"];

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
console.log(`\n${made} sample bookings in ${clinic.name}. Booking page: /c/${clinic.slug}`);
