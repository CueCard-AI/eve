// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { defineAgent } from "eve";
import { buildModel } from "./lib/model.js";

export default defineAgent({
  model: buildModel(),
  // Only the assistant's own tools (agent/tools): no bash, file, web_fetch or subagent tools. It reads third-party
  // email, so a shell or fetch tool would turn a prompt injection into code execution or exfiltration.
  defaultTools: false,
  // Context window of the default Inkling model is not in eve's catalog; set it so compaction works.
  modelContextWindowTokens: 32_000,
  experimental: { workflow: { world: "@workflow/world-postgres" } },
});
