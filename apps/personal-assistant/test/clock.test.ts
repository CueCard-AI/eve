// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { describe, expect, it } from "vitest";
import { nowInstruction } from "../agent/lib/clock.js";

describe("nowInstruction", () => {
  it("gives the local date, weekday and time in the user's time zone", () => {
    // 2026-12-09 11:07 UTC is 08:07 in Buenos Aires (UTC-3), floored to 08:00.
    const s = nowInstruction(new Date("2026-12-09T11:07:00Z"), "America/Argentina/Buenos_Aires");
    expect(s).toContain("Wednesday");
    expect(s).toContain("2026-12-09");
    expect(s).toContain("08:00");
    expect(s).toContain("GMT-03:00");
  });

  it("crosses midnight in local time, not UTC", () => {
    // 02:30 UTC on the 10th is still the 9th at 23:30 in Buenos Aires.
    const s = nowInstruction(new Date("2026-12-10T02:30:00Z"), "America/Argentina/Buenos_Aires");
    expect(s).toContain("2026-12-09");
    expect(s).toContain("23:30");
  });

  it("is stable within a 15-minute window, so it does not re-enter history on every call", () => {
    const a = nowInstruction(new Date("2026-12-09T11:00:01Z"));
    const b = nowInstruction(new Date("2026-12-09T11:14:59Z"));
    expect(a).toBe(b);
  });
});
