// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// provenance: candidate; ttl: 2027-03-01 (behaviour from the PLAN.md product rules, no ratified clause in this repo)
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVendoredGoogleClient } from "../agent/lib/google-adapter.js";

afterEach(() => vi.unstubAllGlobals());

describe("google adapter: Meet", () => {
  it("sends conferenceData.createRequest (hangoutsMeet, requestId) with conferenceDataVersion=1 and maps the link", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
      calls.push({ url: String(url), body: JSON.parse(init.body ?? "{}") });
      return new Response(
        JSON.stringify({
          id: "abcde0123",
          status: "confirmed",
          summary: "S",
          start: { dateTime: "2026-12-11T18:00:00Z" },
          end: { dateTime: "2026-12-11T18:30:00Z" },
          conferenceData: {
            createRequest: { status: { statusCode: "success" } },
            entryPoints: [{ entryPointType: "video", uri: "https://meet.google.com/abc-defg-hij" }],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const c = createVendoredGoogleClient(async () => "tok");
    const ev = await c.createEventIdempotent({
      eventId: "abcde0123",
      summary: "S",
      guestEmail: "a@b.co",
      start: "2026-12-11T18:00:00Z",
      end: "2026-12-11T18:30:00Z",
      timeZone: "UTC",
      privateProperties: {},
      conferenceRequestId: "abcde0123",
    });
    expect(calls[0]!.url).toContain("conferenceDataVersion=1");
    expect(calls[0]!.body["conferenceData"]).toEqual({
      createRequest: { requestId: "abcde0123", conferenceSolutionKey: { type: "hangoutsMeet" } },
    });
    expect(ev.meetLink).toBe("https://meet.google.com/abc-defg-hij");
    expect(ev.conferenceStatus).toBe("success");
  });
});
