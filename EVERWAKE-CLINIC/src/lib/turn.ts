import { toArabicDigits } from "./arabic";
import { formatTime } from "./time";

/** A patient's place in today's line, as the database works it out (private.queue_line). */
export type Place = {
  /** How many before them, whoever is inside included. Null: their time passed and they aren't here. */
  ahead: number | null;
  at: string | null;
  next: boolean;
  /** Patients are going in and out. When they aren't, a time would be a guess, so none is given. */
  running: boolean;
};

const MINUTE = 60_000;
const round = (n: number, step: number) => Math.round(n / step) * step;

/** "حوالي ٢٠ دقيقة". Rounded, because it is an estimate and should sound like one. */
export function waitText(at: string, now = new Date()): string {
  const left = (Date.parse(at) - now.getTime()) / MINUTE;
  const minutes = round(left, left > 57 ? 15 : 5);
  if (minutes < 5) return "خلال دقايق";
  if (minutes <= 10) return `حوالي ${toArabicDigits(minutes)} دقايق`;
  if (minutes === 30) return "حوالي نص ساعة";
  if (minutes < 60) return `حوالي ${toArabicDigits(minutes)} دقيقة`;
  const hours = Math.floor(minutes / 60);
  const whole = hours === 1 ? "ساعة" : hours === 2 ? "ساعتين" : `${toArabicDigits(hours)} ${hours <= 10 ? "ساعات" : "ساعة"}`;
  return `حوالي ${whole}${["", " وربع", " ونص", " وتلات أرباع"][(minutes % 60) / 15]}`;
}

/** The same as a time on the clock, which stays true when a message is read ten minutes later. */
export const clockText = (at: string, timezone: string): string =>
  formatTime(new Date(round(Date.parse(at), 5 * MINUTE)), timezone);

/** "قدامك اتنين" */
export const aheadText = (n: number): string => `قدامك ${n === 1 ? "واحد" : n === 2 ? "اتنين" : toArabicDigits(n)}`;

/** "حوالي ٢٠ دقيقة، يعني على ٦:٤٠ م" */
export function estimateText(at: string, timezone: string, now = new Date()): string {
  const wait = waitText(at, now);
  return wait === "خلال دقايق" ? wait : `${wait}، يعني على ${clockText(at, timezone)}`;
}

/** The whole answer to "how long still?", for a chat. */
export function placeText(p: Place, timezone: string, now = new Date()): string {
  if (p.ahead === null || !p.at) return "ميعادك عدى، بس لو جاي بلّغ الاستقبال أول ما توصل وهندخلك في أقرب دور";
  const who = p.next ? "الدور الجاي دورك" : aheadText(p.ahead);
  return p.running ? `${who}، ${estimateText(p.at, timezone, now)}` : `${who}، والوقت هيبان أول ما الدور يمشي`;
}
