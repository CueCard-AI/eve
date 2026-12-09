// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Signed, stateless connect links + PKCE. Imports only node:*, so scripts/connect-link.ts runs it directly.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** App route that starts the Google consent for a signed token. */
export const GOOGLE_CONNECT_PATH = "/eve/v1/google/connect";
/** App route the callback is served on. The reverse proxy rewrites the public /oauth/google/callback to this. */
export const GOOGLE_CALLBACK_ROUTE = "/eve/v1/google/callback";
export const CONNECT_TTL_MS = 15 * 60 * 1000;

const b64u = (b: Buffer): string => b.toString("base64url");
const mac = (secret: string, data: string): Buffer =>
  createHmac("sha256", secret).update(data).digest();

export interface ConnectClaims {
  readonly principal: string;
  readonly expiresAt: number;
  readonly nonce: string;
}

export function signConnectToken(
  secret: string,
  principal: string,
  now: number = Date.now(),
  nonce: string = b64u(randomBytes(16)),
): string {
  if (!secret) throw new Error("PA_CONNECT_SECRET is required.");
  const payload = b64u(
    Buffer.from(JSON.stringify({ p: principal, e: now + CONNECT_TTL_MS, n: nonce })),
  );
  return `${payload}.${b64u(mac(secret, "connect:" + payload))}`;
}

/** Returns the claims, or null for any malformed, tampered, wrong-secret or expired token. */
export function verifyConnectToken(
  secret: string,
  token: string,
  now: number = Date.now(),
): ConnectClaims | null {
  if (!secret || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts as [string, string];
  const want = mac(secret, "connect:" + payload);
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      p?: unknown;
      e?: unknown;
      n?: unknown;
    };
    if (typeof c.p !== "string" || c.p === "" || typeof c.e !== "number" || typeof c.n !== "string")
      return null;
    if (!Number.isFinite(c.e) || c.e > now + CONNECT_TTL_MS) return null; // never trust a far-future expiry
    if (now >= c.e) return null;
    return { principal: c.p, expiresAt: c.e, nonce: c.n };
  } catch {
    return null;
  }
}

/** PKCE verifier derived from the secret and the token's nonce: nothing is stored between the two requests. */
export function pkceVerifier(secret: string, nonce: string): string {
  return b64u(mac(secret, "pkce:" + nonce));
}

export function pkceChallenge(verifier: string): string {
  return b64u(createHash("sha256").update(verifier).digest());
}

export function buildConnectLink(input: {
  publicUrl: string;
  secret: string;
  principal: string;
  now?: number;
}): string {
  const base = input.publicUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) throw new Error("TWILIO_PUBLIC_URL must be an http(s) URL.");
  const t = signConnectToken(input.secret, input.principal, input.now);
  return `${base}${GOOGLE_CONNECT_PATH}?t=${t}`;
}
