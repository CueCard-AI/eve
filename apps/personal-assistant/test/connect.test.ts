// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { createHmac, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildConnectLink,
  CONNECT_TTL_MS,
  pkceChallenge,
  pkceVerifier,
  signConnectToken,
  verifyConnectToken,
} from "../agent/lib/connect-link.js";
import { handleCallback, handleConnect } from "../agent/lib/google-connect-handlers.js";
import {
  MemoryConnectionStore,
  resolveRefreshToken,
  saveConnection,
  setConnectionStore,
} from "../agent/lib/google-connections.js";
import { GOOGLE_SCOPES } from "../agent/lib/google-oauth.js";
import { getGoogleClient, setGoogleClient } from "../agent/lib/google-runtime.js";
import { connectionGate } from "../agent/lib/inbound-gate.js";
import { decryptToken, encryptToken } from "../agent/lib/token-crypto.js";

const SECRET = "test-connect-secret-not-real"; // gitleaks:allow
const KEY = randomBytes(32);
const KEY_B64 = KEY.toString("base64");
const A = "+5491155550001";
const B = "+5491155550002";
const NOW = 1_800_000_000_000;
const PUBLIC = "https://pa.example.test";

describe("connect token", () => {
  it("round-trips principal and nonce", () => {
    const t = signConnectToken(SECRET, A, NOW);
    expect(verifyConnectToken(SECRET, t, NOW + 1000)?.principal).toBe(A);
  });
  it("rejects a tampered payload", () => {
    const t = signConnectToken(SECRET, A, NOW);
    const [p, s] = t.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ p: B, e: NOW + CONNECT_TTL_MS, n: "x" })).toString(
      "base64url",
    );
    expect(verifyConnectToken(SECRET, `${forged}.${s}`, NOW)).toBeNull();
    expect(verifyConnectToken(SECRET, `${p}.${s.slice(0, -2)}AA`, NOW)).toBeNull();
  });
  it("rejects an expired token", () => {
    const t = signConnectToken(SECRET, A, NOW);
    expect(verifyConnectToken(SECRET, t, NOW + CONNECT_TTL_MS)).toBeNull();
    expect(verifyConnectToken(SECRET, t, NOW + CONNECT_TTL_MS - 1)).not.toBeNull();
  });
  it("rejects a validly signed token whose expiry is beyond the 15 minute window", () => {
    const far = signConnectToken(SECRET, A, NOW + 10 * CONNECT_TTL_MS); // signed expiry = NOW + 11 ttl
    expect(verifyConnectToken(SECRET, far, NOW)).toBeNull();
  });
  it("rejects a validly signed token with a non-finite expiry", () => {
    const payload = Buffer.from('{"p":"' + A + '","e":1e999,"n":"x"}').toString("base64url");
    const sig = createHmac("sha256", SECRET)
      .update("connect:" + payload)
      .digest("base64url");
    expect(verifyConnectToken(SECRET, `${payload}.${sig}`, NOW)).toBeNull();
  });
  it("rejects the wrong secret", () => {
    expect(verifyConnectToken("other-secret", signConnectToken(SECRET, A, NOW), NOW)).toBeNull();
  });
  it("derives a stable PKCE verifier per nonce", () => {
    expect(pkceVerifier(SECRET, "n1")).toBe(pkceVerifier(SECRET, "n1"));
    expect(pkceVerifier(SECRET, "n1")).not.toBe(pkceVerifier(SECRET, "n2"));
    expect(pkceVerifier(SECRET, "n1")).toHaveLength(43);
  });
});

describe("token crypto", () => {
  it("round-trips", () => {
    expect(decryptToken(KEY, A, encryptToken(KEY, A, "rt-123"))).toBe("rt-123");
  });
  it("fails with a wrong AAD (row copied to another principal)", () => {
    expect(() => decryptToken(KEY, B, encryptToken(KEY, A, "rt-123"))).toThrow();
  });
  it("fails with a wrong key", () => {
    expect(() => decryptToken(randomBytes(32), A, encryptToken(KEY, A, "rt-123"))).toThrow();
  });
});

const deps = (store: MemoryConnectionStore, fetchFn: typeof fetch) => ({
  secret: SECRET,
  clientId: "cid",
  clientSecret: "csecret",
  publicUrl: PUBLIC,
  store,
  key: () => KEY,
  fetch: fetchFn,
  now: () => NOW,
});

function googleFetch(scope: string, email = "ann@example.com") {
  const calls: { url: string; body?: string }[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, body: init?.body ? String(init.body) : undefined });
    if (u.includes("oauth2.googleapis.com/token"))
      return Response.json({ refresh_token: "rt-A", access_token: "at-A", scope });
    return Response.json({ email });
  }) as typeof fetch;
  return { fn, calls };
}

describe("connect route", () => {
  it("redirects a valid token to Google with PKCE S256, offline, consent, state", () => {
    const t = signConnectToken(SECRET, A, NOW);
    const res = handleConnect(new URL(`${PUBLIC}/eve/v1/google/connect?t=${t}`), {
      secret: SECRET,
      clientId: "cid",
      publicUrl: PUBLIC,
      now: () => NOW,
    });
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
    const claims = verifyConnectToken(SECRET, t, NOW)!;
    expect(loc.searchParams.get("code_challenge")).toBe(
      pkceChallenge(pkceVerifier(SECRET, claims.nonce)),
    );
    expect(loc.searchParams.get("state")).toBe(t);
    expect(loc.searchParams.get("access_type")).toBe("offline");
    expect(loc.searchParams.get("prompt")).toBe("consent");
    expect(loc.searchParams.get("redirect_uri")).toBe(`${PUBLIC}/oauth/google/callback`);
  });
  it("refuses a bad token with 400", () => {
    const res = handleConnect(new URL(`${PUBLIC}/eve/v1/google/connect?t=garbage`), {
      secret: SECRET,
      clientId: "cid",
      publicUrl: PUBLIC,
      now: () => NOW,
    });
    expect(res.status).toBe(400);
  });
});

describe("callback", () => {
  const url = (state: string) =>
    new URL(`${PUBLIC}/eve/v1/google/callback?code=thecode&state=${state}`);
  it("stores an encrypted token, sends the PKCE verifier, shows the email", async () => {
    const store = new MemoryConnectionStore();
    const g = googleFetch(GOOGLE_SCOPES.join(" "), "ann@example.com");
    const t = signConnectToken(SECRET, A, NOW);
    const res = await handleCallback(url(t), deps(store, g.fn));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Connected as ann@example.com. Text the assistant now.");
    const row = (await store.get(A))!;
    expect(row.refreshTokenCt).not.toContain("rt-A");
    expect(decryptToken(KEY, A, row.refreshTokenCt)).toBe("rt-A");
    const verifier = pkceVerifier(SECRET, verifyConnectToken(SECRET, t, NOW)!.nonce);
    expect(new URLSearchParams(g.calls[0]!.body).get("code_verifier")).toBe(verifier);
  });
  it("refuses a bad state and stores nothing", async () => {
    const store = new MemoryConnectionStore();
    const g = googleFetch(GOOGLE_SCOPES.join(" "));
    const res = await handleCallback(url("garbage"), deps(store, g.fn));
    expect(res.status).toBe(400);
    expect(store.rows.size).toBe(0);
    expect(g.calls).toHaveLength(0);
  });
  it("refuses an expired state and stores nothing", async () => {
    const store = new MemoryConnectionStore();
    const g = googleFetch(GOOGLE_SCOPES.join(" "));
    const t = signConnectToken(SECRET, A, NOW - CONNECT_TTL_MS - 1);
    expect((await handleCallback(url(t), deps(store, g.fn))).status).toBe(400);
    expect(store.rows.size).toBe(0);
  });
  it("refuses when a scope is missing and stores nothing", async () => {
    const store = new MemoryConnectionStore();
    const g = googleFetch(GOOGLE_SCOPES.slice(1).join(" "));
    const res = await handleCallback(url(signConnectToken(SECRET, A, NOW)), deps(store, g.fn));
    expect(res.status).toBe(400);
    expect(store.rows.size).toBe(0);
  });
  it("error bodies never contain the token, code or state", async () => {
    const store = new MemoryConnectionStore();
    const t = signConnectToken(SECRET, A, NOW);
    const res = await handleCallback(url(t), deps(store, googleFetch("openid").fn));
    const body = await res.text();
    for (const secret of [t, "thecode", "rt-A", "at-A"]) expect(body).not.toContain(secret);
  });
});

describe("isolation", () => {
  const saved = { ...process.env };
  const store = new MemoryConnectionStore();
  let refreshSeen: string[];
  let bearerSeen: string[];

  beforeEach(async () => {
    for (const k of ["PA_GOOGLE_MODE", "GOOGLE_ACCESS_TOKEN"]) delete process.env[k];
    Object.assign(process.env, {
      PA_TOKEN_KEY: KEY_B64,
      GOOGLE_CLIENT_ID: "cid",
      GOOGLE_CLIENT_SECRET: "csecret",
      GOOGLE_REFRESH_TOKEN: "rt-ENV",
      PA_GOOGLE_ENV_PRINCIPAL: "+5491155550009",
    });
    setGoogleClient(undefined);
    store.rows.clear();
    setConnectionStore(store);
    await saveConnection(store, KEY, {
      principal: A,
      googleEmail: "a@x.test",
      refreshToken: "rt-A",
      scopes: "s",
    });
    await saveConnection(store, KEY, {
      principal: B,
      googleEmail: "b@x.test",
      refreshToken: "rt-B",
      scopes: "s",
    });
    refreshSeen = [];
    bearerSeen = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes("oauth2.googleapis.com/token")) {
        const rt = new URLSearchParams(String(init?.body)).get("refresh_token")!;
        refreshSeen.push(rt);
        return Response.json({ access_token: "at-" + rt, expires_in: 3600 });
      }
      bearerSeen.push(new Headers(init?.headers).get("authorization") ?? "");
      return Response.json({ calendars: { primary: { busy: [] } } });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...saved };
    setConnectionStore(undefined);
    setGoogleClient(undefined);
  });

  it("phone B's calls use B's token, never A's or the env one", async () => {
    await getGoogleClient(A)
      .freeBusy("2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z")
      .catch(() => undefined);
    await getGoogleClient(B)
      .freeBusy("2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z")
      .catch(() => undefined);
    expect(refreshSeen).toEqual(["rt-A", "rt-B"]);
    expect(bearerSeen).toEqual(["Bearer at-rt-A", "Bearer at-rt-B"]);
  });
  it("caches one client per principal", () => {
    expect(getGoogleClient(A)).toBe(getGoogleClient(A));
    expect(getGoogleClient(A)).not.toBe(getGoogleClient(B));
  });
  it("env token is used only for PA_GOOGLE_ENV_PRINCIPAL", async () => {
    const C = "+5491155550003";
    store.rows.clear();
    expect(await resolveRefreshToken("+5491155550009", { store })).toBe("rt-ENV");
    expect(await resolveRefreshToken(C, { store })).toBeNull();
    expect(
      await resolveRefreshToken("", { store, env: { GOOGLE_REFRESH_TOKEN: "rt-ENV" } }),
    ).toBeNull();
    await expect(
      getGoogleClient(C).freeBusy("2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z"),
    ).rejects.toThrow();
    expect(refreshSeen).toEqual([]);
  });
  it("env principal is canonicalised; a stored row wins over the env token", async () => {
    process.env.PA_GOOGLE_ENV_PRINCIPAL = "+541155550009"; // Twilio form, no mobile 9
    expect(await resolveRefreshToken("+5491155550009", { store })).toBe("rt-ENV");
    await saveConnection(store, KEY, {
      principal: "+5491155550009",
      googleEmail: "e@x.test",
      refreshToken: "rt-OWN",
      scopes: "s",
    });
    expect(await resolveRefreshToken("+5491155550009", { store })).toBe("rt-OWN");
  });
  it("a row copied to another principal does not decrypt", async () => {
    store.rows.set(B, { ...(await store.get(A))!, principal: B });
    await expect(resolveRefreshToken(B, { store })).rejects.toThrow();
  });
  it("PA_GOOGLE_MODE=fake and GOOGLE_ACCESS_TOKEN still work without a connection", async () => {
    store.rows.clear();
    process.env.PA_GOOGLE_MODE = "fake";
    expect(getGoogleClient("+5490000000000")).toBeDefined();
    expect((await connectionGate("+5490000000000", { store })).kind).toBe("ok");
    delete process.env.PA_GOOGLE_MODE;
    setGoogleClient(undefined);
    process.env.GOOGLE_ACCESS_TOKEN = "static";
    expect((await connectionGate("+5490000000000", { store })).kind).toBe("ok");
  });
});

describe("inbound gate", () => {
  const env = { TWILIO_PUBLIC_URL: PUBLIC, PA_CONNECT_SECRET: SECRET, PA_TOKEN_KEY: KEY_B64 };
  it("a phone with no connection gets one link reply for its own principal", async () => {
    const d = await connectionGate(B, { store: new MemoryConnectionStore(), env, now: NOW });
    expect(d.kind).toBe("reply");
    if (d.kind !== "reply") return;
    const t = new URL(d.text.match(/https?:\/\/\S+/)![0]).searchParams.get("t")!;
    expect(verifyConnectToken(SECRET, t, NOW)?.principal).toBe(B);
    expect(d.text).toContain(`${PUBLIC}/eve/v1/google/connect?t=`);
  });
  it("a connected phone passes", async () => {
    const store = new MemoryConnectionStore();
    await saveConnection(store, KEY, {
      principal: A,
      googleEmail: "a@x.test",
      refreshToken: "rt-A",
      scopes: "s",
    });
    expect((await connectionGate(A, { store, env })).kind).toBe("ok");
  });
  it("the env principal passes on the env token; any other phone gets a link", async () => {
    const e = { ...env, GOOGLE_REFRESH_TOKEN: "rt-ENV", PA_GOOGLE_ENV_PRINCIPAL: A };
    const store = new MemoryConnectionStore();
    expect((await connectionGate(A, { store, env: e })).kind).toBe("ok");
    expect((await connectionGate(B, { store, env: e })).kind).toBe("reply");
  });
  it("buildConnectLink shape", () => {
    expect(
      buildConnectLink({ publicUrl: PUBLIC + "/", secret: SECRET, principal: A, now: NOW }),
    ).toMatch(/^https:\/\/pa\.example\.test\/eve\/v1\/google\/connect\?t=[\w-]+\.[\w-]+$/);
  });
});
