// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
import { defineTool } from "eve/tools";
import { proposeMeeting, proposeMeetingInput } from "../lib/assistant.js";
import type { Proposal } from "../lib/proposals.js";
import { getRepo } from "../lib/repo.js";
import { assistantDeps, stateStore } from "../lib/runtime.js";
import { sendSms } from "../lib/sms.js";

export default defineTool({
  description:
    "Propose one meeting with exactly one guest taken from a thread you read. The server validates it, stores it, builds the title and SMSes the approval request to the user itself; it does not book. Ends your turn on success: do not write a reply.",
  inputSchema: proposeMeetingInput,
  async execute(input, ctx) {
    const auth = ctx.session.auth.current;
    if (!auth) return { kind: "refused" as const, reason: "no authenticated user" };
    const principal = auth.principalId;
    const to = String(
      (auth.attributes as Record<string, unknown> | undefined)?.["from"] ?? principal,
    );
    const repo = getRepo();
    let current: Proposal[] = await repo.list(principal);
    const store = {
      ...stateStore,
      proposals: () => current,
      putProposals: (n: readonly Proposal[]) => {
        current = [...n];
      },
    };
    const r = proposeMeeting({ ...assistantDeps(principal), store }, input);
    if (r.kind === "refused") return r;
    await repo.save(principal, current);
    await sendSms(to, r.reply); // our text, to the sender's raw From; the model never echoes it
    return { kind: "proposal" as const, code: r.code, rev: r.rev, sent: true };
  },
  endsTurn: (out) => out.kind === "proposal",
});
