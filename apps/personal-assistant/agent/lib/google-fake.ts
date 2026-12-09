// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import type {
  CalendarEvent,
  EventInput,
  GoogleClient,
  Interval,
  Thread,
  ThreadHit,
} from "./google.js";

/** Deterministic Meet-style code (abc-defg-hij) from a request id. */
export function fakeMeetCode(requestId: string): string {
  const l = requestId.replace(/[^a-z]/g, "x").padEnd(10, "x");
  return `${l.slice(0, 3)}-${l.slice(3, 7)}-${l.slice(7, 10)}`;
}

/** In-memory GoogleClient for tests and offline demos (PA_GOOGLE_MODE=fake). */
export class FakeGoogleClient implements GoogleClient {
  readonly events = new Map<string, CalendarEvent>();
  readonly calls: string[] = [];
  /** Every conference createRequest requestId received, in order. */
  readonly conferenceRequestIds: string[] = [];
  private readonly threads: readonly Thread[];
  private readonly busy: readonly Interval[];
  constructor(threads: readonly Thread[] = [], busy: readonly Interval[] = []) {
    this.threads = threads;
    this.busy = busy;
  }

  async searchThreads(query: string): Promise<readonly ThreadHit[]> {
    this.calls.push(`searchThreads:${query}`);
    const q = query.toLowerCase();
    return this.threads
      .filter(
        (t) =>
          t.subject.toLowerCase().includes(q) ||
          t.messages.some((m) => m.text.toLowerCase().includes(q)),
      )
      .map((t) => ({
        ref: t.ref,
        subject: t.subject,
        snippet: t.messages.at(-1)?.text.slice(0, 120) ?? "",
      }));
  }
  async getThread(ref: string): Promise<Thread> {
    this.calls.push(`getThread:${ref}`);
    const t = this.threads.find((x) => x.ref === ref);
    if (!t) throw new Error("thread not found");
    return t;
  }
  async freeBusy(startIso: string, endIso: string): Promise<readonly Interval[]> {
    this.calls.push(`freeBusy:${startIso}:${endIso}`);
    return this.busy;
  }
  async createEventIdempotent(input: EventInput): Promise<CalendarEvent> {
    this.calls.push(`createEvent:${input.eventId}`);
    const existing = this.events.get(input.eventId);
    if (existing) return existing;
    const rid = input.conferenceRequestId;
    if (rid !== undefined) this.conferenceRequestIds.push(rid);
    const ev: CalendarEvent =
      rid === undefined
        ? input
        : {
            ...input,
            meetLink: `https://meet.google.com/${fakeMeetCode(rid)}`,
            conferenceStatus: "success",
          };
    this.events.set(input.eventId, ev);
    return ev;
  }
  async getEvent(eventId: string): Promise<CalendarEvent | null> {
    this.calls.push(`getEvent:${eventId}`);
    return this.events.get(eventId) ?? null;
  }
}
