// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// eve-bound wiring: durable session state + the GoogleClient the tools use.
import { defineState } from "eve/context";
import type { AssistantDeps, AssistantStore } from "./assistant.js";
import { FakeGoogleClient } from "./google-fake.js";
import type { GoogleClient, Thread } from "./google.js";
import type { Proposal } from "./proposals.js";

interface AssistantState {
  threads: Record<string, Thread>;
  proposals: Proposal[];
}

/** Durable per-session state (survives crashes and redeploys). F3 reads `proposals` to match YES <CODE>-<REV>. */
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

let googleClient: GoogleClient | undefined;

/**
 * The GoogleClient for this process. PA_GOOGLE_MODE=fake gives the in-memory fake (offline demo).
 * Any other mode needs a real client installed with setGoogleClient (F3 does this with
 * createGoogleAdapter from ./google-adapter.js); until then tools fail loudly instead of guessing.
 */
export function getGoogleClient(): GoogleClient {
  if (googleClient) return googleClient;
  if (process.env.PA_GOOGLE_MODE === "fake") {
    googleClient = new FakeGoogleClient();
    return googleClient;
  }
  throw new Error("No GoogleClient installed: call setGoogleClient(createGoogleAdapter(...)) or set PA_GOOGLE_MODE=fake.");
}

export function setGoogleClient(client: GoogleClient): void {
  googleClient = client;
}

export function assistantDeps(): AssistantDeps {
  return { google: getGoogleClient(), store: stateStore, now: () => new Date() };
}
