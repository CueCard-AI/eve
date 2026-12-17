// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// provenance: candidate; ttl: 2027-03-01 (behaviour from the PLAN.md product rules, no ratified clause in this repo)
import { describe, expect, it } from "vitest";
import { decideInbound } from "../agent/lib/approval.js";
import {
  approve,
  bookedSms,
  createEvent,
  eventIdFor,
  finalize,
  runBooking,
  UNCERTAIN_SMS,
  verify,
  type BookingArgs,
} from "../agent/lib/booking.js";
import { FakeGoogleClient } from "../agent/lib/google-fake.js";
import type { CalendarEvent, EventInput } from "../agent/lib/google.js";
import { canonicalPhone } from "../agent/lib/phone.js";
import { proposalSms, type Proposal } from "../agent/lib/proposals.js";
import { MemoryRepo } from "../agent/lib/repo.js";

const P = "+5491155551234";
const base: Proposal = {
  code: "K7QZ",
  rev: 1,
  status: "proposed",
  title: "Meeting with Ana",
  guestEmail: "ana@example.com",
  guestName: "Ana",
  start: "2026-12-11T18:00:00.000Z",
  end: "2026-12-11T18:30:00.000Z",
  timeZone: "America/Argentina/Buenos_Aires",
  sourceThreadRef: "thr-1",
  sourceMessageRef: "msg-1",
};
const args = (rev = 1): BookingArgs => ({ principal: P, code: "K7QZ", rev, to: "+541155551234" });

async function repoWith(...ps: Proposal[]) {
  const r = new MemoryRepo();
  await r.save(P, ps);
  return r;
}

describe("approval intercept", () => {
  it("refuses a superseded revision and names the current one", async () => {
    const repo = await repoWith({ ...base, status: "superseded" }, { ...base, rev: 2 });
    const d = await decideInbound("YES K7QZ-1", P, repo);
    expect(d).toEqual({
      kind: "reply",
      text: "That code is not current. Your latest proposal is K7QZ-2.",
    });
  });

  it("refuses a wrong code and books nothing", async () => {
    const repo = await repoWith(base);
    const d = await decideInbound("YES ZZZZ-1", P, repo);
    expect(d.kind).toBe("reply");
    expect(d.kind === "reply" && d.text).toBe(
      "That code is not current. Your latest proposal is K7QZ-1.",
    );
    expect(await decideInbound("YES ZZZZ-1", P, new MemoryRepo())).toEqual({
      kind: "reply",
      text: "No matching request found.",
    });
  });

  it("accepts a lowercase approval of the exact current code and revision", async () => {
    const repo = await repoWith(base);
    expect(await decideInbound("yes k7qz-1", P, repo)).toEqual({
      kind: "book",
      code: "K7QZ",
      rev: 1,
    });
    expect(await decideInbound("  YES   K7QZ-1  ", P, repo)).toEqual({
      kind: "book",
      code: "K7QZ",
      rev: 1,
    });
  });

  it("passes other text to the model, ignores STOP/HELP, answers STATUS", async () => {
    const repo = await repoWith(base);
    expect(await decideInbound("move it to 4pm please", P, repo)).toEqual({ kind: "pass" });
    expect(await decideInbound("STOP", P, repo)).toEqual({ kind: "ignore" });
    expect(await decideInbound("help", P, repo)).toEqual({ kind: "ignore" });
    expect((await decideInbound("status", P, repo)).kind).toBe("reply");
  });

  const BEFORE = new Date(Date.parse(base.start) - 3_600_000);

  it.each([
    "YES",
    "yes!",
    "“YES”",
    "ok",
    "Sure.",
    "yes please",
    "book it please",
    "dale",
    "K7QZ-1",
  ])("a plain approval (%s) books nothing and gets the exact phrase to send", async (text) => {
    const d = await decideInbound(text, P, await repoWith(base), BEFORE);
    expect(d.kind).toBe("reply");
    expect(d.kind === "reply" && d.text).toMatch(/^Not booked yet\. .* reply YES K7QZ-1\.$/);
  });

  it("a plain YES goes to the model when there is no open future proposal", async () => {
    expect(await decideInbound("YES", P, new MemoryRepo(), BEFORE)).toEqual({ kind: "pass" });
    const after = new Date(Date.parse(base.start) + 1);
    expect(await decideInbound("YES", P, await repoWith(base), after)).toEqual({ kind: "pass" });
    const booked = await repoWith({ ...base, status: "booked" });
    expect(await decideInbound("YES", P, booked, BEFORE)).toEqual({ kind: "pass" });
  });

  it.each(["“YES K7QZ-1”", '"yes k7qz-1"', "YES K7QZ-1.", "Yes, K7QZ-1"])(
    "quotes and punctuation around the exact code still book it: %s",
    async (text) => {
      expect(await decideInbound(text, P, await repoWith(base))).toEqual({
        kind: "book",
        code: "K7QZ",
        rev: 1,
      });
    },
  );

  it("does not treat a non-canonical revision (01) as an exact match", async () => {
    const repo = await repoWith(base);
    expect(await decideInbound("YES K7QZ-01", P, repo)).toEqual({
      kind: "reply",
      text: "No matching request found.",
    });
  });
});

describe("principal", () => {
  it("both Argentine forms are one principal", () => {
    expect(canonicalPhone("+541155551234")).toBe("+5491155551234");
    expect(canonicalPhone("+5491155551234")).toBe("+5491155551234");
  });
});

class ReadbackGoogle extends FakeGoogleClient {
  order: string[] = [];
  readonly readback: (id: string, ev: EventInput) => CalendarEvent | null;
  constructor(readback: (id: string, ev: EventInput) => CalendarEvent | null) {
    super();
    this.readback = readback;
  }
  override async createEventIdempotent(i: EventInput) {
    this.order.push("create");
    return super.createEventIdempotent(i);
  }
  override async getEvent(id: string) {
    this.order.push("get");
    const stored = this.events.get(id);
    return stored ? this.readback(id, stored) : null;
  }
}

describe("booking", () => {
  it("event id is 32 lowercase hex and deterministic", () => {
    const id = eventIdFor(P, "K7QZ", 1);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(eventIdFor(P, "K7QZ", 1)).toBe(id);
    expect(eventIdFor(P, "K7QZ", 2)).not.toBe(id);
  });

  it("marks booked only after a matching readback", async () => {
    const repo = await repoWith(base);
    const google = new ReadbackGoogle((id, ev) => ({
      ...ev,
      eventId: id,
      status: "confirmed",
      attendeeEmails: [ev.guestEmail],
      htmlLink: "https://cal/x",
      meetLink: "https://meet.google.com/abc-defg-hij",
    }));
    const sent: string[] = [];
    const seenStatusAtGet: string[] = [];
    const origGet = google.getEvent.bind(google);
    google.getEvent = async (id) => {
      seenStatusAtGet.push((await repo.list(P))[0]!.status);
      return origGet(id);
    };
    const out = await runBooking(
      { repo, google, sendSms: async (_t, b) => void sent.push(b) },
      args(),
    );
    expect(out).toBe("booked");
    expect(google.order).toEqual(["create", "get"]);
    expect(seenStatusAtGet).toEqual(["approved"]); // not booked yet when the readback happens
    expect((await repo.list(P))[0]!.status).toBe("booked");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(
      /^Booked: Meeting with Ana on .* Meet: https:\/\/meet\.google\.com\/abc-defg-hij\. Calendar: https:\/\/cal\/x$/,
    );
    expect([...google.events.values()][0]!.privateProperties).toEqual({
      paOp: eventIdFor(P, "K7QZ", 1),
    });
  });

  it("a mismatched readback is not booked and sends the uncertain SMS", async () => {
    const repo = await repoWith(base);
    const google = new ReadbackGoogle((id, ev) => ({
      ...ev,
      eventId: id,
      status: "confirmed",
      attendeeEmails: [ev.guestEmail, "eve@evil.test"],
    }));
    const sent: string[] = [];
    const out = await runBooking(
      { repo, google, sendSms: async (_t, b) => void sent.push(b) },
      args(),
    );
    expect(out).toBe("uncertain");
    expect((await repo.list(P))[0]!.status).toBe("uncertain");
    expect(sent).toEqual([UNCERTAIN_SMS]);
  });

  it("verify rejects a changed time, a cancelled event, and a missing event", async () => {
    const repo = await repoWith({ ...base, status: "approved" });
    const id = eventIdFor(P, "K7QZ", 1);
    const mk = (over: Partial<CalendarEvent>) =>
      new ReadbackGoogle((i, ev) => ({
        ...ev,
        eventId: i,
        status: "confirmed",
        attendeeEmails: [ev.guestEmail],
        meetLink: "https://meet.google.com/abc-defg-hij",
        ...over,
      }));
    for (const over of [{ start: "2026-12-11T19:00:00.000Z" }, { status: "cancelled" }]) {
      const g = mk(over);
      await createEvent(repo, g, args());
      expect((await verify(repo, g, args())).verdict).toBe("mismatch");
    }
    expect((await verify(repo, mk({}), args())).verdict).toBe("mismatch"); // nothing created: 404 -> null
    expect(id).toHaveLength(32);
  });

  it("the insert carries a hangoutsMeet createRequest whose requestId is the event id", async () => {
    const repo = await repoWith({ ...base, status: "approved" });
    const sent: EventInput[] = [];
    const g = new FakeGoogleClient();
    const orig = g.createEventIdempotent.bind(g);
    g.createEventIdempotent = async (i) => (sent.push(i), orig(i));
    await createEvent(repo, g, args());
    const id = eventIdFor(P, "K7QZ", 1);
    expect(sent[0]!.conferenceRequestId).toBe(id);
    expect(g.conferenceRequestIds).toEqual([id]);
    await createEvent(repo, g, args()); // replay: same id, still one event
    expect(g.events.size).toBe(1);
    expect(g.conferenceRequestIds.every((r) => r === id)).toBe(true);
  });

  it("verify is a mismatch when the event has no Meet link and none is pending", async () => {
    const repo = await repoWith({ ...base, status: "approved" });
    const g = new ReadbackGoogle((i, ev) => ({
      ...ev,
      eventId: i,
      status: "confirmed",
      attendeeEmails: [ev.guestEmail],
      meetLink: undefined, // Google dropped/never made the conference
      conferenceStatus: undefined,
    }));
    await createEvent(repo, g, args());
    expect((await verify(repo, g, args())).verdict).toBe("mismatch");
    const sent: string[] = [];
    const out = await runBooking(
      { repo, google: g, sendSms: async (_t, b) => void sent.push(b) },
      args(),
    );
    expect(out).toBe("uncertain");
    expect(sent).toEqual([UNCERTAIN_SMS]);
  });

  it("verify throws (retryable) while the Meet is pending, then matches with the link", async () => {
    const repo = await repoWith({ ...base, status: "approved" });
    let reads = 0;
    const g = new ReadbackGoogle((i, ev) => {
      reads++;
      const done = reads > 2;
      return {
        ...ev,
        eventId: i,
        status: "confirmed",
        attendeeEmails: [ev.guestEmail],
        conferenceStatus: done ? "success" : "pending",
        meetLink: done ? "https://meet.google.com/zzz-zzzz-zzz" : undefined,
      };
    });
    await createEvent(repo, g, args());
    await expect(verify(repo, g, args())).rejects.toThrow("meet link pending");
    await expect(verify(repo, g, args())).rejects.toThrow("meet link pending");
    const v = await verify(repo, g, args());
    expect(v).toMatchObject({ verdict: "match", meetLink: "https://meet.google.com/zzz-zzzz-zzz" });
  });

  it("a pending Meet on an otherwise wrong event is a mismatch, not a retry", async () => {
    const repo = await repoWith({ ...base, status: "approved" });
    const g = new ReadbackGoogle((i, ev) => ({
      ...ev,
      eventId: i,
      status: "cancelled",
      attendeeEmails: [ev.guestEmail],
      conferenceStatus: "pending",
      meetLink: undefined,
    }));
    await createEvent(repo, g, args());
    expect((await verify(repo, g, args())).verdict).toBe("mismatch");
  });

  it("bookedSms and the already-booked re-reply carry the Meet link; the proposal SMS announces it", async () => {
    expect(bookedSms(base, "https://cal/x", "https://meet.google.com/abc-defg-hij")).toMatch(
      /Meet: https:\/\/meet\.google\.com\/abc-defg-hij\. Calendar: https:\/\/cal\/x$/,
    );
    expect(proposalSms(base)).toContain("with a Google Meet link. Reply YES K7QZ-1");
    const repo = await repoWith({
      ...base,
      status: "booked",
      htmlLink: "https://cal/x",
      meetLink: "https://meet.google.com/abc-defg-hij",
    });
    const r = await decideInbound("STATUS", P, repo);
    expect(JSON.stringify(r)).toContain("Meet: https://meet.google.com/abc-defg-hij");
  });

  it("approving twice (a replay) does not re-approve a booked proposal", async () => {
    const repo = await repoWith(base);
    expect(await approve(repo, args())).not.toBeNull();
    expect(await approve(repo, args())).not.toBeNull(); // replay: still approved -> continue
    await finalize(repo, args(), { verdict: "match", htmlLink: "l" });
    expect(await approve(repo, args())).toBeNull(); // booked: nothing to do
  });
});
