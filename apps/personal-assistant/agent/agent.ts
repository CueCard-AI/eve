// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { defineAgent } from "eve";
import { buildModel } from "./lib/model.js";

export default defineAgent({
  model: buildModel(),
  // Context window of the default Inkling model is not in eve's catalog; set it so compaction works.
  modelContextWindowTokens: 32_000,
  experimental: { workflow: { world: "@workflow/world-postgres" } },
});

