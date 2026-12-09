// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// provenance: candidate; ttl: 2027-03-01; pinning: true (ported from Go CanonicalPhone, no ratified clause in this repo)
import { describe, expect, it } from "vitest";
import { canonicalPhone, isAllowedPhone, parseAllowedPhones } from "../agent/lib/phone.js";

describe("canonicalPhone (AR rule)", () => {
  it("adds the mobile 9 to +54 + 10 digits not starting with 9", () => {
    expect(canonicalPhone("+541155551234")).toBe("+5491155551234");
  });
  it("leaves numbers already carrying the 9 and other countries unchanged", () => {
    expect(canonicalPhone("+5491155551234")).toBe("+5491155551234");
    expect(canonicalPhone("+18392749118")).toBe("+18392749118");
  });
  it("strips spaces, dashes, dots, parens and sms:/twilio-sms: prefixes", () => {
    expect(canonicalPhone("sms:+54 (11) 5555-1234")).toBe("+5491155551234");
    expect(canonicalPhone("twilio-sms:+1.839.274.9118")).toBe("+18392749118");
  });
  it("is idempotent", () => {
    const once = canonicalPhone("+54 11 5555 1234");
    expect(canonicalPhone(once)).toBe(once);
  });
  it("compares both sides canonicalised", () => {
    const allowed = parseAllowedPhones("+54 9 11 5555-1234, +18392749118");
    expect(isAllowedPhone("+541155551234", allowed)).toBe(true);
    expect(isAllowedPhone("+5491155551234", allowed)).toBe(true);
    expect(isAllowedPhone("+5491199999999", allowed)).toBe(false);
    expect(isAllowedPhone("", allowed)).toBe(false);
  });
});
