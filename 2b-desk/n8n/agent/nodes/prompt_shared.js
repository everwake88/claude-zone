// ---- shared by the two prompt builders: WhatsApp's Build Agent Input and Meta's
// ---- Agent Prompt (the build pastes it on top of each)

// Cairo wall-clock time ("2026-12-07 14:05") or an ISO time, in milliseconds.
function toMillis(at) {
  if (at == null || at === '') return NaN;
  const s = String(at).trim();
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(s)) return Date.parse(s);
  const m = s.match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?/);
  if (!m) return NaN;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const cairo = new Date(asUtc).toLocaleString('en-US', { timeZone: 'Africa/Cairo', hourCycle: 'h23' });
  const back = Date.parse(cairo + ' UTC');
  return asUtc - (back - asUtc);
}

// The chat so far, split for this turn. The customer messages after Ziad's last reply are
// new: the newest `claimed` are this burst; the ones before them were never answered (their
// reply was dropped or failed) and, from the last 30 minutes, are answered with it.
// Everything before is the earlier chat.
function splitHistory(hist, claimed) {
  let tail = 0;
  while (tail < hist.length && hist[hist.length - 1 - tail].role === 'customer') tail++;
  const trailing = hist.slice(hist.length - tail);
  const notAnswered = trailing.slice(0, Math.max(0, trailing.length - claimed));
  const recent = (h) => Date.now() - toMillis(h.at) < 30 * 60000;
  return {
    unanswered: notAnswered.filter(recent),
    earlier: hist.slice(0, hist.length - tail).concat(notAnswered.filter((h) => !recent(h))),
  };
}

// THE CHAT in blocks that read exactly the same next turn, so OpenAI's cache finds them:
// - a block ends just before a "checkpoint" message (about one in four, chosen by the
//   message itself, so it is the same on every turn);
// - while the whole chat fits the 40 messages Load Context reads (`whole`, V8), it always
//   starts at its first message, so the start never moves: up to 40 messages read from
//   the cache cost less than writing the chat to the cache again once;
// - once older messages drop out of those 40, it starts at a "milestone" (about one
//   message in sixteen) and keeps that start until the milestone leaves the last 40
//   messages: the start moves only now and then (in tests, about 4 turns in 5 read the
//   earlier part of the chat from the cache);
// - the newest part (after the last checkpoint) is its own block and grows turn by turn.
function chatBlocks(earlier, lineOf, head, whole) {
  const hash = (s) => { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; };
  const markOf = (h) => hash(String(h.at) + '|' + h.role + '|' + String(h.text));
  const isCheckpoint = (h) => markOf(h) % 4 === 0;
  const isMilestone = (h) => markOf(h) % 16 === 0;
  let shown = earlier;
  if (earlier.length >= 20 && !whole) {
    const milestone = earlier.findIndex((h, i) => i > 0 && isMilestone(h));
    const checkpoint = earlier.findIndex((h, i) => i >= earlier.length - 22 && isCheckpoint(h));
    shown = milestone > 0 && earlier.length - milestone >= 14 ? earlier.slice(milestone)
      : checkpoint >= 0 ? earlier.slice(checkpoint) : earlier.slice(-18);
  }
  const blocks = [[]];
  shown.forEach((h, i) => { if (i > 0 && isCheckpoint(h)) blocks.push([]); blocks[blocks.length - 1].push(lineOf(h)); });
  return {
    chat_blocks: shown.length
      ? blocks.map((lines, i) => (i === 0 ? head + '\n' : '') + lines.join('\n'))
      : [head + '\n(no earlier messages)'],
    history_text: shown.length ? shown.map(lineOf).join('\n') : '(no earlier messages)',
  };
}

// How hard the model thinks this turn. Small talk, thanks and simple logistics ("فين
// الفرع؟", "تمام", "مساء الخير") get low effort; anything about choosing, comparing,
// budget, specs, price, a photo or voice note, or a long message gets medium. Unsure means
// medium. One effort for the whole turn: every round of a turn then reads the same start
// from OpenAI's cache.
const SHOPPING_WORDS = new RegExp([
  'لابتوب', 'لاب توب', 'كمبيوتر', 'جهاز', 'اجهزة', 'أجهزة', 'موبايل', 'تابلت', 'شاش', 'طابع', 'سماع', 'كارت', 'بروسيسور', 'معالج',
  'رام', 'هارد', 'اس اس دي', 'بطاري', 'ميزاني', 'حدود', 'بكام', 'سعر', 'اسعار', 'أسعار', 'رخيص', 'ارخص', 'أرخص', 'غالي', 'غالى',
  'خصم', 'عرض', 'تقسيط', 'قسط', 'اقساط', 'أقساط', 'مقدم', 'ضمان', 'فرق', 'احسن', 'أحسن', 'افضل', 'أفضل', 'ولا ', 'مقارن', 'قارن',
  'رشح', 'ترشيح', 'نصح', 'محتاج', 'عايز', 'عاوز', 'ابغى', 'جيم', 'العاب', 'ألعاب', 'مونتاج', 'تصميم', 'برمج', 'رندر', 'مذاكر',
  'دراس', 'شغل', 'مواصفات', 'سبيك', 'هاخد', 'اشتري', 'أشتري', 'لينك', 'رابط', 'مش عاجب', 'مش حلو',
  'laptop', 'gaming', 'game', 'render', 'design', 'coding', 'price', 'budget', 'compare', 'better', 'spec',
].join('|'), 'i');
const SHOPPING_CODES = /\b(i[3579]|rtx|gtx|ram|gb|tb|ssd|hdd|pc|vs|ryzen|core|intel|amd|nvidia|apple|mac|hp|dell|lenovo|asus|acer|msi)\b/i;
function turnEffort(text, opts) {
  const o = opts || {};
  const t = String(text || '').trim();
  if (o.force) return { effort: 'medium', why: o.force };
  if (!t) return { effort: 'medium', why: 'no text' };
  if (/\[(Photo|Voice note)\b/.test(t)) return { effort: 'medium', why: 'photo or voice note' };
  if (['objection', 'closing'].includes(String(o.stage || ''))) return { effort: 'medium', why: 'stage ' + o.stage };
  if (t.length > 80) return { effort: 'medium', why: 'long message' };
  if (/[0-9٠-٩]/.test(t)) return { effort: 'medium', why: 'numbers' };
  if (SHOPPING_WORDS.test(t) || SHOPPING_CODES.test(t)) return { effort: 'medium', why: 'shopping words' };
  return { effort: 'low', why: 'short message, small talk' };
}

// The product in focus with its main specs from the catalog (fn_product_card), so a
// follow-up question about it needs no product_details call. V7 (fn_focus_cards): one
// line per product, the one in focus first, then the ones shown most recently.
function focusBlock(card) {
  const c = String(card || '').trim();
  if (!c) return [];
  return [
    c.includes('\n') || / \| price: /.test(c)
      ?'<PRODUCT_IN_FOCUS note="the products you talked about last, the one in focus first: main specs, stock, warranty, price and whether it was told">'
      : '<PRODUCT_IN_FOCUS note="the product you are talking about: its main specs and what was already shared">',
    c,
    '</PRODUCT_IN_FOCUS>',
    '',
  ];
}
