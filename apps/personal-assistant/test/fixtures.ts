// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import type { Thread } from "../agent/lib/google.js";

export const NOW = new Date("2026-12-09T12:00:00Z");

export const THREAD: Thread = {
  ref: "thr-1",
  subject: "Catch up next week",
  messages: [
    {
      ref: "msg-1",
      from: { name: "Ana Pérez", email: "Ana@Example.com" },
      to: [{ name: "Me", email: "me@example.com" }],
      sent: "2026-12-08T10:00:00Z",
      text: "Can we meet Friday at 3pm Buenos Aires time?",
    },
  ],
};

export const GOOD_PROPOSAL = {
  thread_ref: "thr-1",
  message_ref: "msg-1",
  guest_email: "ana@example.com",
  start: "2026-12-11T15:00:00",
  end: "2026-12-11T15:30:00",
  time_zone: "America/Argentina/Buenos_Aires",
};
