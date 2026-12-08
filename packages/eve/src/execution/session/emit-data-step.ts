import { publishSessionEvents, type SessionStepInput } from "#execution/publish-session-events.js";
import { withSessionStateDelta } from "#execution/session/step-state-delta.js";
import { buildDataPublication } from "#harness/session-machine/data.js";
import type { DataEmittedData } from "#protocol/session-events/families/data.js";

export async function emitDataStep(input: SessionStepInput & { readonly data: DataEmittedData }) {
  "use step";
  const publication = buildDataPublication({
    kind: input.data.kind,
    value: input.data.value,
    options: input.data.id === undefined ? undefined : { id: input.data.id },
  });
  return await withSessionStateDelta(input, (state) => publishSessionEvents(state, [publication]));
}
