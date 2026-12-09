// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { defineTool } from "eve/tools";
import { askClarification, askClarificationInput } from "../lib/assistant.js";

export default defineTool({
  description: "Ask the user one focused question, optionally with up to 4 options. Send the question as your reply.",
  inputSchema: askClarificationInput,
  execute: (input) => askClarification(input),
});
