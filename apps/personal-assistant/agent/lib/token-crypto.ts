// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// AES-256-GCM for refresh tokens at rest. AAD = principal: a ciphertext copied to another principal fails to decrypt.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function tokenKeyFromEnv(env: Record<string, string | undefined> = process.env): Buffer {
  const key = Buffer.from(env.PA_TOKEN_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("PA_TOKEN_KEY must be base64 of exactly 32 bytes.");
  return key;
}

/** Returns base64(iv(12) | ciphertext | tag(16)). */
export function encryptToken(key: Buffer, principal: string, plaintext: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(principal, "utf8"));
  const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]).toString("base64");
}

/** Throws on a wrong key, a wrong principal (AAD) or any tampering. */
export function decryptToken(key: Buffer, principal: string, stored: string): string {
  const raw = Buffer.from(stored, "base64");
  if (raw.length < 12 + 16) throw new Error("Stored token is malformed.");
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAAD(Buffer.from(principal, "utf8"));
  d.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString("utf8");
}
