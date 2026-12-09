// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Drives the real Twilio channel's POST handler: an allowed phone without a Google connection gets one link SMS
// and no model turn (ctx.from(...).send is never reached).
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryConnectionStore, setConnectionStore } from "../agent/lib/google-connections.js";
import { MemoryRepo, setRepo } from "../agent/lib/repo.js";
import { verifyConnectToken } from "../agent/lib/connect-link.js";

const TOKEN = "fake-twilio-auth-token"; // gitleaks:allow
const SECRET = "inbound-test-connect-secret"; // gitleaks:allow
const PUBLIC = "https://pa.example.test";
const saved = { ...process.env };

let post: (req: Request, ctx: unknown) => Promise<Response>;
const sent: { to: string; body: string }[] = [];
let turns = 0;

beforeAll(async () => {
  for (const k of [
    "PA_GOOGLE_MODE",
    "GOOGLE_ACCESS_TOKEN",
    "GOOGLE_REFRESH_TOKEN",
    "PA_GOOGLE_ENV_PRINCIPAL",
  ])
    delete process.env[k];
  Object.assign(process.env, {
    TWILIO_ACCOUNT_SID: "ACfakefakefakefakefakefakefakefake",
    TWILIO_AUTH_TOKEN: TOKEN,
    TWILIO_FROM_NUMBER: "+18392749118",
    TWILIO_PUBLIC_URL: PUBLIC,
    TWILIO_API_BASE: "http://twilio.invalid",
    PA_ALLOWED_PHONES: "+5491155550001,+5491155550002",
    PA_CONNECT_SECRET: SECRET,
  });
  setConnectionStore(new MemoryConnectionStore());
  setRepo(new MemoryRepo());
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const p = new URLSearchParams(String(init?.body));
    sent.push({ to: p.get("To") ?? "", body: p.get("Body") ?? "" });
    return Response.json({ sid: "SMx" }, { status: 201 });
  });
  const mod = await import("../agent/channels/twilio.js");
  const route = (mod.default as any).routes.find(
    (r: any) => r.method === "POST" && r.path.endsWith("/messages"),
  );
  post = route.handler;
});
afterAll(() => {
  vi.unstubAllGlobals();
  process.env = { ...saved };
  setConnectionStore(undefined);
  setRepo(undefined);
});

function inbound(from: string, body: string): Request {
  const url = `${PUBLIC}/eve/v1/twilio/messages`;
  const params = new URLSearchParams({
    From: from,
    To: "+18392749118",
    Body: body,
    MessageSid: "SM1",
    AccountSid: process.env.TWILIO_ACCOUNT_SID!,
  });
  const base =
    url +
    [...params.keys()]
      .sort()
      .map((k) => k + params.get(k))
      .join("");
  const sig = createHmac("sha1", TOKEN).update(base).digest("base64");
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sig },
    body: params,
  });
}

const pending: Promise<unknown>[] = [];
async function drive(from: string, body: string): Promise<Response> {
  const res = await post(inbound(from, body), ctx());
  await Promise.all(pending.splice(0));
  return res;
}

const ctx = () => ({
  from: () => ({
    send: async () => {
      turns++;
      return {};
    },
  }),
  waitUntil: (p: Promise<unknown>) => void pending.push(p),
  params: {},
});

describe("inbound SMS without a Google connection", () => {
  it("sends one connect-link SMS to the sender and starts no model turn", async () => {
    sent.length = 0;
    turns = 0;
    const res = await drive("+541155550002", "hi");
    expect(res.status).toBeLessThan(500);
    expect(turns).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("+541155550002");
    const t = new URL(sent[0]!.body.match(/https?:\/\/\S+/)![0]).searchParams.get("t")!;
    expect(verifyConnectToken(SECRET, t)?.principal).toBe("+5491155550002");
  });
  it("a phone outside the allow-list gets nothing", async () => {
    sent.length = 0;
    await drive("+15550000000", "hi");
    expect(sent).toHaveLength(0);
    expect(turns).toBe(0);
  });
});
