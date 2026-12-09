// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { defineTool } from "eve/tools";
import { proposeMeeting, proposeMeetingInput } from "../lib/assistant.js";
import { assistantDeps } from "../lib/runtime.js";

export default defineTool({
  description:
    "Propose one meeting with exactly one guest taken from a thread you read. The server validates it and builds the title; it does not book. Returns the SMS `reply` to send.",
  inputSchema: proposeMeetingInput,
  execute: (input) => proposeMeeting(assistantDeps(), input),
});
