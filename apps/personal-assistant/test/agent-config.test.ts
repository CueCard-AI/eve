// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const agentSource = readFileSync(new URL("../agent/agent.ts", import.meta.url), "utf8");

describe("agent tool surface", () => {
  it("turns off eve's default tools (no bash, file or fetch tools for an agent that reads third-party email)", () => {
    expect(agentSource).toMatch(/^\s*defaultTools:\s*false,/m);
  });

  it("ships exactly the five assistant tools and no same-name re-enable of a default tool", () => {
    const tools = readdirSync(new URL("../agent/tools/", import.meta.url)).sort();
    expect(tools).toEqual([
      "ask_clarification.ts",
      "check_availability.ts",
      "get_thread.ts",
      "propose_meeting.ts",
      "search_email.ts",
    ]);
  });
});
