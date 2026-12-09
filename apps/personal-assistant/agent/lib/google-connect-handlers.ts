// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// The two HTTP handlers behind the signed connect link. Pure: every dependency is injected. Never logs or renders
// tokens, codes, state or the link; failures log a fixed reason code only.
import {
  GOOGLE_CALLBACK_ROUTE,
  pkceChallenge,
  pkceVerifier,
  verifyConnectToken,
} from "./connect-link.js";
import { dropGoogleClient } from "./google-runtime.js";
import { saveConnection, type ConnectionStore } from "./google-connections.js";
import { buildAuthUrl, exchangeCode, GOOGLE_SCOPES } from "./google-oauth.js";

export { GOOGLE_CALLBACK_ROUTE };

const HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer" } as const;

function bad(
  reason: string,
  message = "This link is invalid or has expired. Text the assistant to get a new one.",
): Response {
  console.error(`[personal-assistant] google connect refused: ${reason}`);
  return new Response(message, {
    status: 400,
    headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" },
  });
}

const escapeHtml = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

export interface ConnectDeps {
  readonly secret: string;
  readonly clientId: string;
  readonly publicUrl: string;
  readonly now?: () => number;
}

export function handleConnect(url: URL, deps: ConnectDeps): Response {
  const t = url.searchParams.get("t") ?? "";
  const claims = verifyConnectToken(deps.secret, t, deps.now?.());
  if (!claims) return bad("connect-token");
  const location = buildAuthUrl({
    clientId: deps.clientId,
    publicUrl: deps.publicUrl,
    state: t,
    codeChallenge: pkceChallenge(pkceVerifier(deps.secret, claims.nonce)),
  });
  return new Response(null, { status: 302, headers: { ...HEADERS, location } });
}

export interface CallbackDeps extends ConnectDeps {
  readonly clientSecret: string;
  readonly store: ConnectionStore;
  readonly key: () => Buffer;
  readonly fetch?: typeof fetch;
}

export async function handleCallback(url: URL, deps: CallbackDeps): Promise<Response> {
  const claims = verifyConnectToken(deps.secret, url.searchParams.get("state") ?? "", deps.now?.());
  if (!claims) return bad("state");
  const code = url.searchParams.get("code");
  if (url.searchParams.get("error") || !code) return bad("no-code");
  try {
    const f = deps.fetch ?? fetch;
    const tok = await exchangeCode({
      clientId: deps.clientId,
      clientSecret: deps.clientSecret,
      publicUrl: deps.publicUrl,
      code,
      codeVerifier: pkceVerifier(deps.secret, claims.nonce),
      fetch: f,
    });
    const granted = new Set(tok.scope.split(/\s+/).filter(Boolean));
    if (GOOGLE_SCOPES.some((s) => !granted.has(s)))
      return bad(
        "scopes",
        "Not all requested permissions were granted. Text the assistant for a new link and allow every permission.",
      );
    const ui = await f("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${tok.accessToken}` },
    });
    if (!ui.ok) return bad("userinfo");
    const email = ((await ui.json()) as { email?: unknown }).email;
    if (typeof email !== "string" || email === "") return bad("userinfo-email");
    await saveConnection(deps.store, deps.key(), {
      principal: claims.principal,
      googleEmail: email,
      refreshToken: tok.refreshToken,
      scopes: [...granted].sort().join(" "),
      now: new Date(deps.now?.() ?? Date.now()),
    });
    dropGoogleClient(claims.principal);
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>Connected</title><p>Connected as ${escapeHtml(email)}. Text the assistant now.</p>`,
      { status: 200, headers: { ...HEADERS, "content-type": "text/html; charset=utf-8" } },
    );
  } catch {
    return bad("exchange-or-store");
  }
}
