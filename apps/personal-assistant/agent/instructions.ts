// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { defineInstructions } from "eve/instructions";
import { SYSTEM_PROMPT } from "./lib/assistant.js";

export default defineInstructions({ content: SYSTEM_PROMPT });
