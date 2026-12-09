// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Per-principal GoogleClient cache. No eve imports: workflow steps load this module too.
import { FakeGoogleClient } from "./google-fake.js";
import { googleClientForUser, googleClientFromEnv } from "./google-client.js";
import { googleIsStubbed, resolveRefreshToken } from "./google-connections.js";
import type { GoogleClient } from "./google.js";

let override: GoogleClient | undefined;
let stubbed: GoogleClient | undefined;
const perPrincipal = new Map<string, GoogleClient>();

/**
 * The GoogleClient for `principal`. PA_GOOGLE_MODE=fake gives the in-memory fake and GOOGLE_ACCESS_TOKEN a static
 * token (tests, kill test): both ignore the principal. Otherwise each principal gets its own client, whose refresh
 * token is its own stored one (or the env token for PA_GOOGLE_ENV_PRINCIPAL only). setGoogleClient overrides all.
 */
export function getGoogleClient(principal: string): GoogleClient {
  if (override) return override;
  if (process.env.PA_GOOGLE_MODE === "fake") return (stubbed ??= new FakeGoogleClient());
  if (process.env.GOOGLE_ACCESS_TOKEN) return (stubbed ??= googleClientFromEnv());
  if (!principal) throw new Error("No authenticated user: cannot pick a Google connection.");
  let c = perPrincipal.get(principal);
  if (!c) {
    c = googleClientForUser(async () => {
      const t = await resolveRefreshToken(principal);
      if (!t) throw new Error("Google is not connected for this user.");
      return t;
    });
    perPrincipal.set(principal, c);
  }
  return c;
}

export function setGoogleClient(client: GoogleClient | undefined): void {
  override = client;
  stubbed = undefined;
  perPrincipal.clear();
}

/** Forget a principal's cached client (after a reconnect, so the cached access token is not reused). */
export function dropGoogleClient(principal: string): void {
  perPrincipal.delete(principal);
}

export { googleIsStubbed };
