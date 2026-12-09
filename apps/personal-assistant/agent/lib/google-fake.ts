// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import type {
  CalendarEvent,
  EventInput,
  GoogleClient,
  Interval,
  Thread,
  ThreadHit,
} from "./google.js";

/** In-memory GoogleClient for tests and offline demos (PA_GOOGLE_MODE=fake). */
export class FakeGoogleClient implements GoogleClient {
  readonly events = new Map<string, CalendarEvent>();
  readonly calls: string[] = [];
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
      .filter((t) => t.subject.toLowerCase().includes(q) || t.messages.some((m) => m.text.toLowerCase().includes(q)))
      .map((t) => ({ ref: t.ref, subject: t.subject, snippet: t.messages.at(-1)?.text.slice(0, 120) ?? "" }));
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
    this.events.set(input.eventId, input);
    return input;
  }
  async getEvent(eventId: string): Promise<CalendarEvent | null> {
    this.calls.push(`getEvent:${eventId}`);
    return this.events.get(eventId) ?? null;
  }
}
