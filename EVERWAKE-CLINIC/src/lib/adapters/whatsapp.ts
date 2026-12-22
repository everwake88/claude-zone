/**
 * WhatsApp sender. The live one is n8n: Meta's keys stay in n8n and never reach this app,
 * so here there is only the message shape and the mock that stands in for it.
 */
export type WhatsAppMessage = {
  to: string; // E.164
  template: TemplateName;
  text: string; // the approved template with its values filled in
  buttons?: string[];
};

export type SendResult = { status: "sent" | "mock" | "failed"; externalId?: string; error?: string };

export interface WhatsAppSender {
  readonly live: boolean;
  send(message: WhatsAppMessage): Promise<SendResult>;
}

export const mockWhatsApp: WhatsAppSender = {
  live: false,
  async send() {
    return { status: "mock" };
  },
};

export type BookingMessage = {
  patient: string;
  clinic: string;
  doctor: string;
  when: string; // "السبت ٢٦ ديسمبر الساعة ٦:٣٠ م"
  address: string | null;
  link: string;
};

/** The texts to submit to Meta for approval in phase 2. Keep the names in step with n8n. */
export const templates = {
  booking_received: (m: BookingMessage) =>
    `أهلًا ${m.patient}، حجزك في ${m.clinic} وصل.\n${m.doctor}، ${m.when}.\nهنأكد معاك قريب. لو عايز تلغي أو تشوف التفاصيل: ${m.link}`,
  booking_confirmed: (m: BookingMessage) =>
    `أهلًا ${m.patient}، ميعادك في ${m.clinic} اتأكد.\n${m.doctor}، ${m.when}.${m.address ? `\nالعنوان: ${m.address}` : ""}\nتفاصيل الحجز: ${m.link}`,
  booking_cancelled: (m: BookingMessage) =>
    `أهلًا ${m.patient}، حجزك مع ${m.doctor} ${m.when} اتلغى.\nلو حابب تحجز ميعاد تاني: ${m.link}`,
} satisfies Record<string, (m: BookingMessage) => string>;

export type TemplateName = keyof typeof templates;
