import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createWorld } from "#compiled/@workflow/world-local/index.js";
import { createChannelAddress } from "#channel/channel-address.js";
import { createSession } from "#channel/session.js";
import { SessionNotActiveError } from "#channel/session-not-active-error.js";
import { conversationOf } from "#client/conversation.js";
import { EVE_VERSION_ATTRIBUTE } from "#execution/eve-workflow-attributes.js";
import { registerInProcessRuntime } from "#execution/hosts.js";
import {
  sessionCommandHookToken,
  sessionInboxHookToken,
} from "#execution/session-inbox/address.js";
import { dispatchWorkflowSessionCommand } from "#execution/workflow-runtime.js";
import { resolveInstalledPackageInfo } from "#internal/application/package.js";
import { createTestRuntime } from "#internal/testing/app-harness.js";
import { createTestInProcessRuntime } from "#internal/testing/in-process-runtime.js";
import { markMockModel } from "#internal/mock-model-identity.js";
import { textStreamResult, toolCallsStreamResult } from "#internal/testing/approval-resume.js";
import { getRun, setWorld } from "#internal/workflow/runtime.js";
import type { SessionStreamEvent } from "#protocol/session-event.js";
import { createStreamChecker, type Violation } from "#protocol/session-events/checker.js";
import { encodeLineBytes, isStoredLine } from "#protocol/session-events/envelope.js";
import { schemaViolation } from "#protocol/session-events/schemas.js";
import { createEventReader } from "#protocol/session-lines.js";
import {
  data,
  emptySessionView,
  foldEvents,
  latestData,
} from "#protocol/session-projection/public-view.js";
import { defineDynamic } from "#dynamic/definition.js";
import { defineAgent } from "#public/definitions/agent.js";
import { defineChannel, POST } from "#public/definitions/channel.js";
import { defineHook } from "#public/definitions/hook.js";
import { sessions } from "#public/server/index.js";
import { createBundledRuntimeCompiledArtifactsSource } from "#runtime/compiled-artifacts-source.js";
import { defineTool } from "#tools/definition.js";

async function readAllEvents(
  stream: ReadableStream<SessionStreamEvent>,
): Promise<SessionStreamEvent[]> {
  const reader = stream.getReader();
  const events: SessionStreamEvent[] = [];
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    events.push(next.value);
  }
  return events;
}

async function checkViolations(stream: ReadableStream<unknown>): Promise<Violation[]> {
  const checker = createStreamChecker({ validate: schemaViolation });
  const found: Violation[] = [];
  let position = 0;
  for await (const record of stream) {
    if (!isStoredLine(record)) throw new Error(`Line ${position} is not a stored line.`);
    found.push(...checker.check(record, position++));
  }
  return found;
}

describe("custom data events integration", () => {
  it("streams custom data from hooks, tools, and server Session.emitData without triggering wildcard hooks", async () => {
    const wildcardSeen: string[] = [];
    let callCount = 0;
    const model = markMockModel(
      new MockLanguageModelV4({
        doStream: async () => {
          callCount += 1;
          if (callCount === 1) {
            return toolCallsStreamResult([
              {
                input: JSON.stringify({ topic: "billing" }),
                toolCallId: "call_1",
                toolName: "investigate",
              },
            ]);
          }
          return textStreamResult("Investigation complete.");
        },
      }),
    );

    const investigate = defineTool({
      description: "Investigate a topic",
      inputSchema: z.object({ topic: z.string() }),
      async execute({ topic }, ctx) {
        ctx.emitData("preamble", { text: `Checking ${topic}...` }, { id: "p1" });
        ctx.emitData("preamble", { text: `Verified ${topic}.` }, { id: "p1" });
        return { ok: true };
      },
    });

    const titleHook = defineHook({
      events: {
        "delivery.consumed": async (_event, ctx) => {
          ctx.emitData("session-title", { title: "Hook title" }, { id: "current" });
          await sessions.emitData(
            ctx.session.id,
            "background-tag",
            { tag: "from-eve-server" },
            { id: "tag" },
          );
        },
        "*": (event) => {
          wildcardSeen.push(event.type);
        },
      },
    });

    const test = await createTestRuntime({
      agent: {
        definition: defineAgent({
          model: defineDynamic(() => ({ model, modelContextWindowTokens: 200_000 })),
        }),
        name: "custom-data-agent",
      },
      hooks: { title: titleHook },
      tools: { investigate },
    });

    await test.run(async () => {
      const runtime = createTestInProcessRuntime({
        compiledArtifactsSource: createBundledRuntimeCompiledArtifactsSource(),
      });
      const unregisterRuntime = registerInProcessRuntime(runtime);
      try {
        const channelAddress = createChannelAddress({
          adapter: { kind: "http" },
          channelName: "http",
          continuationToken: "custom-data-session",
          runtime,
        });

        const delivery = await channelAddress.send("Check billing", { auth: null });
        await delivery.result();

        const initialEvents = await readAllEvents(
          await runtime.getEventStream(delivery.sessionId, { follow: false }),
        );
        expect(latestData(foldEvents(emptySessionView(), initialEvents), "session-title")).toEqual({
          title: "Hook title",
        });

        const session = createSession(delivery.sessionId, runtime, {
          channelKind: "http",
          channelName: "http",
        });

        await session.emitData(
          "session-title",
          { title: "Updated server title" },
          { id: "current" },
        );

        let events: SessionStreamEvent[] = [];
        await vi.waitFor(async () => {
          events = await readAllEvents(
            await runtime.getEventStream(delivery.sessionId, { follow: false }),
          );
          expect(latestData(foldEvents(emptySessionView(), events), "session-title")).toEqual({
            title: "Updated server title",
          });
        });
        const streamViolations = await checkViolations(
          await runtime.getLineStream(delivery.sessionId, { follow: false }),
        );
        expect(streamViolations).toEqual([]);

        expect(wildcardSeen).not.toContain("data.emitted");

        const view = foldEvents(emptySessionView(), events);
        expect(latestData(view, "session-title")).toEqual({ title: "Updated server title" });
        expect(latestData(view, "background-tag")).toEqual({ tag: "from-eve-server" });
        expect(data(view, { kind: "session-title" })).toHaveLength(1);

        expect(callCount).toBe(2);
        const turnStarted = events.find((event) => event.type === "turn.started");
        expect(turnStarted).toBeDefined();
        const turnId = (turnStarted!.data as { readonly turnId: string }).turnId;
        expect(data(view, { kind: "preamble", turnId })).toMatchObject([
          { id: "p1", kind: "preamble", turnId, value: { text: "Verified billing." } },
        ]);

        const conversation = conversationOf(events);
        const assistantParts = conversation.messages
          .filter((message) => message.role === "assistant")
          .flatMap((message) => message.parts);
        expect(assistantParts.filter((part) => part.type === "data")).toEqual([
          {
            id: "p1",
            kind: "preamble",
            stepIndex: 0,
            type: "data",
            value: { text: "Verified billing." },
          },
        ]);

        await session.end();
        await expect(session.emitData("session-title", { title: "Late" })).rejects.toBeInstanceOf(
          SessionNotActiveError,
        );
      } finally {
        unregisterRuntime();
        await runtime.dispose();
      }
    });
  });

  it("delivers sessions.emitData() to live subscribers before an in-flight model step settles", async () => {
    let signalModelStarted!: () => void;
    const modelStarted = new Promise<void>((resolve) => {
      signalModelStarted = resolve;
    });
    let releaseModel!: () => void;
    const modelGate = new Promise<void>((resolve) => {
      releaseModel = resolve;
    });
    let modelSettledBeforeData = false;
    let modelDone = false;

    const model = markMockModel(
      new MockLanguageModelV4({
        doStream: async () => {
          signalModelStarted();
          await modelGate;
          modelDone = true;
          return textStreamResult("Done.");
        },
      }),
    );

    const test = await createTestRuntime({
      agent: {
        definition: defineAgent({
          model: defineDynamic(() => ({ model, modelContextWindowTokens: 200_000 })),
        }),
        name: "custom-data-mid-turn-agent",
      },
    });

    await test.run(async () => {
      const runtime = createTestInProcessRuntime({
        compiledArtifactsSource: createBundledRuntimeCompiledArtifactsSource(),
      });
      const unregisterRuntime = registerInProcessRuntime(runtime);
      try {
        const channelAddress = createChannelAddress({
          adapter: { kind: "http" },
          channelName: "http",
          continuationToken: "custom-data-mid-turn",
          runtime,
        });

        const delivery = await channelAddress.send("Generate a title while thinking", {
          auth: null,
        });
        const liveStream = await runtime.getEventStream(delivery.sessionId, { follow: true });
        const reader = liveStream.getReader();

        const liveEvents: SessionStreamEvent[] = [];
        let resolveDataArrived!: () => void;
        const dataArrived = new Promise<void>((resolve) => {
          resolveDataArrived = resolve;
        });

        const pump = (async () => {
          for (let next = await reader.read(); !next.done; next = await reader.read()) {
            liveEvents.push(next.value);
            if (next.value.type === "data.emitted") {
              modelSettledBeforeData = modelDone;
              resolveDataArrived();
            }
          }
        })();

        await modelStarted;
        await sessions.emitData(
          delivery.sessionId,
          "session-title",
          { title: "Ready mid-turn" },
          { id: "current" },
        );
        await dataArrived;

        expect(modelDone).toBe(false);
        expect(modelSettledBeforeData).toBe(false);
        expect(liveEvents.some((event) => event.type === "model.settled")).toBe(false);

        releaseModel();
        await delivery.result();
        await reader.cancel();
        await pump.catch(() => undefined);

        const streamViolations = await checkViolations(
          await runtime.getLineStream(delivery.sessionId, { follow: false }),
        );
        expect(streamViolations).toEqual([]);

        const replayEvents = await readAllEvents(
          await runtime.getEventStream(delivery.sessionId, { follow: false }),
        );
        expect(latestData(foldEvents(emptySessionView(), replayEvents), "session-title")).toEqual({
          title: "Ready mid-turn",
        });
      } finally {
        releaseModel();
        unregisterRuntime();
        await runtime.dispose();
      }
    });
  });

  it("rejects sessions.emitData() called from a session.ended handler without appending after session.ended", async () => {
    let endedHandlerCalled = false;
    let endedEmitError: unknown;
    const endedChannel = defineChannel({
      events: {
        "session.ended": async (_event, ctx) => {
          endedHandlerCalled = true;
          try {
            await sessions.emitData(ctx.session.id, "after-end", { late: true });
          } catch (error) {
            endedEmitError = error;
          }
        },
      },
      routes: [POST("/test", async () => new Response("ok"))],
    });
    const model = markMockModel(
      new MockLanguageModelV4({
        doStream: async () => textStreamResult("Goodbye."),
      }),
    );

    const test = await createTestRuntime({
      agent: {
        definition: defineAgent({
          model: defineDynamic(() => ({ model, modelContextWindowTokens: 200_000 })),
        }),
        name: "custom-data-ended-hook-agent",
      },
      channels: { "custom-ended": endedChannel },
    });

    await test.run(async () => {
      const runtime = createTestInProcessRuntime({
        compiledArtifactsSource: createBundledRuntimeCompiledArtifactsSource(),
      });
      const unregisterRuntime = registerInProcessRuntime(runtime);
      try {
        const channelAddress = createChannelAddress({
          adapter: { kind: "channel:custom-ended" },
          channelName: "custom-ended",
          continuationToken: "custom-data-ended-hook",
          runtime,
        });

        const delivery = await channelAddress.send("Wrap up", { auth: null });
        await delivery.result();

        const session = createSession(delivery.sessionId, runtime, {
          channelKind: "channel:custom-ended",
          channelName: "custom-ended",
        });
        await session.end();

        await vi.waitFor(() => {
          expect(endedHandlerCalled).toBe(true);
        });
        expect(endedEmitError).toBeInstanceOf(SessionNotActiveError);
        expect(
          await checkViolations(await runtime.getLineStream(delivery.sessionId, { follow: false })),
        ).toEqual([]);
        const replayEvents = await readAllEvents(
          await runtime.getEventStream(delivery.sessionId, { follow: false }),
        );
        expect(replayEvents.at(-1)?.type).toBe("session.ended");
      } finally {
        unregisterRuntime();
        await runtime.dispose();
      }
    });
  });

  it("defers sessions.emitData() on a prewarmed unstarted session until session.started lands", async () => {
    const model = markMockModel(
      new MockLanguageModelV4({
        doStream: async () => textStreamResult("Hello!"),
      }),
    );

    const test = await createTestRuntime({
      agent: {
        definition: defineAgent({
          model: defineDynamic(() => ({ model, modelContextWindowTokens: 200_000 })),
        }),
        name: "custom-data-prewarmed-agent",
      },
    });

    await test.run(async () => {
      const runtime = createTestInProcessRuntime({
        compiledArtifactsSource: createBundledRuntimeCompiledArtifactsSource(),
      });
      const unregisterRuntime = registerInProcessRuntime(runtime);
      try {
        const channelAddress = createChannelAddress({
          adapter: { kind: "http" },
          channelName: "http",
          continuationToken: "custom-data-prewarmed",
          runtime,
        });

        const prewarmed = await channelAddress.create({ auth: null });
        await sessions.emitData(
          prewarmed.session.id,
          "session-title",
          { title: "Prewarmed title" },
          { id: "current" },
        );

        const delivery = await channelAddress.send("First message", { auth: null });
        await delivery.result();

        let replayEvents: SessionStreamEvent[] = [];
        await vi.waitFor(async () => {
          replayEvents = await readAllEvents(
            await runtime.getEventStream(prewarmed.session.id, { follow: false }),
          );
          expect(latestData(foldEvents(emptySessionView(), replayEvents), "session-title")).toEqual(
            { title: "Prewarmed title" },
          );
        });
        expect(replayEvents[0]?.type).toBe("session.started");
        expect(
          await checkViolations(
            await runtime.getLineStream(prewarmed.session.id, { follow: false }),
          ),
        ).toEqual([]);
      } finally {
        unregisterRuntime();
        await runtime.dispose();
      }
    });
  });

  it("appends out-of-band data directly to an active Workflow World stream while a step writer stays open", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "eve-custom-data-world-"));
    const world = createWorld({ dataDir });
    setWorld(world);
    try {
      const deploymentId = await world.getDeploymentId();
      const created = await world.events.create(null, {
        eventType: "run_created",
        specVersion: 2,
        eventData: {
          allowReservedAttributes: true,
          attributes: { [EVE_VERSION_ATTRIBUTE]: resolveInstalledPackageInfo().version },
          deploymentId,
          workflowName: "test",
          input: [],
        },
      });
      const runId = created.run!.runId;
      await world.events.create(runId, {
        eventType: "hook_created",
        specVersion: 2,
        correlationId: `hook_${runId}`,
        eventData: {
          token: sessionInboxHookToken(sessionCommandHookToken(runId)),
          metadata: new TextEncoder().encode(`devl${JSON.stringify([{ sessionId: 1 }, runId])}`),
        },
      });

      const stepOps: Promise<void>[] = [];
      const stepWriter = getRun(runId).getWritable<Uint8Array>({ ops: stepOps }).getWriter();
      const at = "2026-12-08T00:00:00.000Z";
      await stepWriter.write(
        encodeLineBytes({
          at,
          facts: [{ type: "session.started", data: {} }],
        }),
      );

      const readable = getRun(runId).getReadable<Uint8Array>();
      const reader = readable.getReader();
      const decoder = new TextDecoder();

      const firstChunk = await reader.read();
      expect(firstChunk.done).toBe(false);

      const emitResult = await dispatchWorkflowSessionCommand({
        sessionId: runId,
        command: {
          kind: "emit-data",
          data: {
            kind: "session-title",
            value: { title: "World mid-turn" },
            id: "current",
          },
        },
      });
      expect(emitResult).toMatchObject({ status: "accepted", sessionId: runId });

      const secondChunk = await reader.read();
      expect(secondChunk.done).toBe(false);
      const emittedLine = JSON.parse(decoder.decode(secondChunk.value).trim()) as unknown;
      expect(emittedLine).toMatchObject({
        outOfBand: true,
        facts: [
          {
            type: "data.emitted",
            data: { kind: "session-title", id: "current", value: { title: "World mid-turn" } },
          },
        ],
      });

      await stepWriter.write(
        encodeLineBytes({
          at,
          facts: [{ type: "session.ended", data: { outcome: "completed" } }],
        }),
      );
      await stepWriter.close();
      await Promise.all(stepOps);

      const thirdChunk = await reader.read();
      expect(thirdChunk.done).toBe(false);
      expect((await reader.read()).done).toBe(true);

      const checker = createStreamChecker({ validate: schemaViolation });
      const eventReader = createEventReader();
      const rawLines = [firstChunk.value, secondChunk.value, thirdChunk.value].map((chunk) =>
        JSON.parse(decoder.decode(chunk).trim()),
      );
      const allEvents: SessionStreamEvent[] = [];
      const violations: Violation[] = [];
      rawLines.forEach((raw, index) => {
        if (!isStoredLine(raw)) throw new Error(`Line ${index} is not a stored line.`);
        violations.push(...checker.check(raw, index));
        allEvents.push(...eventReader.read(raw, index));
      });
      expect(violations).toEqual([]);
      expect(latestData(foldEvents(emptySessionView(), allEvents), "session-title")).toEqual({
        title: "World mid-turn",
      });

      const lateResult = await dispatchWorkflowSessionCommand({
        sessionId: runId,
        command: {
          kind: "emit-data",
          data: {
            kind: "session-title",
            value: { title: "After close" },
            id: "current",
          },
        },
      });
      expect(lateResult).toEqual({ status: "no_active_session" });
    } finally {
      setWorld(undefined);
      await world.close?.();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
