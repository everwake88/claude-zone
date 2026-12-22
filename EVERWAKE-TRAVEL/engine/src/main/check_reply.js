// =====================================================================
// EVERWAKE TRAVEL — Main · NODE: Check Reply
// The agent's words are hers: style is never policed here. Only hard truth,
// the same for every agency:
//   · an amount of money that no tool, offer or booking gave
//   · a percentage nobody gave
//   · "your booking is confirmed" while no booking of theirs is
//   · "I have booked / registered it" when book_offer did not run
//   · "we received your payment" when nothing was received
//   · a link that is not one of ours, a ref (H3), a tool's name or an id
// A broken rule goes back to her once, with what was wrong. If it is still
// there, only the lines that break it are dropped; if nothing is left she
// says "one moment" and a person is called to the chat.
// Added without asking: the link of an offer or a booking just made, when
// she forgot it (an offer is "sent" only when its link is).
// =====================================================================
// @include shared/basics.js

const st = $input.first().json;
const loop = obj(st.agent_loop);
const ctx = row($('Load Turn Context').first().json);
const western = (s) => String(s == null ? '' : s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٬/g, ',').replace(/٫/g, '.');

// ---- right for a chat window ------------------------------------------------------------------
const tidy = (t) => str(t)
  .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1: $2')
  .replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/__(.+?)__/g, '_$1_').replace(/^#{1,6}\s+/gm, '')
  .replace(/^\s*\|?[\s:|-]{5,}\|?\s*$/gm, '')
  .replace(/^\s*\|.*\|\s*$/gm, l => l.replace(/^\s*\|\s*|\s*\|\s*$/g, '').split(/\s*\|\s*/).join(' — '))
  .replace(/[\u064E-\u0650\u0652]/g, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
let text = tidy(st.text);

// ---- what is true ---------------------------------------------------------------------------------
const outputs = arr(loop.outputs);
const customerSaid = arr(ctx.history).filter(m => m.who === 'customer' || m.who === 'staff').map(m => str(m.text)).join('\n');
const known = western(JSON.stringify([ctx.trip, ctx.offers, ctx.bookings, ctx.refs, ctx.team, ctx.agency, ctx.payment_methods, ctx.customer, outputs]) + '\n' + customerSaid
  + '\n' + arr(ctx.history).filter(m => m.who !== 'customer').map(m => str(m.text)).join('\n'));
const nums = new Set((known.match(/\d[\d,]*(?:\.\d+)?/g) || []).map(x => Number(x.replace(/,/g, ''))).filter(Number.isFinite));
const near = (n, set) => set.has(n) || [...set].some(v => Math.abs(v - n) < 1);

// shares of a figure we have: for each person, each couple, each night; and what is left after the deposit
const shares = new Set([1]);
(function parties(o) {
  if (Array.isArray(o)) return o.forEach(parties);
  if (!o || typeof o !== 'object') return;
  const ad = num(o.adults), ch = Array.isArray(o.child_ages) ? o.child_ages.length : 0, ni = num(o.nights);
  for (const p of [ad, ad + ch]) if (p > 0) { shares.add(p); if (ni > 0) shares.add(p * ni); }
  if (ni > 0) shares.add(ni);
  if (num(o.rooms) > 0) shares.add(num(o.rooms));
  Object.values(o).forEach(parties);
})([ctx.trip, outputs, arr(loop.tools)]);
const totals = [];
(function sums(o) {
  if (Array.isArray(o)) return o.forEach(sums);
  if (!o || typeof o !== 'object') return;
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'number' && /total|price|deposit|balance|paid|discount|due|needed|per_|was|from|cheapest|before/.test(k)) totals.push(v);
    else sums(v);
  }
})([ctx.offers, ctx.bookings, outputs]);
const derived = new Set();
for (const t of totals) for (const s of shares) derived.add(t / s);
const gaps = new Set();
for (const a of totals.slice(0, 80)) for (const b of totals.slice(0, 80)) if (a > b) gaps.add(a - b);

const CUR = '(?:USD|EUR|GBP|SAR|AED|EGP|TRY|KWD|QAR|LE|US\\$|\\$|€|£|dollars?|euros?|pounds?|riyals?|dirhams?|دولار(?:ات)?|يورو|جنيه(?:ات)?|ريال(?:ات)?|درهم|دراهم|دينار|ليرة|ج\\.م)';
const NUM = '(\\d[\\d,]*(?:\\.\\d+)?)\\s*(ألف|الف|آلاف|الاف|k\\b)?';
const money = (line) => {
  const s = western(line).replace(/https?:\/\/\S+/g, ' '), found = [];
  for (const re of [new RegExp(NUM + '\\s*' + CUR, 'gi'), new RegExp(CUR + '\\s*' + NUM, 'gi')])
    for (const m of s.matchAll(re)) found.push(Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1));
  return found.filter(Number.isFinite);
};
const DIFF = /(فرق|الفارق|أقل|اقل|أوفر|اوفر|توفير|زيادة|أغلى|المتبقي|الباقي|باقي|less|more|differen|cheaper|save|saving|remaining|balance|left)/i;

const bookings = arr(ctx.bookings);
const anyConfirmed = bookings.some(b => ['confirmed', 'travelling', 'completed'].includes(str(b.status)));
const bookedNow = outputs.some(o => o.name === 'book_offer' && obj(o.output).ok === true);
const paid = bookings.some(b => num(obj(b.money).paid) > 0);
const BOOKED = /(تم|اتم)\s*تأكيد\s*(ال)?(حجز|رحل)|(الحجز|حجزك|حجز حضرتك|حجزكم|الرحلة|رحلتك|رحلة حضرتك)\s*(اتأكد|اتأكدت|مؤكد|مؤكدة|متأكد)(?![\u0600-\u06FF])|(booking|reservation|trip)\s+(is|has been|was|are)\s+(now\s+)?confirmed|you'?re\s+(all\s+)?(booked|confirmed)/i;
const TAKEN = /(سجلت|سجلنا|اتسجل|تم\s*تسجيل|تم\s*استلام|بعت|بعتنا|استلمنا)\s*(لحضرتك\s*)?(طلب\s*)?(ال)?حجز|(حجزت|حجزنا)(لك|لكم)?\s|تم\s*الحجز|(booking request|booking)\s+(has been|is|was)\s+(received|registered|made|placed)|i('ve| have)\s+(just\s+)?booked/i;
const PAID = /(تم|اتم)\s*(استلام\s*)?(الدفع|الدفعة|العربون|المقدم|التحويل|المبلغ)|(استلمنا|وصلنا)\s*(الدفع|الدفعة|العربون|المقدم|التحويل|المبلغ|فلوس)|payment\s+(received|confirmed|went through)|received\s+your\s+(payment|transfer|deposit)/i;
const NOT_YET = /(?<!\p{L})(مش|لسه|لما|لو|عشان|علشان|بعد|أول|اول|قبل|حتى|not|once|until|will|when|after|if|before|yet|as soon as)(?!\p{L})|(?<!\p{L})(هيت|هيأ|هن|يتأكد|بيتأكد|للتأكيد|لتأكيد|هنبلغ)|n't|\?|؟/iu;
const TOOLNAMES = new RegExp('\\b(' + "__AGENT_TOOLS__".map(t => t.name).join('|') + '|to_confirm|still_unknown)\\b');
const refs = new Set((JSON.stringify([ctx.refs, outputs]).match(/\b[HFPS]\d{1,3}\b/g) || []));

function problems(line) {
  const p = [];
  for (const n of money(line)) {
    if (n < 5 || near(n, nums) || near(n, derived) || (DIFF.test(line) && near(n, gaps))) continue;
    p.push(`the amount ${n.toLocaleString('en-US')} is not in any tool answer, offer or booking. Give only amounts you were given; for a combined total, build_offer and use its total.`);
  }
  for (const m of western(line).matchAll(/(\d+(?:\.\d+)?)\s*[%٪]/g)) if (!nums.has(Number(m[1])) && Number(m[1]) !== 100) p.push(`the percentage ${m[1]}% was not given by any tool.`);
  if (BOOKED.test(line) && !anyConfirmed && !NOT_YET.test(line)) p.push('it says the booking is confirmed, and none of their bookings is. Say it is a request the team is checking.');
  if (TAKEN.test(line) && !bookedNow && !bookings.length && !NOT_YET.test(line)) p.push('it says a booking was made or registered, but book_offer did not succeed in this chat.');
  if (PAID.test(line) && !paid && !NOT_YET.test(line)) p.push('it says a payment was received, and none is recorded. Say the team will check it.');
  for (const u of line.match(/https?:\/\/[^\s)»>\]]+/g) || []) if (!known.includes(western(u.replace(/[.,،؛:]+$/, '')))) p.push(`the link ${u} is not one you were given.`);
  if (TOOLNAMES.test(line) || /\b[0-9a-f]{8}-[0-9a-f]{4}-/.test(line)) p.push('it shows an internal name or id.');
  for (const r of line.match(/\b[HFPS]\d{1,3}\b/g) || []) if (refs.has(r)) p.push(`it shows the internal ref ${r}: name the option instead.`);
  return p;
}
const violations = [...new Set(text.split('\n').flatMap(problems))];
if (text.length > 3500) violations.push('it is far too long for a chat: keep what they need to decide.');

// ---- back to her, once -------------------------------------------------------------------------------
if (text && violations.length && num(loop.repairs) < 1 && num(loop.round) < 9) {
  return [{ json: { next: 'again', agent_loop: { ...loop, repairs: num(loop.repairs) + 1, found: violations,
    input: arr(loop.input).concat([{ role: 'developer', content: [{ type: 'input_text', text: 'NOT SENT. The customer has not seen that reply. What is wrong in it:\n- ' + violations.join('\n- ') + '\nUse a tool if you need the right figure, then write the whole reply again, without mentioning this note.' }] }]) } } }];
}

// ---- what may go out ------------------------------------------------------------------------------------
let dropped = false;
if (violations.length) {
  const kept = text.split('\n').filter(l => !problems(l).length).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  dropped = kept !== text;
  text = kept.length > 3500 ? kept.slice(0, 3500).replace(/\s+\S*$/, '') + ' …' : kept;
  if (text.replace(/[^\p{L}]/gu, '').length < 12) text = '';
}
const english = !/[\u0621-\u064A]/.test(arr(ctx.history).filter(m => m.who === 'customer').slice(-2).map(m => str(m.text).replace(/\[[^\]«]*\]/g, '')).join(' ')) && /[a-z]{2}/i.test(customerSaid);
const fallback = !text;
if (fallback) text = english ? 'One moment please, I am checking this with a colleague and will come back to you here.' : 'لحظة من فضل حضرتك، بنراجع التفاصيل مع زميل من الفريق وهيكون الرد هنا.';
else for (const o of outputs) {
  const link = o.name === 'build_offer' ? str(obj(o.output).link) : o.name === 'book_offer' && obj(o.output).ok ? str(obj(o.output).trip_page) : '';
  // only the last version of an offer is worth a link
  const last = o.name !== 'build_offer' || o === outputs.filter(x => x.name === 'build_offer' && obj(x.output).link).pop();
  if (link && last && !text.includes(link)) text += (o.name === 'build_offer' ? (english ? '\n\nThe full offer: ' : '\n\nتفاصيل العرض: ') : (english ? '\n\nYour trip page: ' : '\n\nصفحة الرحلة: ')) + link;
}
return [{ json: {
  next: 'send', text, fallback, violations: [...new Set(arr(loop.found).concat(violations))], repaired: num(loop.repairs) > 0, dropped,
  error: st.error || (fallback ? 'no answer that could be sent safely' : null), rounds: num(loop.round), tools: arr(loop.tools), ai: arr(loop.ai)
} }];
