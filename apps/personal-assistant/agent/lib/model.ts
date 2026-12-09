// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { wrapLanguageModel } from "ai";
import { modelConfig } from "./config.js";

/** Inkling (or any OpenAI-compatible model) with max output tokens pinned to 2048 for every call. */
export function buildModel(env: Record<string, string | undefined> = process.env) {
  const cfg = modelConfig(env);
  const provider = createOpenAICompatible({
    name: "openrouter",
    baseURL: cfg.baseURL,
    apiKey: cfg.apiKey,
    includeUsage: true,
  });
  return wrapLanguageModel({
    model: provider(cfg.name),
    middleware: {
      specificationVersion: "v4",
      transformParams: async ({ params }) => ({ ...params, maxOutputTokens: cfg.maxOutputTokens }),
    },
  });
}
