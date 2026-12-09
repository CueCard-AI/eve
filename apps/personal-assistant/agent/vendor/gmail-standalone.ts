// VENDORED VERBATIM from CueCard-AI/activepieces@7d04907 (branch pa-pilot), MIT,
// Copyright (c) 2020-2024 Activepieces Inc. See ./LICENSE-activepieces.
// Source: packages/pieces/community/gmail/src/lib/standalone.ts
// CueCloud modification (only change to the file body): the API base URL honours env GOOGLE_API_BASE
// (default as upstream) so tests and the kill test can point at a fake HTTP server.
/*
 * CueCloud addition (fork: CueCard-AI/activepieces, branch pa-pilot).
 * Plain functions over the Gmail REST API that need NO Activepieces runtime
 * context: only an OAuth access token and the global `fetch`.
 * The piece's actions call these same functions (one code path).
 * Upstream: MIT, Copyright (c) Activepieces, Inc. See LICENSE.
 */

export const GMAIL_BASE_URL = process.env["GOOGLE_API_BASE"]
  ? `${process.env["GOOGLE_API_BASE"]}/gmail/v1/users/me`
  : "https://gmail.googleapis.com/gmail/v1/users/me";

export class GmailApiError extends Error {
  readonly status: number;
  /** Same as status; the existing actions branch on error.code. */
  readonly code: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GmailApiError";
    this.status = status;
    this.code = status;
  }
}

export type GmailThreadSummary = { id: string; snippet?: string; historyId?: string };

export type SearchThreadsResult = {
  threads?: GmailThreadSummary[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
};

export type SearchThreadsInput = {
  q?: string;
  maxResults?: number;
  labelIds?: string[];
  includeSpamTrash?: boolean;
};

async function readError(res: Response): Promise<GmailApiError> {
  let detail = "";
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    detail = body?.error?.message ?? "";
  } catch {
    // body not JSON; status is enough
  }
  return new GmailApiError(res.status, `Gmail API ${res.status}${detail ? `: ${detail}` : ""}`);
}

/**
 * Quote a user-supplied VALUE for use inside a Gmail search expression
 * (e.g. `from:${escapeGmailQueryValue(x)}`), so it cannot add operators.
 * Not needed for the whole `q` string: searchThreads URL-encodes that.
 */
export function escapeGmailQueryValue(value: string): string {
  return `"${value.replace(/[\\"]/g, " ").replace(/\s+/g, " ").trim()}"`;
}

export async function searchThreads(
  accessToken: string,
  input: SearchThreadsInput = {},
): Promise<SearchThreadsResult> {
  const qs = new URLSearchParams(); // percent-encodes every value (&, #, +, spaces, ...)
  if (input.q !== undefined && input.q.trim() !== "") {
    qs.set("q", input.q.trim());
  }
  if (input.maxResults !== undefined) {
    if (!Number.isInteger(input.maxResults) || input.maxResults < 1) {
      throw new Error("maxResults must be a positive integer");
    }
    qs.set("maxResults", String(Math.min(input.maxResults, 500)));
  }
  for (const id of input.labelIds ?? []) {
    qs.append("labelIds", id);
  }
  if (input.includeSpamTrash !== undefined) {
    qs.set("includeSpamTrash", String(input.includeSpamTrash));
  }
  const query = qs.toString();
  const res = await fetch(`${GMAIL_BASE_URL}/threads${query ? `?${query}` : ""}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw await readError(res);
  }
  return (await res.json()) as SearchThreadsResult;
}

export async function getThread<T = Record<string, unknown>>(
  accessToken: string,
  threadId: string,
  format: "full" | "minimal" | "metadata" | "raw" = "full",
): Promise<T> {
  if (!threadId || threadId.trim() === "") {
    throw new Error("threadId is required");
  }
  const res = await fetch(
    `${GMAIL_BASE_URL}/threads/${encodeURIComponent(threadId)}?${new URLSearchParams({ format }).toString()}`,
    { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) {
    throw await readError(res);
  }
  return (await res.json()) as T;
}
