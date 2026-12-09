// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// The booking as a durable workflow. Started from the approval intercept (channels/twilio.ts) via
// eve/workflow/api start(). Same order as runBooking() in booking.ts.
import type { BookingArgs } from "./booking.js";
import {
  approveStep,
  createEventStep,
  finalizeStep,
  sendSmsStep,
  verifyStep,
} from "./booking-steps.js";

export async function bookingWorkflow(a: BookingArgs): Promise<"skipped" | "booked" | "uncertain"> {
  "use workflow";
  if (!(await approveStep(a))) return "skipped";
  const created = await createEventStep(a);
  const v =
    created.outcome === "forbidden" ? ({ verdict: "forbidden" } as const) : await verifyStep(a);
  const sms = await finalizeStep(a, v);
  await sendSmsStep(a.to, sms);
  return v.verdict === "match" ? "booked" : "uncertain";
}
