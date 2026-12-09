// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// eve-bound wiring: durable session state + the GoogleClient the tools use.
import { defineState } from "eve/context";
import type { AssistantDeps, AssistantStore } from "./assistant.js";
import { getGoogleClient } from "./google-runtime.js";
import type { Thread } from "./google.js";
import type { Proposal } from "./proposals.js";

interface AssistantState {
  threads: Record<string, Thread>;
  proposals: Proposal[];
}

/** Durable per-session state (threads read this session). Proposals are mirrored to Postgres (repo.ts), which the approval intercept reads. */
export const assistantState = defineState<AssistantState>("pa.assistant", () => ({
  threads: {},
  proposals: [],
}));

export const stateStore: AssistantStore = {
  getThread: (ref) => assistantState.get().threads[ref],
  putThread: (t) => assistantState.update((s) => ({ ...s, threads: { ...s.threads, [t.ref]: t } })),
  proposals: () => assistantState.get().proposals,
  putProposals: (next) => assistantState.update((s) => ({ ...s, proposals: [...next] })),
};

/** The caller's principal from the eve session auth ("" when the session is unauthenticated). */
export function principalOf(ctx: {
  session: { auth: { current?: { principalId: string } | null } };
}): string {
  return ctx.session.auth.current?.principalId ?? "";
}

export function assistantDeps(principal: string): AssistantDeps {
  return { google: getGoogleClient(principal), store: stateStore, now: () => new Date() };
}

export { setGoogleClient } from "./google-runtime.js";
