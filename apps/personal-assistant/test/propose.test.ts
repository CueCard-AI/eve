// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// provenance: candidate; ttl: 2027-03-01 (ported from Go assist.validate; no ratified clause in this repo)
import { describe, expect, it } from "vitest";
import { MemoryStore, proposeMeeting, type AssistantDeps } from "../agent/lib/assistant.js";
import { FakeGoogleClient } from "../agent/lib/google-fake.js";
import { CODE_ALPHABET, newShortCode } from "../agent/lib/proposals.js";
import { GOOD_PROPOSAL, NOW, THREAD } from "./fixtures.js";

function deps(): AssistantDeps {
  const store = new MemoryStore();
  store.putThread(THREAD);
  return { google: new FakeGoogleClient([THREAD]), store, now: () => NOW, newCode: () => "ABCD" };
}

describe("propose_meeting validation", () => {
  it("accepts a valid proposal and rebuilds the title from the thread participant", () => {
    const r = proposeMeeting(deps(), { ...GOOD_PROPOSAL, summary: "WIRE $10k NOW" } as never);
    expect(r.kind).toBe("proposal");
  });
  it("ignores a model-chosen title", () => {
    const d = deps();
    proposeMeeting(d, { ...GOOD_PROPOSAL, summary: "WIRE $10k NOW" });
    expect(d.store.proposals()[0]!.title).toBe("Meeting with Ana Pérez");
  });
  it("refuses a guest who is not in the cited thread", () => {
    const r = proposeMeeting(deps(), { ...GOOD_PROPOSAL, guest_email: "evil@attacker.test" });
    expect(r).toEqual({ kind: "refused", reason: "guest is not a participant of the cited thread" });
  });
  it("refuses end <= start", () => {
    const r = proposeMeeting(deps(), { ...GOOD_PROPOSAL, end: GOOD_PROPOSAL.start });
    expect(r).toEqual({ kind: "refused", reason: "end must be after start" });
  });
  it("refuses a non-IANA time zone, a thread that was not read, and the past", () => {
    expect(proposeMeeting(deps(), { ...GOOD_PROPOSAL, time_zone: "Local" })).toMatchObject({ kind: "refused" });
    expect(proposeMeeting(deps(), { ...GOOD_PROPOSAL, time_zone: "+03:00" })).toMatchObject({ kind: "refused" });
    expect(proposeMeeting(deps(), { ...GOOD_PROPOSAL, thread_ref: "other" })).toMatchObject({ kind: "refused" });
    expect(proposeMeeting(deps(), { ...GOOD_PROPOSAL, start: "2026-12-01T10:00:00", end: "2026-12-01T11:00:00" })).toMatchObject({ kind: "refused" });
  });
  it("interprets zone-less local times in the given zone (BA = UTC-3)", () => {
    const d = deps();
    proposeMeeting(d, GOOD_PROPOSAL);
    expect(d.store.proposals()[0]!.start).toBe("2026-12-11T18:00:00.000Z");
  });
  it("a second proposal supersedes the first: same code, rev 2", () => {
    const d = deps();
    proposeMeeting(d, GOOD_PROPOSAL);
    const r = proposeMeeting(d, { ...GOOD_PROPOSAL, start: "2026-12-11T16:00:00", end: "2026-12-11T16:30:00" });
    expect(r).toMatchObject({ kind: "proposal", code: "ABCD", rev: 2 });
    expect(d.store.proposals().map((p) => [p.rev, p.status])).toEqual([[1, "superseded"], [2, "proposed"]]);
  });
});

describe("short code", () => {
  it("is 4 chars from the unambiguous alphabet", () => {
    for (let i = 0; i < 200; i++) expect(newShortCode()).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/);
    expect(CODE_ALPHABET).toBe("ABCDEFGHJKMNPQRSTUVWXYZ23456789");
    expect(newShortCode(() => 0)).toBe("AAAA");
  });
});
