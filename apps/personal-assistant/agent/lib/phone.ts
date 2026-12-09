// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Port of CanonicalPhone from the Go repo (internal/domain/phone.go).

/**
 * The one E.164 form under which a phone number is compared. Twilio delivers
 * Argentine mobiles WITHOUT the mobile "9" ("+5411XXXXXXXX") while users write
 * them WITH it ("+54911XXXXXXXX"): "+54" followed by exactly ten digits that do
 * not start with 9 becomes "+549" + those digits. Idempotent. Also strips the
 * "sms:" / "twilio-sms:" prefixes some Twilio paths add.
 */
export function canonicalPhone(input: string): string {
  let s = input.trim().replace(/^(?:twilio-sms|sms):/i, "");
  s = s.replace(/[\s\t\-.()]/g, "");
  const m = /^\+54(\d{10})$/.exec(s);
  if (m && m[1]![0] !== "9") return "+549" + m[1];
  return s;
}

/** Parses the comma-separated PA_ALLOWED_PHONES value into canonical numbers. */
export function parseAllowedPhones(raw: string | undefined): readonly string[] {
  return (raw ?? "")
    .split(",")
    .map((p) => canonicalPhone(p))
    .filter((p) => p !== "");
}

/** True when `from` (canonicalised) is in the canonicalised allow-list. */
export function isAllowedPhone(from: string, allowed: readonly string[]): boolean {
  const canon = canonicalPhone(from);
  return canon !== "" && allowed.map(canonicalPhone).includes(canon);
}
