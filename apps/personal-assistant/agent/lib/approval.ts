// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// The approval intercept: runs in onText BEFORE the model. Only an exact, current "YES <CODE>-<REV>" books.
import { formatLocalTime, type Proposal } from "./proposals.js";
import type { ProposalRepo } from "./repo.js";

export const YES_RE = /^YES[\s,:]+([A-Z2-9]{4})-(\d+)$/i;
/** Reads as an approval but names no revision. It never books: the user gets the exact phrase to send. */
const APPROVAL_LIKE_RE =
  /^(?:(?:y|yes|yep|yeah|yup|ok|okay|sure|confirm|confirmed|approve|approved|go ahead|do it|book it|s[ií]|dale|listo)(?:[\s,]+(?:please|thanks|book it|go ahead))?|[A-Z2-9]{4}-\d+)$/i;
export const NO_MATCH_SMS = "No matching request found.";

export type Decision =
  | { readonly kind: "pass" }
  | { readonly kind: "ignore" }
  | { readonly kind: "reply"; readonly text: string }
  | { readonly kind: "book"; readonly code: string; readonly rev: number };

function describe(p: Proposal): string {
  switch (p.status) {
    case "proposed":
      return `Your latest proposal is ${p.code}-${p.rev}; reply YES ${p.code}-${p.rev} to book.`;
    case "approved":
      return `Booking ${p.code}-${p.rev} is in progress.`;
    case "booked":
      return `Booked: ${p.title}.${p.meetLink ? ` Meet: ${p.meetLink}.` : ""}${p.htmlLink ? ` Calendar: ${p.htmlLink}` : ""}`;
    case "uncertain":
      return `I could not verify ${p.code}-${p.rev}; nothing was confirmed.`;
    case "superseded":
      return `${p.code}-${p.rev} was replaced by a newer proposal.`;
  }
}

/** Drops wrapping quotes and closing punctuation, so “YES K7QZ-1.” is read as YES K7QZ-1. Code and revision are kept as typed. */
function normalize(text: string): string {
  return text.replace(/^[\s"'“”‘’`]+|[\s"'“”‘’`.!]+$/g, "");
}

export async function decideInbound(
  text: string,
  principal: string,
  repo: ProposalRepo,
  now: Date = new Date(),
): Promise<Decision> {
  const t = normalize(text);
  if (/^(STOP|HELP)$/i.test(t)) return { kind: "ignore" }; // left to Twilio
  if (/^STATUS$/i.test(t)) {
    const all = await repo.list(principal);
    const latest = all.at(-1);
    return { kind: "reply", text: latest ? describe(latest) : "No requests yet." };
  }
  const m = YES_RE.exec(t);
  if (!m) {
    if (!APPROVAL_LIKE_RE.test(t)) return { kind: "pass" };
    // Answered here and not by the model, which once replied "Got it" to a plain YES while nothing was booked.
    const p = (await repo.list(principal))
      .filter((x) => x.status === "proposed" && Date.parse(x.start) > now.getTime())
      .at(-1);
    if (!p) return { kind: "pass" };
    return {
      kind: "reply",
      text: `Not booked yet. To book ${p.title} on ${formatLocalTime(p.start, p.timeZone)}, reply YES ${p.code}-${p.rev}.`,
    };
  }
  const code = m[1]!.toUpperCase();
  const rev = Number(m[2]);
  if (String(rev) !== m[2]) return { kind: "reply", text: NO_MATCH_SMS }; // "01", overflow: never an exact match
  const all = await repo.list(principal);
  const exact = all.find((p) => p.code === code && p.rev === rev);
  if (exact?.status === "proposed") return { kind: "book", code, rev };
  const open = all.filter((p) => p.status === "proposed").at(-1);
  if (open)
    return {
      kind: "reply",
      text: `That code is not current. Your latest proposal is ${open.code}-${open.rev}.`,
    };
  if (exact) return { kind: "reply", text: describe(exact) };
  return { kind: "reply", text: NO_MATCH_SMS };
}
