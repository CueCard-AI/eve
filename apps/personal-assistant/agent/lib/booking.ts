// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Booking primitives. Each primitive is one durable workflow step (see booking-workflow.ts) and is pure
// over injected deps, so unit tests drive the same code in-process.
import { createHash } from "node:crypto";
import type { CalendarEvent, GoogleClient } from "./google.js";
import { formatLocalTime, type Proposal } from "./proposals.js";
import type { ProposalRepo } from "./repo.js";

export const UNCERTAIN_SMS = "I could not verify the booking; nothing was confirmed.";

export interface BookingArgs {
  readonly principal: string;
  readonly code: string;
  readonly rev: number;
  /** The sender's raw From: where every SMS goes. */
  readonly to: string;
}

/** 32 lowercase hex = sha256("<principal>|<code>|<rev>") truncated. Hex digits are valid base32hex. */
export function eventIdFor(principal: string, code: string, rev: number): string {
  return createHash("sha256").update(`${principal}|${code}|${rev}`).digest("hex").slice(0, 32);
}

export type Verdict = "match" | "mismatch" | "forbidden";

/** Step 1: proposed -> approved (atomic). A replay after a crash finds it already approved and continues. */
export async function approve(repo: ProposalRepo, a: BookingArgs): Promise<Proposal | null> {
  const moved = await repo.transition(a.principal, a.code, a.rev, ["proposed"], "approved");
  if (moved) return moved;
  const cur = (await repo.list(a.principal)).find((p) => p.code === a.code && p.rev === a.rev);
  return cur?.status === "approved" ? cur : null;
}

async function loadApproved(repo: ProposalRepo, a: BookingArgs): Promise<Proposal> {
  const p = (await repo.list(a.principal)).find((x) => x.code === a.code && x.rev === a.rev);
  if (!p || p.status !== "approved") throw new Error("proposal is not in the approved state");
  return p;
}

function isForbidden(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { status?: unknown }).status === 403;
}

/**
 * Step 2: the insert. The id is derived here, from the proposal, so a re-run after a crash sends the SAME id
 * and Google answers 409, which createEventIdempotent turns into a get. Forbidden is a verdict, not a retry.
 */
export async function createEvent(
  repo: ProposalRepo,
  google: GoogleClient,
  a: BookingArgs,
): Promise<{ outcome: "created" | "forbidden" }> {
  const p = await loadApproved(repo, a);
  const eventId = eventIdFor(a.principal, a.code, a.rev);
  try {
    await google.createEventIdempotent({
      eventId,
      summary: p.title,
      guestEmail: p.guestEmail,
      start: p.start,
      end: p.end,
      timeZone: p.timeZone,
      privateProperties: { paOp: eventId },
      conferenceRequestId: eventId,
    });
    return { outcome: "created" };
  } catch (e) {
    if (isForbidden(e)) return { outcome: "forbidden" };
    throw e;
  }
}

function matchesIgnoringMeet(p: Proposal, eventId: string, ev: CalendarEvent): boolean {
  return matches(p, eventId, { ...ev, meetLink: "pending-placeholder" });
}

export function matches(p: Proposal, eventId: string, ev: CalendarEvent | null): boolean {
  if (!ev || ev.eventId !== eventId) return false;
  if (ev.status === "cancelled") return false;
  if (Date.parse(ev.start) !== Date.parse(p.start) || Date.parse(ev.end) !== Date.parse(p.end))
    return false;
  if (Number.isNaN(Date.parse(ev.start)) || Number.isNaN(Date.parse(ev.end))) return false;
  if (ev.summary !== p.title) return false;
  const got = [
    ...new Set((ev.attendeeEmails ?? [ev.guestEmail]).map((e) => e.toLowerCase())),
  ].sort();
  const want = [p.guestEmail.toLowerCase()];
  if (!(got.length === want.length && got.every((e, i) => e === want[i]))) return false;
  return Boolean(ev.meetLink); // no Meet link, no booking: that is the product
}

/** Step 3: read the event back by id and compare. Read-only, so a retry is safe. */
export async function verify(
  repo: ProposalRepo,
  google: GoogleClient,
  a: BookingArgs,
): Promise<{ verdict: Verdict; htmlLink?: string; meetLink?: string }> {
  const p = await loadApproved(repo, a);
  const eventId = eventIdFor(a.principal, a.code, a.rev);
  let ev: CalendarEvent | null;
  try {
    ev = await google.getEvent(eventId);
  } catch (e) {
    if (isForbidden(e)) return { verdict: "forbidden" };
    throw e;
  }
  if (
    ev &&
    ev.conferenceStatus === "pending" &&
    !ev.meetLink &&
    matchesIgnoringMeet(p, eventId, ev)
  )
    throw new Error("meet link pending"); // retryable: this step is read-only
  return matches(p, eventId, ev)
    ? { verdict: "match", htmlLink: ev?.htmlLink, meetLink: ev?.meetLink }
    : { verdict: "mismatch" };
}

/** Step 4: the only place that marks booked, and only on a match. Returns the SMS text to send. */
export async function finalize(
  repo: ProposalRepo,
  a: BookingArgs,
  v: { verdict: Verdict; htmlLink?: string; meetLink?: string },
): Promise<string> {
  if (v.verdict === "match") {
    const p = await repo.transition(a.principal, a.code, a.rev, ["approved", "booked"], "booked", {
      ...(v.htmlLink !== undefined && { htmlLink: v.htmlLink }),
      ...(v.meetLink !== undefined && { meetLink: v.meetLink }),
    });
    if (p) return bookedSms(p, v.htmlLink, v.meetLink ?? p.meetLink);
  }
  await repo.transition(a.principal, a.code, a.rev, ["approved", "uncertain"], "uncertain");
  return UNCERTAIN_SMS;
}

export function bookedSms(
  p: Proposal,
  htmlLink: string | undefined,
  meetLink: string | undefined,
): string {
  return `Booked: ${p.title} on ${formatLocalTime(p.start, p.timeZone)}. Meet: ${meetLink ?? "(no link)"}. Calendar: ${htmlLink ?? "(no link)"}`;
}

export interface BookingDeps {
  readonly repo: ProposalRepo;
  readonly google: GoogleClient;
  readonly sendSms: (to: string, body: string) => Promise<void>;
}

/** The same primitives in the same order as the workflow, in-process (unit tests). */
export async function runBooking(
  d: BookingDeps,
  a: BookingArgs,
): Promise<"skipped" | "booked" | "uncertain"> {
  if (!(await approve(d.repo, a))) return "skipped";
  const created = await createEvent(d.repo, d.google, a);
  const v =
    created.outcome === "forbidden"
      ? ({ verdict: "forbidden" } as const)
      : await verify(d.repo, d.google, a);
  const sms = await finalize(d.repo, a, v);
  await d.sendSms(a.to, sms);
  return v.verdict === "match" ? "booked" : "uncertain";
}
