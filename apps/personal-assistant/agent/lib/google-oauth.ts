// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Pure helpers for the one-off consent flow (scripts/google-connect.ts). No imports: Node runs it directly.
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

export const OAUTH_CALLBACK_PATH = "/oauth/google/callback";

/** Karthik's decided set (2026-12-09). The first flow never sends Gmail; modify is granted for later use. */
export const GOOGLE_SCOPES: readonly string[] = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.freebusy",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
];

/** The redirect URI registered in the Google client: public base URL + the callback path. */
export function redirectUri(publicUrl: string): string {
  return publicUrl.trim().replace(/\/+$/, "") + OAUTH_CALLBACK_PATH;
}

export function buildAuthUrl(input: { clientId: string; publicUrl: string; state: string }): string {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", input.clientId);
  u.searchParams.set("redirect_uri", redirectUri(input.publicUrl));
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("state", input.state);
  return u.toString();
}

export async function exchangeCode(input: {
  clientId: string;
  clientSecret: string;
  publicUrl: string;
  code: string;
  fetch?: typeof fetch;
}): Promise<{ refreshToken: string }> {
  const res = await (input.fetch ?? fetch)("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      redirect_uri: redirectUri(input.publicUrl),
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`Google code exchange failed: HTTP ${res.status}`);
  const body = (await res.json()) as { refresh_token?: string };
  if (!body.refresh_token) throw new Error("Google returned no refresh_token (revoke the app grant and retry).");
  return { refreshToken: body.refresh_token };
}

/** Writes GOOGLE_REFRESH_TOKEN=... into an env-style file (other lines kept), mode 600. */
export function writeRefreshToken(path: string, refreshToken: string): void {
  const kept = existsSync(path)
    ? readFileSync(path, "utf8").split("\n").filter((l) => l !== "" && !l.startsWith("GOOGLE_REFRESH_TOKEN="))
    : [];
  writeFileSync(path, [...kept, `GOOGLE_REFRESH_TOKEN=${refreshToken}`].join("\n") + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
}
