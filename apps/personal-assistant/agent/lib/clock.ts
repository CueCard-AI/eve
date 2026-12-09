// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// The model has no clock and no shell: it learns "now" from this text, so "tomorrow" and "at 14:30" resolve.

export const DEFAULT_TIMEZONE = "America/Argentina/Buenos_Aires";

/** Floors to 15 minutes, so the user-role instruction changes (and joins history) at most 4 times an hour. */
export function nowInstruction(now: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  const floored = new Date(Math.floor(now.getTime() / 900_000) * 900_000);
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    weekday: "long",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  }).format(floored);
  return (
    `Current date and time for the user: ${local} (time zone ${timeZone}). ` +
    `Resolve relative dates such as "today", "tomorrow" or "next Monday" from this, and give event times in this time zone unless the user names another.`
  );
}
