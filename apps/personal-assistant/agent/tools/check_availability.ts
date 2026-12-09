// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { defineTool } from "eve/tools";
import { checkAvailability, checkAvailabilityInput } from "../lib/assistant.js";
import { assistantDeps, principalOf } from "../lib/runtime.js";

export default defineTool({
  description:
    "List busy intervals on the user's calendar between start and end (RFC 3339, max 14 days).",
  inputSchema: checkAvailabilityInput,
  execute: (input, ctx) => checkAvailability(assistantDeps(principalOf(ctx)), input),
});
