// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { twilioChannel } from "eve/channels/twilio";
import { start } from "eve/workflow/api";
import { decideInbound } from "../lib/approval.js";
import { bookingWorkflow } from "../lib/booking-workflow.js";
import { TWILIO_BASE_ROUTE, TWILIO_MESSAGES_PATH, twilioWebhookUrl } from "../lib/config.js";
import { connectionGate } from "../lib/inbound-gate.js";
import { canonicalPhone, isAllowedPhone, parseAllowedPhones } from "../lib/phone.js";
import { getRepo } from "../lib/repo.js";

const publicUrl = process.env.TWILIO_PUBLIC_URL;
console.log(
  `[personal-assistant] Twilio SMS route: POST ${TWILIO_MESSAGES_PATH}` +
    (publicUrl
      ? ` -> point the number's SmsUrl at ${twilioWebhookUrl(publicUrl)}`
      : " (TWILIO_PUBLIC_URL is not set)"),
);

export default twilioChannel({
  route: TWILIO_BASE_ROUTE,
  credentials: {
    accountSid: () => process.env.TWILIO_ACCOUNT_SID ?? "",
    authToken: () => process.env.TWILIO_AUTH_TOKEN ?? "",
  },
  // Twilio signs the FULL public URL: base + route path, never the local request.url.
  webhookUrl: () => {
    const base = process.env.TWILIO_PUBLIC_URL;
    if (!base) throw new Error("TWILIO_PUBLIC_URL is required to verify Twilio signatures.");
    return twilioWebhookUrl(base);
  },
  publicBaseUrl: () => process.env.TWILIO_PUBLIC_URL ?? "",
  messaging: { from: process.env.TWILIO_FROM_NUMBER },
  // eve's allowFrom is an exact string match, so canonicalising BOTH sides happens in onText.
  allowFrom: "*",
  api: process.env.TWILIO_API_BASE ? { apiBaseUrl: process.env.TWILIO_API_BASE } : undefined,
  onText: async (ctx, message) => {
    if (!isAllowedPhone(message.from, parseAllowedPhones(process.env.PA_ALLOWED_PHONES)))
      return null;
    // One user, one principal: "+5411..." and "+54911..." canonicalise to the same id. Replies still go to the raw From.
    const principal = canonicalPhone(message.from);
    // Approval intercept: runs before the model. Only an exact, current "YES <CODE>-<REV>" books.
    const d = await decideInbound(message.body, principal, getRepo());
    if (d.kind === "ignore") return null;
    if (d.kind === "reply") {
      await ctx.twilio.sendMessage(d.text);
      return null;
    }
    if (d.kind === "book") {
      await start(bookingWorkflow, [{ principal, code: d.code, rev: d.rev, to: message.from }]);
      return null;
    }
    // No Google connection: one SMS with a fresh connect link, and no model turn.
    const gate = await connectionGate(principal);
    if (gate.kind === "reply") {
      await ctx.twilio.sendMessage(gate.text);
      return null;
    }
    return {
      auth: {
        principalId: principal,
        principalType: "user",
        authenticator: "twilio",
        attributes: { to: message.to ?? "", from: message.from },
      },
    };
  },
});
