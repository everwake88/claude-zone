import "server-only";
import { count } from "./arabic";
import type { Status } from "./desk";
import type { Staff } from "./session";
import { staffClient } from "./supabase/server";
import { formatTime } from "./time";
import { clockText } from "./turn";

type BoardPerson = {
  id: string; status: Exclude<Status, "cancelled">; starts_at: string; patient: string; phone: string; is_demo: boolean;
  arrived_at: string | null; called_at: string | null; finished_at: string | null;
  place: number | null; turn_at: string | null; token: string | null;
  told: { body: string; status: string; error: string | null } | null;
};
type Board = { doctor: { id: string; name: string }; minutes: number; running: boolean; people: BoardPerson[] }[];

export type Person = {
  id: string; patient: string;
  /** Null for sample patients: the number is made up. */
  phone: string | null;
  here: boolean;
  /** Their booked time has passed. */
  past: boolean;
  /** When they will probably go in; the booked time while nothing moves. */
  time: string;
  /** The booked time, when it isn't the one above. */
  booked: string | null;
  /** How long they have been in the waiting room, or inside. */
  since: string | null;
  /** What this patient sees. */
  page: string | null;
  told: BoardPerson["told"];
};
export type Lane = {
  doctor: { id: string; name: string };
  minutes: number;
  inside: Person | null;
  /** In the order they will probably go in. */
  line: Person[];
  /** Their time passed and they aren't here. */
  late: Person[];
  over: { id: string; patient: string; absent: boolean; time: string }[];
  /** The last step was a moment ago and can be taken back. */
  canGoBack: boolean;
  /** People are waiting and nobody has gone in or out for a long while. */
  stopped: boolean;
};

const MINUTES = ["دقيقة", "دقيقتين", "دقايق"] as const;
const ago = (at: string, now: number) => {
  const n = Math.floor((now - Date.parse(at)) / 60_000);
  return n < 1 ? "من لحظات" : n < 120 ? `من ${count(n, MINUTES)}` : `من ${count(Math.floor(n / 60), ["ساعة", "ساعتين", "ساعات"])}`;
};

/** Today's lines: every doctor who has patients, or a doctor's own. */
export async function loadLanes(staff: Staff): Promise<Lane[]> {
  const { data, error } = await (await staffClient()).rpc("queue_board");
  if (error) throw new Error(`queue_board: ${error.message}`);
  const { timezone: tz, slug } = staff.clinic;
  const now = Date.now();
  const recent = (at: string | null) => at !== null && now - Date.parse(at) < 30 * 60_000;

  return (data as Board).map((lane): Lane => {
    const person = (p: BoardPerson): Person => {
      const booked = formatTime(p.starts_at, tz);
      const time = lane.running && p.place && p.turn_at ? clockText(p.turn_at, tz) : booked;
      const from = p.status === "in_consultation" ? p.called_at : p.status === "arrived" ? p.arrived_at : null;
      return {
        id: p.id, patient: p.patient, phone: p.is_demo ? null : p.phone, here: p.status === "arrived", past: Date.parse(p.starts_at) <= now,
        time, booked: time === booked ? null : booked, since: from && ago(from, now),
        page: p.token && `/c/${slug}/b/${p.token}`, told: p.told,
      };
    };
    const { people } = lane;
    const inside = people.find((p) => p.status === "in_consultation") ?? null;
    const done = people.filter((p) => p.status === "done");
    const expected = people.filter((p) => ["booked", "confirmed", "arrived"].includes(p.status));
    return {
      doctor: lane.doctor, minutes: lane.minutes,
      inside: inside && person(inside),
      line: expected.filter((p) => p.place !== null).map(person),
      late: expected.filter((p) => p.place === null).map(person),
      over: people.filter((p) => p.status === "done" || p.status === "no_show")
        .map((p) => ({ id: p.id, patient: p.patient, absent: p.status === "no_show", time: formatTime(p.finished_at ?? p.starts_at, tz) })),
      canGoBack: inside ? recent(inside.called_at) : done.some((p) => recent(p.finished_at)),
      stopped: !lane.running && (inside !== null || (done.length > 0 && expected.some((p) => p.status === "arrived"))),
    };
  });
}
