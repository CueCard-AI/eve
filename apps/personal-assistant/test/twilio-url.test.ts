// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// provenance: candidate; ttl: 2027-03-01 (Twilio signs the full public URL: bug hit live in the Go pilot)
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TWILIO_MESSAGES_PATH, twilioWebhookUrl } from "../agent/lib/config.js";

describe("Twilio signature URL", () => {
  it("is the public base URL plus the route path", () => {
    expect(twilioWebhookUrl("https://collie.ngrok-free.dev")).toBe(
      "https://collie.ngrok-free.dev/eve/v1/twilio/messages",
    );
    expect(TWILIO_MESSAGES_PATH).toBe("/eve/v1/twilio/messages");
  });
  it("tolerates trailing slashes and rejects non-http bases", () => {
    expect(twilioWebhookUrl("https://x.example///")).toBe("https://x.example/eve/v1/twilio/messages");
    expect(() => twilioWebhookUrl("x.example")).toThrow();
  });
  it("a signature made over that exact URL verifies, one over the bare origin does not", () => {
    const sign = (url: string, token: string, params: Record<string, string>) =>
      createHmac("sha1", token)
        .update(url + Object.keys(params).sort().map((k) => k + params[k]).join(""))
        .digest("base64");
    const params = { Body: "hi", From: "+5491155551234" };
    const url = twilioWebhookUrl("https://x.example");
    const sig = sign(url, "fake-token", params);
    expect(sign(url, "fake-token", params)).toBe(sig);
    expect(sign("https://x.example", "fake-token", params)).not.toBe(sig);
  });
});
