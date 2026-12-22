import "server-only";
import QRCode from "qrcode";

/** The places a clinic puts its booking link. The tag tells the owner which one works (F17). */
export const QR_PLACES = [
  { source: "qr", name: "كارت العيادة", use: "اطبعه على الكروت، وعلى مكتب الاستقبال." },
  { source: "instagram", name: "إنستجرام", use: "حط اللينك في البايو، والكود في الاستوري." },
  { source: "facebook", name: "فيسبوك", use: "حط اللينك في زرار «احجز الآن» وفي البوستات." },
  { source: "whatsapp", name: "واتساب", use: "ابعت اللينك في أي محادثة، وفي حالة العيادة." },
] as const;

export type QrSource = (typeof QR_PLACES)[number]["source"];

export const bookingLink = (site: string, slug: string, source: QrSource) => `${site}/c/${slug}?src=${source}`;

const look = { errorCorrectionLevel: "M", color: { dark: "#0b222eff", light: "#ffffffff" } } as const;

/** Drawn as one path, so a page of cards stays small. */
export function qrPath(text: string): { size: number; path: string } {
  const { modules } = QRCode.create(text, look);
  let path = "";
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) path += `M${x} ${y}h1v1h-1z`;
  }
  return { size: modules.size, path };
}

export const qrPng = (text: string) => QRCode.toBuffer(text, { ...look, width: 1200, margin: 4 });
