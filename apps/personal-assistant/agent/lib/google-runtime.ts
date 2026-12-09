// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Process-wide GoogleClient. No eve imports: workflow steps load this module too.
import { FakeGoogleClient } from "./google-fake.js";
import { googleClientFromEnv } from "./google-client.js";
import type { GoogleClient } from "./google.js";

let googleClient: GoogleClient | undefined;

/**
 * The GoogleClient for this process. PA_GOOGLE_MODE=fake gives the in-memory fake (offline demo).
 * Otherwise the real client is built from env (vendored activepieces functions); setGoogleClient overrides it.
 */
export function getGoogleClient(): GoogleClient {
  if (googleClient) return googleClient;
  if (process.env.PA_GOOGLE_MODE === "fake") {
    googleClient = new FakeGoogleClient();
    return googleClient;
  }
  if (process.env.GOOGLE_ACCESS_TOKEN || process.env.GOOGLE_REFRESH_TOKEN) {
    googleClient = googleClientFromEnv();
    return googleClient;
  }
  throw new Error(
    "No GoogleClient: set GOOGLE_REFRESH_TOKEN (+ client id/secret), or PA_GOOGLE_MODE=fake, or call setGoogleClient().",
  );
}

export function setGoogleClient(client: GoogleClient): void {
  googleClient = client;
}
