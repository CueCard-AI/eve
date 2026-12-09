// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { defineDynamic, defineInstructions } from "eve/instructions";
import { DEFAULT_TIMEZONE, nowInstruction } from "../lib/clock.js";

export default defineDynamic(() =>
  defineInstructions({
    role: "user",
    content: nowInstruction(new Date(), process.env.PA_TIMEZONE?.trim() || DEFAULT_TIMEZONE),
  }),
);
