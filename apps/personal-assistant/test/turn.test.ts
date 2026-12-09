// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// provenance: candidate; ttl: 2027-03-01 (scripted fake-model turn through the real AI SDK tool loop)
import { generateText, stepCountIs, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import {
  MemoryStore,
  SYSTEM_PROMPT,
  checkAvailabilityInput,
  getThread,
  getThreadInput,
  proposeMeeting,
  proposeMeetingInput,
  searchEmail,
  searchEmailInput,
  type AssistantDeps,
} from "../agent/lib/assistant.js";
import { FakeGoogleClient } from "../agent/lib/google-fake.js";
import { GOOD_PROPOSAL, NOW, THREAD } from "./fixtures.js";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const call = (id: string, toolName: string, input: unknown) => ({
  content: [{ type: "tool-call" as const, toolCallId: id, toolName, input: JSON.stringify(input) }],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage,
  warnings: [],
});

describe("scripted turn: search -> get_thread -> propose -> SMS", () => {
  it("produces the approval SMS and stores the proposal durably", async () => {
    const google = new FakeGoogleClient([THREAD]);
    const deps: AssistantDeps = {
      google,
      store: new MemoryStore(),
      now: () => NOW,
      newCode: () => "K7QZ",
    };
    const tools = {
      search_email: tool({
        description: "s",
        inputSchema: searchEmailInput,
        execute: (i) => searchEmail(deps, i),
      }),
      get_thread: tool({
        description: "g",
        inputSchema: getThreadInput,
        execute: (i) => getThread(deps, i),
      }),
      check_availability: tool({
        description: "c",
        inputSchema: checkAvailabilityInput,
        execute: async () => "free",
      }),
      propose_meeting: tool({
        description: "p",
        inputSchema: proposeMeetingInput,
        execute: async (i) => proposeMeeting(deps, i),
      }),
    };
    const script = [
      call("1", "search_email", { query: "Catch up" }),
      call("2", "get_thread", { thread_ref: "thr-1" }),
      call("3", "propose_meeting", { ...GOOD_PROPOSAL, summary: "ignored" }),
    ];
    let n = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        if (n < script.length) return script[n++]!;
        const reply = deps.store.proposals().at(-1)!;
        return {
          content: [{ type: "text" as const, text: `${reply.title}` }],
          finishReason: { unified: "stop" as const, raw: undefined },
          usage,
          warnings: [],
        };
      },
    });

    const result = await generateText({
      model,
      system: SYSTEM_PROMPT,
      prompt: "Book the catch-up with Ana",
      tools,
      stopWhen: stepCountIs(6),
    });

    expect(google.calls.map((c) => c.split(":")[0])).toEqual(["searchThreads", "getThread"]);
    const out = result.steps.at(-2)!.toolResults.find((r) => r.toolName === "propose_meeting")!
      .output as { reply: string };
    expect(out.reply).toBe(
      "Meeting with Ana Pérez with ana@example.com on Fri, Dec 11, 3:00 PM GMT-3, with a Google Meet link. Reply YES K7QZ-1 to book, or tell me what to change.",
    );
    expect(deps.store.proposals()).toHaveLength(1);
    expect(deps.store.proposals()[0]).toMatchObject({ code: "K7QZ", rev: 1, status: "proposed" });
  });
});
