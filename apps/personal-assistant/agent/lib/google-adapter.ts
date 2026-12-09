// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import type { GoogleClient } from "./google.js";

/**
 * Standalone Google functions (the activepieces fork's pa-pilot exports). Each takes the
 * access token first so this file owns the credential and the functions stay stateless.
 */
export interface GoogleFunctions {
  searchThreads(accessToken: string, query: string): ReturnType<GoogleClient["searchThreads"]>;
  getThread(accessToken: string, ref: string): ReturnType<GoogleClient["getThread"]>;
  freeBusy(accessToken: string, startIso: string, endIso: string): ReturnType<GoogleClient["freeBusy"]>;
  createEventIdempotent(accessToken: string, input: Parameters<GoogleClient["createEventIdempotent"]>[0]): ReturnType<GoogleClient["createEventIdempotent"]>;
  getEvent(accessToken: string, eventId: string): ReturnType<GoogleClient["getEvent"]>;
}

/** Binds Google functions to an on-demand access token, yielding the GoogleClient the tools use. */
export function createGoogleAdapter(fns: GoogleFunctions, getAccessToken: () => Promise<string>): GoogleClient {
  return {
    searchThreads: async (q) => fns.searchThreads(await getAccessToken(), q),
    getThread: async (ref) => fns.getThread(await getAccessToken(), ref),
    freeBusy: async (s, e) => fns.freeBusy(await getAccessToken(), s, e),
    createEventIdempotent: async (i) => fns.createEventIdempotent(await getAccessToken(), i),
    getEvent: async (id) => fns.getEvent(await getAccessToken(), id),
  };
}
