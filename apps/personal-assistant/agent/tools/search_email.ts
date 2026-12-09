// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { defineTool } from "eve/tools";
import { searchEmail, searchEmailInput } from "../lib/assistant.js";
import { assistantDeps, principalOf } from "../lib/runtime.js";

export default defineTool({
  description: "Search the user's scheduling email threads by text. Returns thread_ref values.",
  inputSchema: searchEmailInput,
  execute: (input, ctx) => searchEmail(assistantDeps(principalOf(ctx)), input),
});
