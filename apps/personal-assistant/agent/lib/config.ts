// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.

/** Base route eve mounts the Twilio channel on; messages arrive on TWILIO_MESSAGES_PATH. */
export const TWILIO_BASE_ROUTE = "/eve/v1/twilio";
export const TWILIO_MESSAGES_PATH = `${TWILIO_BASE_ROUTE}/messages`;

/**
 * Twilio signs the FULL public URL (scheme, host, path). The URL used for signature
 * verification is therefore the public base URL plus the route path, never request.url
 * (which behind ngrok is the local origin).
 */
export function twilioWebhookUrl(publicUrl: string, path: string = TWILIO_MESSAGES_PATH): string {
  const base = publicUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) throw new Error("TWILIO_PUBLIC_URL must be an http(s) URL.");
  return base + (path.startsWith("/") ? path : `/${path}`);
}

export const MODEL_DEFAULTS = {
  baseURL: "https://openrouter.ai/api/v1",
  name: "thinkingmachines/inkling-2-mini",
  maxOutputTokens: 2048,
} as const;

export function modelConfig(env: Record<string, string | undefined> = process.env) {
  return {
    baseURL: env.MODEL_BASE_URL?.trim() || MODEL_DEFAULTS.baseURL,
    apiKey: env.MODEL_API_KEY ?? "",
    name: env.MODEL_NAME?.trim() || MODEL_DEFAULTS.name,
    maxOutputTokens: MODEL_DEFAULTS.maxOutputTokens,
  };
}
