/**
 * WhatsApp messages the way Meta wants them. A message the clinic starts must be a template
 * Meta has approved: fixed words, with {{1}}, {{2}}… filled in per patient, and fixed buttons.
 * This file is the only place those words live: the app fills them, and n8n submits them for
 * approval from here. Changing a body means submitting it again under a new name.
 */
export type ReplyAction = "confirm" | "cancel" | "move" | "take" | "skip" | "follow" | "other" | "talk";
type TemplateButton = { text: string; reply: ReplyAction } | { text: string; link: string } | { text: string; copy: true };
/** `ttl`: seconds after which WhatsApp gives up on a phone that is off, for words that go stale. */
type Template = { body: string; example: string[]; buttons: TemplateButton[]; ttl?: number };

export const TEMPLATE_LANGUAGE = "ar_EG";

const REMINDER_BUTTONS: TemplateButton[] = [
  { text: "تأكيد", reply: "confirm" }, { text: "إلغاء", reply: "cancel" }, { text: "تغيير الميعاد", reply: "move" },
];
const BOOKING_LINK = "c/alnoor/b/AbCdEfGhIjKlMnOpQrStUvWx";
const RESULT_LINK = "c/alnoor/r/AbCdEfGhIjKlMnOpQrStUvWx";
const FOLLOW_UP_LINK = "c/alnoor/f/AbCdEfGhIjKlMnOpQrStUvWx";

export const TEMPLATES = {
  booking_received: {
    body: "أهلًا {{1}}، حجزك في {{2}} وصل: {{3}}، {{4}}. هنأكد معاك قريب. لو حبيت تغيّر الميعاد أو تلغيه، كله من صفحة الحجز.",
    example: ["محمد", "مركز النور الطبي", "د. أحمد سامي", "السبت ٢٦ ديسمبر الساعة ٦:٣٠ م"],
    buttons: [{ text: "صفحة الحجز", link: BOOKING_LINK }],
  },
  booking_confirmed: {
    body: "أهلًا {{1}}، ميعادك في {{2}} اتأكد: {{3}}، {{4}}. مستنيينك. العنوان وكل التفاصيل في صفحة الحجز.",
    example: ["محمد", "مركز النور الطبي", "د. أحمد سامي", "السبت ٢٦ ديسمبر الساعة ٦:٣٠ م"],
    buttons: [{ text: "صفحة الحجز", link: BOOKING_LINK }],
  },
  booking_moved: {
    body: "أهلًا {{1}}، ميعادك اتغيّر. الميعاد الجديد مع {{2}}: {{3}}. مستنيينك فيه، والميعاد القديم اتلغى.",
    example: ["محمد", "د. أحمد سامي", "الأحد ٢٧ ديسمبر الساعة ٧:٠٠ م"],
    buttons: [{ text: "صفحة الحجز", link: BOOKING_LINK }],
  },
  booking_cancelled: {
    body: "أهلًا {{1}}، حجزك مع {{2}} يوم {{3}} اتلغى. لو حبيت تحجز ميعاد تاني، اختار اللي يناسبك من هنا.",
    example: ["محمد", "د. أحمد سامي", "السبت ٢٦ ديسمبر الساعة ٦:٣٠ م"],
    buttons: [{ text: "احجز ميعاد تاني", link: "c/alnoor" }],
  },
  // Said the same whoever is away, the doctor or the whole clinic. Why is nobody's business but theirs.
  doctor_away: {
    body: "أهلًا {{1}}، بنعتذرلك: ميعادك مع {{2}} في {{3}}، {{4}}، مش هنقدر نستقبلك فيه. اختار ميعاد تاني يناسبك من هنا، بياناتك موجودة ومش هتكتب حاجة تاني.",
    example: ["محمد", "د. أحمد سامي", "مركز النور الطبي", "السبت ٢٦ ديسمبر الساعة ٦:٣٠ م"],
    buttons: [{ text: "اختار ميعاد تاني", link: `${BOOKING_LINK}/change` }],
  },
  reminder_24h: {
    body: "أهلًا {{1}}، بنفكرك بميعادك في {{2}} مع {{3}}: {{4}}. أكّد إنك جاي، ولو الميعاد مش مناسب غيّره أو الغيه من الأزرار دي.",
    example: ["محمد", "مركز النور الطبي", "د. أحمد سامي", "بكرة السبت الساعة ٦:٣٠ م"],
    buttons: REMINDER_BUTTONS,
  },
  reminder_2h: {
    body: "أهلًا {{1}}، ميعادك مع {{2}} قرّب: {{3}}. مستنيينك في {{4}}، ولو ظروفك اتغيرت بلّغنا من الأزرار دي.",
    example: ["محمد", "د. أحمد سامي", "النهارده الساعة ٦:٣٠ م", "مركز النور الطبي"],
    buttons: REMINDER_BUTTONS,
  },
  waitlist_slot_offer: {
    body: "أهلًا {{1}}، فضي ميعاد مع {{2}}: {{3}}. لو يناسبك دوس احجزهولي دلوقتي، لأن أول واحد يرد بياخده.",
    example: ["محمد", "د. أحمد سامي", "السبت ٢٦ ديسمبر الساعة ٦:٣٠ م"],
    buttons: [{ text: "احجزهولي", reply: "take" }, { text: "مش مناسب", reply: "skip" }],
  },
  waitlist_slot_taken: {
    body: "أهلًا {{1}}، الميعاد اللي فضي مع {{2}} يوم {{3}} حد سبقك وحجزه. مكانك لسه محفوظ في قايمة الانتظار، وهنبلغك أول ما يفضى غيره.",
    example: ["محمد", "د. أحمد سامي", "السبت ٢٦ ديسمبر الساعة ٦:٣٠ م"],
    buttons: [],
  },
  queue_update: {
    body: "أهلًا {{1}}، بخصوص دورك مع {{2}}: {{3}}. هنبلغك لما الدور الجاي يبقى دورك، وتقدر تتابعه أول بأول من هنا.",
    example: ["محمد", "د. أحمد سامي", "قدامك اتنين، حوالي ٢٠ دقيقة، يعني على ٦:٤٠ م"],
    buttons: [{ text: "تابع دورك", link: BOOKING_LINK }],
    ttl: 600,
  },
  your_turn_next: {
    body: "أهلًا {{1}}، الدور الجاي دورك مع {{2}}: {{3}}. خليك قريب، ولو لسه في الطريق إحنا مستنيينك في العيادة.",
    example: ["محمد", "د. أحمد سامي", "حوالي ١٠ دقايق، يعني على ٦:٤٠ م"],
    buttons: [{ text: "تابع دورك", link: BOOKING_LINK }],
    ttl: 600,
  },
  lab_prep: {
    body: "أهلًا {{1}}، دي تحاليل كشفك عند {{2}} في {{3}}. عشان النتيجة تطلع مظبوطة، ده اللي محتاجينه منك قبل ما تيجي المعمل: {{4}} ولو عندك أي سؤال، اكتبهولنا هنا.",
    example: ["محمد", "د. أحمد سامي", "مركز النور الطبي", "سكر صايم: صايم من ٨ لـ ١٠ ساعات، والمياه عادي. صورة دم كاملة: من غير تحضير."],
    buttons: [],
  },
  lab_result_ready: {
    body: "أهلًا {{1}}، نتيجتك جاهزة. دي تحاليل كشفك عند {{2}} في {{3}}. لو حبيت تشوفها على موبايلك افتحها من هنا، وهيوصلك كود على رقمك ده. ولو حبيت تستلمها ورق، هي مستنياك في المعمل.",
    example: ["محمد", "د. أحمد سامي", "مركز النور الطبي"],
    buttons: [{ text: "شوف النتيجة", link: RESULT_LINK }],
  },
  lab_result_pickup: {
    body: "أهلًا {{1}}، نتيجتك جاهزة. دي تحاليل كشفك عند {{2}}، ومستنياك في المعمل في {{3}}. عدّي استلمها في الوقت اللي يناسبك.",
    example: ["محمد", "د. أحمد سامي", "مركز النور الطبي"],
    buttons: [],
  },
  // A code may only travel on this kind of template. Meta writes its words itself, in the
  // patient's language; these are close to them, for the sample patients' messages.
  result_link_code: {
    body: "كود التأكيد بتاعك {{1}}. الكود ده ليك إنت بس، متديهوش لحد.",
    example: ["204618"],
    buttons: [{ text: "انسخ الكود", copy: true }],
    ttl: 600,
  },
  // The day is the doctor's. "شايلينلك": nobody else can book the time until then.
  follow_up_reminder: {
    body: "أهلًا {{1}}، متابعتك مع {{2}} في {{3}} قرّبت. زي ما اتحدد في الكشف، شايلينلك ميعاد: {{4}}. دوس تأكيد ويبقى بتاعك. هنفضل شايلينه لحد {{5}}، ولو الوقت مش مناسب دوس ميعاد تاني.",
    example: ["محمد", "د. أحمد سامي", "مركز النور الطبي", "السبت ٢٦ ديسمبر الساعة ٦:٣٠ م", "بكرة الجمعة الساعة ٣:٠٠ م"],
    buttons: [{ text: "تأكيد الميعاد", reply: "follow" }, { text: "ميعاد تاني", reply: "other" }],
  },
  follow_up_open: {
    body: "أهلًا {{1}}، متابعتك مع {{2}} في {{3}} اتحددت في الكشف على يوم {{4}}، ومفيش وقت فاضي في اليوم ده دلوقتي. اختار الميعاد اللي يناسبك من هنا، بياناتك موجودة ومش هتكتب حاجة تاني.",
    example: ["محمد", "د. أحمد سامي", "مركز النور الطبي", "السبت ٢٦ ديسمبر"],
    buttons: [{ text: "اختار ميعاد", link: FOLLOW_UP_LINK }],
  },
  doctor_day_schedule: {
    body: "صباح الخير {{1}}، جدولك النهارده: {{2}}. القايمة بتتحدث أول بأول على الديسك لو حد حجز أو لغى.",
    example: ["د. أحمد سامي", "٣ كشوفات. ٥:٠٠ م محمد علي، ٥:٢٠ م سعاد حسين، ٦:٠٠ م ليلى محمد"],
    buttons: [{ text: "افتح الديسك", link: "desk/appointments" }],
  },
  // A day after the patient last wrote, WhatsApp takes nothing but a template. Tapping this one
  // counts as writing, so the secretary can answer again.
  reply_waiting: {
    body: "بخصوص رسالتك لـ {{1}}: الرد جاهز عندنا. دوس الزرار اللي تحت ونكمّل معاك الكلام هنا.",
    example: ["مركز النور الطبي"],
    buttons: [{ text: "كمّل المحادثة", reply: "talk" }],
  },
} satisfies Record<string, Template>;

export type TemplateName = keyof typeof TEMPLATES;

/** One button on one sent message: a reply carries a code back, a link opens a page of the app, a copy holds a one-time code. */
export type MessageButton = { text: string; reply?: string; link?: string; copy?: string };
/** Without a template: a plain reply, allowed for a day after the patient last wrote or tapped. */
export type OutMessage = { template?: TemplateName; values?: string[]; buttons: MessageButton[]; tag?: "HUMAN_AGENT" };

/** Meta refuses a value with a line break, a tab or a run of spaces. */
const clean = (value: string) => value.replace(/\s+/g, " ").trim();

/** @param target what each button acts on, in order: a reply's code, or a link's path. */
export function fill(name: TemplateName, values: string[], target: string[]): { body: string; message: OutMessage } {
  const template: Template = TEMPLATES[name];
  const cleaned = values.map(clean);
  return {
    body: template.body.replace(/\{\{(\d+)\}\}/g, (_, n) => cleaned[Number(n) - 1]!),
    message: {
      template: name,
      values: cleaned,
      buttons: template.buttons.map((b, i) =>
        "reply" in b ? { text: b.text, reply: `${b.reply}:${target[i]}` }
          : "copy" in b ? { text: b.text, copy: target[i]! } : { text: b.text, link: target[i]! }),
    },
  };
}

/** The body of `POST /{phone number id}/messages`. */
export function toMeta(m: { id: string; to: string; body: string; message: OutMessage }) {
  const { template, values = [], buttons } = m.message;
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    // Someone who hides their number behind a username is reached by the id Meta gives them.
    ...(m.to.startsWith("+") ? { to: m.to } : { recipient: m.to }),
    // Comes back with every receipt, so a receipt finds its message without a lookup.
    biz_opaque_callback_data: m.id,
    ...(template
      ? {
          type: "template",
          template: {
            name: template,
            language: { code: TEMPLATE_LANGUAGE },
            components: [
              { type: "body", parameters: values.map((text) => ({ type: "text", text })) },
              ...buttons.map((b, i) => ({
                type: "button",
                sub_type: b.reply ? "quick_reply" : "url",
                index: String(i),
                parameters: [b.reply ? { type: "payload", payload: b.reply } : { type: "text", text: b.link ?? b.copy }],
              })),
            ],
          },
        }
      : { type: "text", text: { body: m.body, preview_url: false } }),
  };
}

/** The bodies of `POST /{business account id}/message_templates`, for the workflow that submits them. */
export function templatesForMeta(siteUrl: string) {
  return (Object.entries(TEMPLATES) as [TemplateName, Template][]).map(([name, t]) => t.buttons.some((b) => "copy" in b) ? {
    name,
    language: TEMPLATE_LANGUAGE,
    category: "authentication",
    message_send_ttl_seconds: t.ttl,
    components: [
      { type: "body", add_security_recommendation: true },
      { type: "footer", code_expiration_minutes: t.ttl! / 60 },
      { type: "buttons", buttons: t.buttons.map((b) => ({ type: "otp", otp_type: "copy_code", text: b.text })) },
    ],
  } : {
    name,
    language: TEMPLATE_LANGUAGE,
    category: "UTILITY",
    ...(t.ttl && { message_send_ttl_seconds: t.ttl }),
    components: [
      { type: "BODY", text: t.body, example: { body_text: [t.example] } },
      ...(t.buttons.length
        ? [{
            type: "BUTTONS",
            buttons: t.buttons.map((b) =>
              "reply" in b
                ? { type: "QUICK_REPLY", text: b.text }
                : { type: "URL", text: b.text, url: `${siteUrl}/{{1}}`, example: [`${siteUrl}/${(b as { link: string }).link}`] }),
          }]
        : []),
    ],
  });
}

export type SendOutcome = { ok: boolean; externalId: string | null; error: string | null; retry: boolean };

/** Reads Meta's answer. Retry only what Meta surely did not send: it was busy, or never reached. */
export function readOutcome(status: number | null, answer: unknown): SendOutcome {
  const a = (answer ?? {}) as {
    messages?: { id?: string }[]; // WhatsApp
    message_id?: string; // Instagram and Messenger
    error?: { code?: number; message?: string; error_data?: { details?: string } } | string;
    message?: string;
  };
  const externalId = a.messages?.[0]?.id ?? a.message_id ?? null;
  if (externalId) return { ok: true, externalId, error: null, retry: false };
  const problem = typeof a.error === "object" ? a.error : undefined;
  const text = problem?.error_data?.details ?? problem?.message ?? (typeof a.error === "string" ? a.error : a.message) ?? "no answer";
  const busy = [4, 613, 80007, 130429, 131016, 131056].includes(problem?.code ?? 0) || status === 429 || (status ?? 0) >= 500;
  const neverReached = !status && /ENOTFOUND|ECONNREFUSED|EAI_AGAIN/.test(text);
  return { ok: false, externalId: null, error: `${problem?.code ?? status ?? "-"}: ${text}`, retry: busy || neverReached };
}
