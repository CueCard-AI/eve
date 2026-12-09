// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { twilioChannel } from "eve/channels/twilio";
import { TWILIO_BASE_ROUTE, TWILIO_MESSAGES_PATH, twilioWebhookUrl } from "../lib/config.js";
import { isAllowedPhone, parseAllowedPhones } from "../lib/phone.js";

const publicUrl = process.env.TWILIO_PUBLIC_URL;
console.log(
  `[personal-assistant] Twilio SMS route: POST ${TWILIO_MESSAGES_PATH}` +
    (publicUrl ? ` -> point the number's SmsUrl at ${twilioWebhookUrl(publicUrl)}` : " (TWILIO_PUBLIC_URL is not set)"),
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
  onText: (_ctx, message) => {
    if (!isAllowedPhone(message.from, parseAllowedPhones(process.env.PA_ALLOWED_PHONES))) return null;
    return {
      auth: {
        principalId: message.from,
        principalType: "user",
        authenticator: "twilio",
        attributes: { to: message.to ?? "" },
      },
    };
  },
});
