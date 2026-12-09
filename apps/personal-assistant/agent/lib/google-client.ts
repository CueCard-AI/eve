// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Builds the real GoogleClient from env. No eve imports, so workflow steps can load it.
import { createVendoredGoogleClient } from "./google-adapter.js";
import { createAccessTokenProvider, googleOAuthFromEnv } from "./google-token.js";
import type { GoogleClient } from "./google.js";

/** A client for one user: the refresh token is resolved (from storage) on every access-token refresh. */
export function googleClientForUser(
  getRefreshToken: () => Promise<string>,
  env: Record<string, string | undefined> = process.env,
): GoogleClient {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret)
    throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required.");
  return createVendoredGoogleClient(
    createAccessTokenProvider({ clientId, clientSecret, refreshToken: getRefreshToken }),
  );
}

/**
 * GOOGLE_ACCESS_TOKEN (static) is for tests and the kill test against a fake server (GOOGLE_API_BASE);
 * otherwise the access token comes from the refresh token (GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN).
 */
export function googleClientFromEnv(
  env: Record<string, string | undefined> = process.env,
): GoogleClient {
  const fixed = env.GOOGLE_ACCESS_TOKEN;
  const getToken = fixed ? async () => fixed : createAccessTokenProvider(googleOAuthFromEnv(env));
  return createVendoredGoogleClient(getToken);
}
