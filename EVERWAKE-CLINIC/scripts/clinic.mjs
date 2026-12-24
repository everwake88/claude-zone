// Opens a new clinic: its page and its owner's account. Everything else (doctors, hours, prices, tests)
// the owner fills in from الإعدادات ← بيانات العيادة.
//
//   npm run clinic -- --slug shifa --name "مركز الشفا" --owner "د. سمير عادل" --email owner@shifa.example
//
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. The one-time password is made up here,
// printed once and never saved.
import { randomInt } from "node:crypto";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

const stop = (why) => { console.error(why); process.exit(1); };
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
if (!url || !key) stop("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
const text = { type: "string" };
const { slug, name, owner, email } = parseArgs({ options: { slug: text, name: text, owner: text, email: text } }).values;
if (!slug || !name?.trim() || !owner?.trim() || !email) stop('Needs --slug, --name, --owner and --email. Example:\n  npm run clinic -- --slug shifa --name "مركز الشفا" --owner "د. سمير عادل" --email owner@shifa.example');
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) stop("--slug is the clinic's name in its link: small English letters, digits and dashes, such as shifa.");
if (!/^\S+@\S+\.\S+$/.test(email)) stop("--email is not an email address.");

const db = createClient(url, key, { auth: { persistSession: false } });
const { data: clinic, error } = await db.from("clinics").insert({ slug, name: name.trim() }).select("id").single();
if (error) stop(error.code === "23505" ? `A clinic called ${slug} is already there. Nothing was changed.` : error.message);

// The clinic without its owner is of no use to anyone: if the account fails, both go.
const undo = async (why, user) => {
  if (user) await db.auth.admin.deleteUser(user);
  await db.from("clinics").delete().eq("id", clinic.id);
  stop(`${why} Nothing was changed.`);
};
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const password = [0, 1, 2].map(() => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("")).join("-");
const { data: made, error: refused } = await db.auth.admin.createUser({ email, password, email_confirm: true });
if (refused) await undo(refused.code === "email_exists" ? "That email already has an account." : refused.message);
const { error: unattached } = await db.rpc("attach_staff", { p_user: made.user.id, p_clinic: clinic.id, p_role: "owner", p_name: owner.trim(), p_phone: null, p_doctor: null });
if (unattached) await undo(unattached.message, made.user.id);

console.log(`\n${name.trim()} is open.\n`);
console.table([{ page: `/c/${slug}`, "owner signs in at": "/desk", email, "one-time password": password }]);
console.log("The password works once: the owner picks their own at the first sign-in. Then: الإعدادات ← بيانات العيادة, download the file, fill it in, upload it.");
