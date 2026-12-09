// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// One durable step per side effect. A replay after a crash re-runs only the unfinished step.
import {
  approve,
  createEvent,
  finalize,
  verify,
  type BookingArgs,
  type Verdict,
} from "./booking.js";
import { getGoogleClient } from "./google-runtime.js";
import { getRepo } from "./repo.js";
import { sendSms } from "./sms.js";

export async function approveStep(a: BookingArgs): Promise<boolean> {
  "use step";
  return (await approve(getRepo(), a)) !== null;
}

export async function createEventStep(
  a: BookingArgs,
): Promise<{ outcome: "created" | "forbidden" }> {
  "use step";
  return createEvent(getRepo(), getGoogleClient(), a);
}

export async function verifyStep(a: BookingArgs): Promise<{ verdict: Verdict; htmlLink?: string }> {
  "use step";
  return verify(getRepo(), getGoogleClient(), a);
}

export async function finalizeStep(
  a: BookingArgs,
  v: { verdict: Verdict; htmlLink?: string },
): Promise<string> {
  "use step";
  return finalize(getRepo(), a, v);
}

export async function sendSmsStep(to: string, body: string): Promise<void> {
  "use step";
  await sendSms(to, body);
}
