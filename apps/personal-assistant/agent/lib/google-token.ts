// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.

export interface GoogleOAuthEnv {
  readonly clientId: string;
  readonly clientSecret: string;
  /** A string, or a function resolved on every refresh (per-user tokens read from storage). */
  readonly refreshToken: string | (() => Promise<string>);
}

export function googleOAuthFromEnv(
  env: Record<string, string | undefined> = process.env,
): GoogleOAuthEnv {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  const refreshToken = env.GOOGLE_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN are required.",
    );
  }
  return { clientId, clientSecret, refreshToken };
}

const SKEW_MS = 60_000;

/** Returns a function yielding a valid access token: refreshes on demand, caches until expiry (minus 60 s). */
export function createAccessTokenProvider(
  oauth: GoogleOAuthEnv,
  opts: { fetch?: typeof fetch; now?: () => number } = {},
): () => Promise<string> {
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  let cached: { token: string; expiresAt: number } | undefined;
  let inflight: Promise<string> | undefined;

  async function refresh(): Promise<string> {
    const refreshToken =
      typeof oauth.refreshToken === "string" ? oauth.refreshToken : await oauth.refreshToken();
    const res = await doFetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: oauth.clientId,
        client_secret: oauth.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
    if (!res.ok) throw new Error(`Google token refresh failed: HTTP ${res.status}`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error("Google token refresh returned no access_token.");
    cached = { token: body.access_token, expiresAt: now() + (body.expires_in ?? 3600) * 1000 };
    return cached.token;
  }

  return async () => {
    if (cached && now() < cached.expiresAt - SKEW_MS) return cached.token;
    inflight ??= refresh().finally(() => {
      inflight = undefined;
    });
    return inflight;
  };
}
