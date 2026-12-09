// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// The seam F3 wires to the Google functions F1 adds to the activepieces fork.

export interface ThreadHit {
  readonly ref: string;
  readonly subject: string;
  readonly snippet: string;
}
export interface Person {
  readonly name: string;
  readonly email: string;
}
export interface ThreadMessage {
  readonly ref: string;
  readonly from: Person;
  readonly to: readonly Person[];
  /** ISO-8601 UTC. */
  readonly sent: string;
  readonly text: string;
}
export interface Thread {
  readonly ref: string;
  readonly subject: string;
  readonly messages: readonly ThreadMessage[];
}
export interface Interval {
  readonly start: string;
  readonly end: string;
}
export interface EventInput {
  /** Client event id: 32 lowercase hex (deterministic, derived from the proposal). */
  readonly eventId: string;
  readonly summary: string;
  readonly guestEmail: string;
  readonly start: string;
  readonly end: string;
  readonly timeZone: string;
  readonly privateProperties: Readonly<Record<string, string>>;
  /** Idempotency key for the Google Meet request; same key => Google mints at most one Meet. */
  readonly conferenceRequestId?: string;
}
export interface CalendarEvent extends EventInput {
  readonly htmlLink?: string;
  /** Google event status ("confirmed", "cancelled", ...). */
  readonly status?: string;
  /** Lower-cased emails of the invited guests, excluding the organizer/self entry. */
  readonly attendeeEmails?: readonly string[];
  /** Google Meet URL (hangoutLink or the video entry point), once Google has created it. */
  readonly meetLink?: string;
  /** conferenceData.createRequest.status.statusCode; "pending" means the Meet is not ready yet. */
  readonly conferenceStatus?: "success" | "pending" | "failure" | undefined;
}

/** Everything the assistant needs from Google. Credentials are bound by the implementation. */
export interface GoogleClient {
  searchThreads(query: string): Promise<readonly ThreadHit[]>;
  getThread(ref: string): Promise<Thread>;
  freeBusy(startIso: string, endIso: string): Promise<readonly Interval[]>;
  /** Creates the event, or returns the existing one when the id already exists (HTTP 409). */
  createEventIdempotent(input: EventInput): Promise<CalendarEvent>;
  getEvent(eventId: string): Promise<CalendarEvent | null>;
}
