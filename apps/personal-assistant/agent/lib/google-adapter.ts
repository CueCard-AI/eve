// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import type { GoogleClient } from "./google.js";

/**
 * Standalone Google functions (the activepieces fork's pa-pilot exports). Each takes the
 * access token first so this file owns the credential and the functions stay stateless.
 */
export interface GoogleFunctions {
  searchThreads(accessToken: string, query: string): ReturnType<GoogleClient["searchThreads"]>;
  getThread(accessToken: string, ref: string): ReturnType<GoogleClient["getThread"]>;
  freeBusy(
    accessToken: string,
    startIso: string,
    endIso: string,
  ): ReturnType<GoogleClient["freeBusy"]>;
  createEventIdempotent(
    accessToken: string,
    input: Parameters<GoogleClient["createEventIdempotent"]>[0],
  ): ReturnType<GoogleClient["createEventIdempotent"]>;
  getEvent(accessToken: string, eventId: string): ReturnType<GoogleClient["getEvent"]>;
}

/** Binds Google functions to an on-demand access token, yielding the GoogleClient the tools use. */
export function createGoogleAdapter(
  fns: GoogleFunctions,
  getAccessToken: () => Promise<string>,
): GoogleClient {
  return {
    searchThreads: async (q) => fns.searchThreads(await getAccessToken(), q),
    getThread: async (ref) => fns.getThread(await getAccessToken(), ref),
    freeBusy: async (s, e) => fns.freeBusy(await getAccessToken(), s, e),
    createEventIdempotent: async (i) => fns.createEventIdempotent(await getAccessToken(), i),
    getEvent: async (id) => fns.getEvent(await getAccessToken(), id),
  };
}

// ---- Binding to the vendored activepieces functions (their real signatures) ----
import {
  GoogleApiError,
  createEventIdempotent as apCreateEvent,
  freeBusy as apFreeBusy,
  getEvent as apGetEvent,
  type CalendarEvent as ApEvent,
} from "../vendor/google-calendar-standalone.js";
import {
  getThread as apGetThread,
  searchThreads as apSearchThreads,
} from "../vendor/gmail-standalone.js";
import type { CalendarEvent, EventInput, Person, Thread, ThreadMessage } from "./google.js";

const CALENDAR_ID = "primary";

interface GmailHeader {
  name?: string;
  value?: string;
}
interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}
interface GmailMessage {
  id?: string;
  internalDate?: string;
  snippet?: string;
  payload?: GmailPart & { headers?: GmailHeader[] };
}
interface GmailThread {
  id?: string;
  messages?: GmailMessage[];
}

function header(m: GmailMessage, name: string): string {
  return m.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

/** Splits an address header ("A <a@x>, b@y") into people. Quoted commas are respected. */
export function parseAddresses(value: string): Person[] {
  const out: Person[] = [];
  for (const part of value.match(/(?:[^,"]|"[^"]*")+/g) ?? []) {
    const p = part.trim();
    if (!p) continue;
    const m = /^(.*?)<([^>]+)>\s*$/.exec(p);
    if (m) out.push({ name: m[1]!.trim().replace(/^"|"$/g, ""), email: m[2]!.trim() });
    else if (p.includes("@")) out.push({ name: "", email: p });
  }
  return out;
}

function b64url(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function bodyText(part: GmailPart | undefined): string {
  if (!part) return "";
  const plain: string[] = [];
  const html: string[] = [];
  const walk = (p: GmailPart) => {
    if (p.body?.data) {
      if (p.mimeType === "text/plain") plain.push(b64url(p.body.data));
      else if (p.mimeType === "text/html") html.push(b64url(p.body.data));
    }
    p.parts?.forEach(walk);
  };
  walk(part);
  if (plain.length) return plain.join("\n");
  return html
    .join("\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function mapGmailThread(t: GmailThread, fallbackRef: string): Thread {
  const msgs = t.messages ?? [];
  const messages: ThreadMessage[] = msgs.map((m) => ({
    ref: m.id ?? "",
    from: parseAddresses(header(m, "From"))[0] ?? { name: "", email: "" },
    to: [...parseAddresses(header(m, "To")), ...parseAddresses(header(m, "Cc"))],
    sent: m.internalDate
      ? new Date(Number(m.internalDate)).toISOString()
      : new Date(header(m, "Date") || 0).toISOString(),
    text: bodyText(m.payload) || m.snippet || "",
  }));
  return { ref: t.id ?? fallbackRef, subject: msgs[0] ? header(msgs[0], "Subject") : "", messages };
}

function mapEvent(e: ApEvent, fallback?: EventInput): CalendarEvent {
  const startObj = (e["start"] ?? {}) as { dateTime?: string; timeZone?: string };
  const endObj = (e["end"] ?? {}) as { dateTime?: string };
  const attendees = (
    (e["attendees"] ?? []) as { email?: string; self?: boolean; organizer?: boolean }[]
  )
    .filter((a) => a.email && !a.self && !a.organizer)
    .map((a) => a.email!.toLowerCase());
  const priv =
    ((e["extendedProperties"] ?? {}) as { private?: Record<string, string> }).private ?? {};
  return {
    eventId: e.id ?? "",
    summary: String(e["summary"] ?? ""),
    guestEmail: attendees[0] ?? fallback?.guestEmail ?? "",
    start: startObj.dateTime ?? "",
    end: endObj.dateTime ?? "",
    timeZone: startObj.timeZone ?? fallback?.timeZone ?? "",
    privateProperties: priv,
    htmlLink: typeof e["htmlLink"] === "string" ? e["htmlLink"] : undefined,
    status: e.status,
    attendeeEmails: attendees,
    meetLink: meetLinkOf(e),
    conferenceStatus: conferenceStatusOf(e),
  };
}

function meetLinkOf(e: ApEvent): string | undefined {
  if (typeof e["hangoutLink"] === "string" && e["hangoutLink"]) return e["hangoutLink"];
  const cd = (e["conferenceData"] ?? {}) as {
    entryPoints?: { entryPointType?: string; uri?: string }[];
  };
  const v = (cd.entryPoints ?? []).find((x) => x.entryPointType === "video" && x.uri);
  return v?.uri;
}

function conferenceStatusOf(e: ApEvent): CalendarEvent["conferenceStatus"] {
  const cd = (e["conferenceData"] ?? {}) as {
    createRequest?: { status?: { statusCode?: string } };
  };
  const s = cd.createRequest?.status?.statusCode;
  return s === "success" || s === "pending" || s === "failure" ? s : undefined;
}

/** GoogleClient over the vendored activepieces functions; each call fetches a fresh/cached access token. */
export function createVendoredGoogleClient(getAccessToken: () => Promise<string>): GoogleClient {
  return {
    async searchThreads(query) {
      const token = await getAccessToken();
      const res = await apSearchThreads(token, { q: query, maxResults: 10 });
      return Promise.all(
        (res.threads ?? []).map(async (h) => {
          const t = mapGmailThread(await apGetThread<GmailThread>(token, h.id, "metadata"), h.id);
          return { ref: h.id, subject: t.subject, snippet: h.snippet ?? "" };
        }),
      );
    },
    async getThread(ref) {
      return mapGmailThread(
        await apGetThread<GmailThread>(await getAccessToken(), ref, "full"),
        ref,
      );
    },
    async freeBusy(startIso, endIso) {
      const r = await apFreeBusy(await getAccessToken(), CALENDAR_ID, startIso, endIso);
      return r.busy;
    },
    async createEventIdempotent(input) {
      const r = await apCreateEvent(await getAccessToken(), {
        calendarId: CALENDAR_ID,
        summary: input.summary,
        start: input.start,
        end: input.end,
        timeZone: input.timeZone,
        eventId: input.eventId,
        privateProperties: { ...input.privateProperties },
        attendees: [input.guestEmail],
        sendUpdates: "all",
        ...(input.conferenceRequestId !== undefined && {
          conferenceData: {
            createRequest: {
              requestId: input.conferenceRequestId,
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
          },
        }),
      });
      return mapEvent(r, input);
    },
    async getEvent(eventId) {
      try {
        return mapEvent(await apGetEvent(await getAccessToken(), CALENDAR_ID, eventId), undefined);
      } catch (e) {
        if (e instanceof GoogleApiError && e.kind === "not_found") return null;
        throw e;
      }
    },
  };
}
