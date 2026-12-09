// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Inbound SMS gate: a principal with no usable Google connection gets a connect link and no model turn.
import { buildConnectLink } from "./connect-link.js";
import {
  googleIsStubbed,
  resolveRefreshToken,
  type ConnectionStore,
} from "./google-connections.js";

export type GateDecision = { kind: "ok" } | { kind: "reply"; text: string };

export async function connectionGate(
  principal: string,
  opts: { store?: ConnectionStore; env?: Record<string, string | undefined>; now?: number } = {},
): Promise<GateDecision> {
  const env = opts.env ?? process.env;
  if (googleIsStubbed(env)) return { kind: "ok" };
  if ((await resolveRefreshToken(principal, { store: opts.store, env })) !== null)
    return { kind: "ok" };
  const link = buildConnectLink({
    publicUrl: env.TWILIO_PUBLIC_URL ?? "",
    secret: env.PA_CONNECT_SECRET ?? "",
    principal,
    now: opts.now,
  });
  return {
    kind: "reply",
    text: `Connect your Google account to start (link valid 15 min): ${link}`,
  };
}
