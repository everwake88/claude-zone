#!/usr/bin/env node
// Gives the demo agency something to look at in Documents and Payments: a specimen passport for every one still waiting to be
// checked, and a specimen transfer receipt. Drawn from the demo's own records, so names, numbers and dates agree with the screen.
// Only for the demo database, after database/seed/demo.sql:
//   DATABASE_URL=postgres://… npm run demo-papers
import { createHash } from 'node:crypto'; import { createRequire } from 'node:module';
import pg from 'pg';
const { ImageResponse } = createRequire(import.meta.url)('next/og');
if (!process.env.DATABASE_URL) { console.error('usage: DATABASE_URL=… npm run demo-papers'); process.exit(1); }
const ssl = process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: process.env.DATABASE_SSL !== 'no-verify' };
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl }); await db.connect(); const q = async (s, v) => (await db.query(s, v)).rows;

const box = (style, ...children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children: children.length > 1 ? children : children[0] } });
const col = (style, ...c) => box({ flexDirection: 'column', ...style }, ...c); const field = (label, value) => col({ marginBottom: 20 }, box({ fontSize: 17, color: '#5d6f77' }, label), box({ fontSize: 27, color: '#12262f' }, value));
const draw = async (el, width, height) => Buffer.from(await new ImageResponse(el, { width, height }).arrayBuffer());
const mark = (size, top, left) => box({ position: 'absolute', top, left, fontSize: size, color: 'rgba(171,52,40,0.2)', transform: 'rotate(-18deg)', letterSpacing: 8 }, 'SPECIMEN');

// the two lines at the foot of a passport, with their check digits (ICAO 9303)
const val = (c) => (c === '<' ? 0 : c <= '9' ? Number(c) : c.charCodeAt(0) - 55); const digit = (s) => String([...s].reduce((n, c, i) => n + val(c) * [7, 3, 1][i % 3], 0) % 10);
const yymmdd = (d) => d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10); const show = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
function mrz(t) {
  const n = t.full_name.toUpperCase().split(/\s+/), given = n.slice(0, -1).join('<'), a = `P<UTO${n.at(-1)}<<${given}`.padEnd(44, '<').slice(0, 44);
  const no = t.passport_no.padEnd(9, '<'), b = yymmdd(t.birth_date), x = yymmdd(t.passport_expiry), extra = '<'.repeat(14); const p1 = no + digit(no), p2 = b + digit(b), p3 = x + digit(x), p4 = extra + digit(extra);
  return [a, `${p1}EGY${p2}${t.gender === 'female' || t.gender === 'f' || t.gender === 'F' ? 'F' : 'M'}${p3}${p4}${digit(p1 + p2 + p3 + p4)}`];
}
const codeLine = (s) => box({}, ...[...s].map((c) => box({ width: 21.4, justifyContent: 'center', fontSize: 27, color: '#12262f' }, c)));
const passport = (t) => draw(col({ width: '100%', height: '100%', backgroundColor: '#e9f0ee', position: 'relative' },
  box({ justifyContent: 'space-between', padding: '26px 36px', backgroundColor: '#cfdedd', fontSize: 25, color: '#12262f' }, box({}, 'Passport'), box({}, 'Specimen, not a travel document')),
  box({ padding: '34px 36px 0', flex: 1 },
    col({ width: 232, height: 300, backgroundColor: '#c3d1d1', alignItems: 'center', justifyContent: 'flex-end', marginRight: 44, overflow: 'hidden' }, box({ width: 104, height: 118, borderRadius: 60, backgroundColor: '#8fa3a6', marginBottom: 12 }), box({ width: 196, height: 100, borderTopLeftRadius: 98, borderTopRightRadius: 98, backgroundColor: '#8fa3a6' })),
    col({ flex: 1 }, field('Name', t.full_name), box({}, col({ width: 300 }, field('Passport number', t.passport_no), field('Date of birth', show(t.birth_date))), col({}, field('Nationality', 'Egypt'), field('Date of expiry', show(t.passport_expiry)))))),
  col({ backgroundColor: '#f7faf9', padding: '22px 28px 26px' }, ...mrz(t).map(codeLine)), mark(120, 230, 190)), 1000, 640);
const receipt = (p) => draw(col({ width: '100%', height: '100%', backgroundColor: '#ffffff', padding: 48, position: 'relative' },
  box({ fontSize: 26, color: '#5d6f77' }, 'Transfer sent'), box({ fontSize: 62, color: '#12262f', marginTop: 8, marginBottom: 44 }, `${Number(p.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${p.currency}`),
  field('To', 'Sahab Travel'), field('Reference', p.reference), field('Date', show(p.on)), field('Status', 'Completed'), box({ marginTop: 'auto', fontSize: 20, color: '#5d6f77' }, 'Demo receipt, no money was moved'), mark(92, 330, 40)), 600, 820);

const agency = (await q("select id from travel.agencies where id = md5('sahab:agency')::uuid"))[0]?.id; if (!agency) { console.error('This is not the demo database: Sahab Travel is not in it.'); await db.end(); process.exit(1); }
const keep = async (name, bytes) => (await q("insert into travel.files (agency_id, name, mime, size, sha256, bytes) values ($1, $2, 'image/png', $3, $4, $5) returning id", [agency, name, bytes.length, createHash('sha256').update(bytes).digest('hex'), bytes]))[0].id;
let n = 0;
for (const t of await q(`select d.id, t.full_name, t.passport_no, t.gender, t.birth_date::text, t.passport_expiry::text from travel.documents d join travel.booking_travelers t on t.id = d.traveler_id where d.agency_id = $1 and d.kind = 'passport' and d.status = 'received' and d.file_id is null and t.passport_no <> ''`, [agency])) {
  const file = await keep('passport.png', await passport(t)); n++;
  await q('update travel.documents set file_id = $2, extracted = extracted || $3 where id = $1', [t.id, file, JSON.stringify({ nationality: 'Egypt', birth_date: t.birth_date, expiry_date: t.passport_expiry })]);
}
for (const p of await q(`select id, amount, currency, reference, coalesce(paid_at, now())::date::text as on from travel.payments where agency_id = $1 and status = 'to_check' and proof_file_id is null`, [agency])) { await q('update travel.payments set proof_file_id = $2 where id = $1', [p.id, await keep('receipt.png', await receipt(p))]); n++; }
console.log(`${n} specimen papers drawn`); await db.end();
