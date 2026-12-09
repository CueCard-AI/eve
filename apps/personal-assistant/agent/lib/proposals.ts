// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Port of the Go validate() in internal/app/assist/turn.go plus the revision-bound short code.
import { randomInt } from "node:crypto";
import type { Thread } from "./google.js";

export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 4;
export const MAX_MEETING_MS = 4 * 60 * 60 * 1000;

export function newShortCode(rand: (n: number) => number = randomInt): string {
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[rand(CODE_ALPHABET.length)];
  return out;
}

/** proposed -> approved -> booked | uncertain (F3); proposed -> superseded when a newer revision replaces it. */
export type ProposalStatus = "proposed" | "superseded" | "approved" | "booked" | "uncertain";

/** What F3's approval step reads. Stored in session state; rev binds an approval to exact contents. */
export interface Proposal {
  readonly code: string;
  readonly rev: number;
  readonly status: ProposalStatus;
  /** Rebuilt by us from the thread participant; never taken from the model. */
  readonly title: string;
  readonly guestEmail: string;
  readonly guestName: string;
  /** ISO-8601 UTC instants. */
  readonly start: string;
  readonly end: string;
  readonly timeZone: string;
  readonly sourceThreadRef: string;
  readonly sourceMessageRef: string;
  /** Set when the booking reached Google (F3). */
  readonly htmlLink?: string;
  /** Google Meet URL read back from the booked event. */
  readonly meetLink?: string;
}

/** The only fields read from the model's propose_meeting input. */
export interface ProposeInput {
  readonly thread_ref: string;
  readonly message_ref: string;
  readonly guest_email: string;
  readonly start: string;
  readonly end: string;
  readonly time_zone: string;
}

export type Validated =
  | { readonly ok: true; readonly fields: Omit<Proposal, "code" | "rev" | "status"> }
  | { readonly ok: false; readonly reason: string };

export function clean(s: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return s
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .slice(0, max)
    .trim();
}

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

function validZone(tz: string): boolean {
  if (tz !== "UTC" && !tz.includes("/")) return false; // rejects "", "Local", "EST", offsets
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function zoneOffsetMs(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return (
    Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) -
    Math.floor(utcMs / 1000) * 1000
  );
}

/** RFC 3339 instant, or a zone-less local date-time interpreted in tz. NaN when unparseable. */
export function parseInstant(s: string, tz: string): number {
  if (RFC3339.test(s)) return Date.parse(s);
  const m = LOCAL.exec(s);
  if (!m) return Number.NaN;
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
  if (Number.isNaN(guess)) return Number.NaN;
  let t = guess - zoneOffsetMs(guess, tz);
  t = guess - zoneOffsetMs(t, tz);
  return t;
}

/** Deterministic check after the model. Mirrors Go validate(): only five fields are read from the model. */
export function validateProposal(
  input: ProposeInput,
  readThreads: (ref: string) => Thread | undefined,
  now: Date,
): Validated {
  const th = readThreads(input.thread_ref);
  if (!th) return { ok: false, reason: "cited thread was not read" };
  if (!th.messages.some((m) => m.ref === input.message_ref)) {
    return { ok: false, reason: "cited message is not in the thread" };
  }
  const guest = (input.guest_email ?? "").trim().toLowerCase();
  let found = false;
  let name = "";
  const note = (p: { name: string; email: string }) => {
    if (guest !== "" && p.email.trim().toLowerCase() === guest) {
      found = true;
      if (name === "") name = clean(p.name, 80);
    }
  };
  for (const m of th.messages) {
    note(m.from);
    m.to.forEach(note);
  }
  if (!found) return { ok: false, reason: "guest is not a participant of the cited thread" };
  if (name === "") name = guest;
  if (!validZone(input.time_zone ?? "")) return { ok: false, reason: "invalid time zone" };
  const s = parseInstant(input.start, input.time_zone);
  const e = parseInstant(input.end, input.time_zone);
  if (Number.isNaN(s) || Number.isNaN(e)) return { ok: false, reason: "unparseable start or end" };
  if (e <= s) return { ok: false, reason: "end must be after start" };
  if (e - s > MAX_MEETING_MS) return { ok: false, reason: "meeting longer than 4h" };
  if (s <= now.getTime()) return { ok: false, reason: "start is not in the future" };
  return {
    ok: true,
    fields: {
      title: "Meeting with " + name,
      guestEmail: guest,
      guestName: name,
      start: new Date(s).toISOString(),
      end: new Date(e).toISOString(),
      timeZone: input.time_zone,
      sourceThreadRef: th.ref,
      sourceMessageRef: input.message_ref,
    },
  };
}

export function formatLocalTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));
}

/** The SMS that asks for approval. */
export function proposalSms(p: Proposal): string {
  return `${p.title} with ${p.guestEmail} on ${formatLocalTime(p.start, p.timeZone)}, with a Google Meet link. Reply YES ${p.code}-${p.rev} to book, or tell me what to change.`;
}
