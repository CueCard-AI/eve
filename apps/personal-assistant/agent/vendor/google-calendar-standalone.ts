// VENDORED VERBATIM from CueCard-AI/activepieces@7d04907 (branch pa-pilot), MIT,
// Copyright (c) 2020-2024 Activepieces Inc. See ./LICENSE-activepieces.
// Source: packages/pieces/community/google-calendar/src/lib/standalone.ts
// CueCloud modification (only change to the file body): the API base URL honours env GOOGLE_API_BASE
// (default as upstream) so tests and the kill test can point at a fake HTTP server.
/*
 * CueCloud addition (fork: CueCard-AI/activepieces, branch pa-pilot).
 * Plain functions over the Google Calendar REST API that need NO Activepieces
 * runtime context: only an OAuth access token and the global `fetch`.
 * The piece's actions call these same functions (one code path).
 * Upstream: MIT, Copyright (c) Activepieces, Inc. See LICENSE.
 */

export const GOOGLE_CALENDAR_BASE_URL = `${process.env["GOOGLE_API_BASE"] ?? "https://www.googleapis.com"}/calendar/v3`;

const EVENT_ID_REGEX = /^[0-9a-v]{5,1024}$/;

export type GoogleApiErrorKind =
  | "not_found"
  | "forbidden"
  | "conflict"
  | "unauthorized"
  | "bad_request"
  | "other";

export class GoogleApiError extends Error {
  readonly status: number;
  readonly kind: GoogleApiErrorKind;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
    this.kind = kindFromStatus(status);
  }
}

function kindFromStatus(status: number): GoogleApiErrorKind {
  switch (status) {
    case 404:
      return "not_found";
    case 403:
      return "forbidden";
    case 409:
      return "conflict";
    case 401:
      return "unauthorized";
    case 400:
      return "bad_request";
    default:
      return "other";
  }
}

export type CalendarEvent = Record<string, unknown> & {
  id?: string;
  status?: string;
};

export type CreateEventInput = {
  calendarId: string;
  summary: string;
  /** ISO 8601 date-time. */
  start: string;
  /** ISO 8601 date-time. */
  end: string;
  /** IANA zone, put on both start and end when set. */
  timeZone?: string;
  /** Client-chosen id: base32hex, lowercase, 5..1024 chars. Sent as body.id. */
  eventId?: string;
  /** Goes to extendedProperties.private. */
  privateProperties?: Record<string, string>;
  attendees?: string[];
  location?: string;
  description?: string;
  colorId?: string;
  guestsCanModify?: boolean;
  guestsCanInviteOthers?: boolean;
  guestsCanSeeOtherGuests?: boolean;
  /** all | externalOnly | none */
  sendUpdates?: "all" | "externalOnly" | "none";
  conferenceData?: Record<string, unknown>;
};

export type CreateEventResult = CalendarEvent & { alreadyExisted?: true };

export function validateEventId(eventId: string): void {
  if (!EVENT_ID_REGEX.test(eventId)) {
    throw new Error("eventId must be base32hex (lowercase a-v and 0-9), 5 to 1024 characters");
  }
}

function authHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };
}

async function readError(res: Response): Promise<GoogleApiError> {
  let detail = "";
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    detail = body?.error?.message ?? "";
  } catch {
    // body not JSON; status is enough
  }
  return new GoogleApiError(
    res.status,
    `Google Calendar API ${res.status}${detail ? `: ${detail}` : ""}`,
  );
}

export function buildEventBody(input: CreateEventInput): Record<string, unknown> {
  const tz = input.timeZone ? { timeZone: input.timeZone } : {};
  const body: Record<string, unknown> = {
    summary: input.summary,
    start: { dateTime: input.start, ...tz },
    end: { dateTime: input.end, ...tz },
    colorId: input.colorId,
    location: input.location ?? "",
    description: input.description ?? "",
    attendees: (input.attendees ?? []).map((email) => ({ email })),
    guestsCanInviteOthers: input.guestsCanInviteOthers,
    guestsCanModify: input.guestsCanModify,
    guestsCanSeeOtherGuests: input.guestsCanSeeOtherGuests,
  };
  if (input.eventId !== undefined) {
    body["id"] = input.eventId;
  }
  if (input.privateProperties !== undefined) {
    body["extendedProperties"] = { private: input.privateProperties };
  }
  if (input.conferenceData !== undefined) {
    body["conferenceData"] = input.conferenceData;
  }
  return body;
}

export async function getEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
  options: { maxAttendees?: number; timeZone?: string } = {},
): Promise<CalendarEvent> {
  const qs = new URLSearchParams();
  if (options.maxAttendees !== undefined && options.maxAttendees > 0) {
    qs.set("maxAttendees", String(options.maxAttendees));
  }
  if (options.timeZone) {
    qs.set("timeZone", options.timeZone);
  }
  const query = qs.toString();
  const url =
    `${GOOGLE_CALENDAR_BASE_URL}/calendars/${encodeURIComponent(calendarId)}` +
    `/events/${encodeURIComponent(eventId)}${query ? `?${query}` : ""}`;
  const res = await fetch(url, { method: "GET", headers: authHeaders(accessToken) });
  if (!res.ok) {
    throw await readError(res);
  }
  return (await res.json()) as CalendarEvent;
}

/**
 * Insert an event. With `eventId` set, a 409 (id already exists) is treated as
 * "the earlier attempt committed": the event is fetched by id on the same
 * calendar and returned with `alreadyExisted: true`. Without `eventId`, behaves
 * as a plain insert.
 */
export async function createEventIdempotent(
  accessToken: string,
  input: CreateEventInput,
): Promise<CreateEventResult> {
  if (input.eventId !== undefined) {
    validateEventId(input.eventId);
  }
  const qs = new URLSearchParams();
  if (input.sendUpdates) {
    qs.set("sendUpdates", input.sendUpdates);
  }
  if (input.conferenceData !== undefined) {
    qs.set("conferenceDataVersion", "1");
  }
  const query = qs.toString();
  const url =
    `${GOOGLE_CALENDAR_BASE_URL}/calendars/${encodeURIComponent(input.calendarId)}` +
    `/events${query ? `?${query}` : ""}`;
  const res = await fetch(url, {
    method: "POST",
    headers: authHeaders(accessToken),
    body: JSON.stringify(buildEventBody(input)),
  });
  if (res.ok) {
    return (await res.json()) as CreateEventResult;
  }
  if (res.status === 409 && input.eventId !== undefined) {
    const existing = await getEvent(accessToken, input.calendarId, input.eventId);
    return { ...existing, alreadyExisted: true };
  }
  throw await readError(res);
}

export type FreeBusyResult = {
  busy: Array<{ start: string; end: string }>;
  raw: unknown;
};

type FreeBusyResponse = {
  calendars?: Record<string, { busy?: Array<{ start: string; end: string }>; errors?: unknown[] }>;
};

/** Raw freeBusy query over one or more calendars (used by the multi-calendar action). */
export async function freeBusyRaw(
  accessToken: string,
  calendarIds: string[],
  timeMin: string,
  timeMax: string,
): Promise<FreeBusyResponse> {
  const res = await fetch(`${GOOGLE_CALENDAR_BASE_URL}/freeBusy`, {
    method: "POST",
    headers: authHeaders(accessToken),
    body: JSON.stringify({
      timeMin,
      timeMax,
      items: calendarIds.map((id) => ({ id })),
    }),
  });
  if (!res.ok) {
    throw await readError(res);
  }
  return (await res.json()) as FreeBusyResponse;
}

export async function freeBusy(
  accessToken: string,
  calendarId: string,
  timeMin: string,
  timeMax: string,
): Promise<FreeBusyResult> {
  const data = await freeBusyRaw(accessToken, [calendarId], timeMin, timeMax);
  const cal = data.calendars?.[calendarId];
  if (cal?.errors && cal.errors.length > 0) {
    throw new GoogleApiError(
      404,
      `freeBusy reported errors for calendar: ${JSON.stringify(cal.errors)}`,
    );
  }
  return { busy: cal?.busy ?? [], raw: data };
}
