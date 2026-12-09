// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Prints a fresh signed Google connect link for a phone (for users whose SMS cannot arrive).
// Usage: pnpm connect:link <phone>   (needs PA_CONNECT_SECRET and TWILIO_PUBLIC_URL)
import { buildConnectLink } from "../agent/lib/connect-link.ts";
import { canonicalPhone } from "../agent/lib/phone.ts";

const phone = process.argv[2];
const secret = process.env.PA_CONNECT_SECRET;
const publicUrl = process.env.TWILIO_PUBLIC_URL;
if (!phone || !secret || !publicUrl) {
  console.error(
    "Usage: connect-link <phone>; PA_CONNECT_SECRET and TWILIO_PUBLIC_URL are required.",
  );
  process.exit(1);
}
console.error(
  "WARNING: this link is a bearer credential for 15 minutes. Send it only to its owner.",
);
console.log(buildConnectLink({ publicUrl, secret, principal: canonicalPhone(phone) }));
