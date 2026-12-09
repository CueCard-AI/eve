// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Durable proposals outside any session: the approval intercept (onText) and the booking workflow steps
// have no session state, so proposals live in Postgres (the workflow world's database), keyed by principal.
import pg from "pg";
import type { Proposal, ProposalStatus } from "./proposals.js";

export interface ProposalRepo {
  /** All proposals of the principal, oldest first. */
  list(principal: string): Promise<Proposal[]>;
  /** Upserts the given proposals (keyed by code+rev). */
  save(principal: string, proposals: readonly Proposal[]): Promise<void>;
  /**
   * Atomic compare-and-set on status: updates only when the current status is in `from`.
   * Returns the updated proposal, or null when it did not match.
   */
  transition(
    principal: string,
    code: string,
    rev: number,
    from: readonly ProposalStatus[],
    to: ProposalStatus,
    patch?: Partial<Pick<Proposal, "htmlLink" | "meetLink">>,
  ): Promise<Proposal | null>;
}

export class MemoryRepo implements ProposalRepo {
  private rows = new Map<string, Proposal[]>();
  async list(principal: string) {
    return [...(this.rows.get(principal) ?? [])];
  }
  async save(principal: string, proposals: readonly Proposal[]) {
    const cur = this.rows.get(principal) ?? [];
    for (const p of proposals) {
      const i = cur.findIndex((x) => x.code === p.code && x.rev === p.rev);
      if (i >= 0) cur[i] = p;
      else cur.push(p);
    }
    this.rows.set(principal, cur);
  }
  async transition(
    principal: string,
    code: string,
    rev: number,
    from: readonly ProposalStatus[],
    to: ProposalStatus,
    patch = {},
  ) {
    const cur = this.rows.get(principal) ?? [];
    const i = cur.findIndex((x) => x.code === code && x.rev === rev);
    const row = cur[i];
    if (!row || !from.includes(row.status)) return null;
    const next = { ...row, ...patch, status: to };
    cur[i] = next;
    return next;
  }
}

let pool: pg.Pool | undefined;
export function getPool(): pg.Pool {
  const url = process.env.WORKFLOW_POSTGRES_URL;
  if (!url) throw new Error("WORKFLOW_POSTGRES_URL is required.");
  pool ??= new pg.Pool({ connectionString: url, max: 4 });
  return pool;
}

let schemaReady: Promise<void> | undefined;
function ensureSchema(): Promise<void> {
  schemaReady ??= getPool()
    .query(
      `CREATE TABLE IF NOT EXISTS pa_proposals (
         seq bigserial,
         principal text NOT NULL,
         code text NOT NULL,
         rev integer NOT NULL,
         status text NOT NULL,
         data jsonb NOT NULL,
         PRIMARY KEY (principal, code, rev)
       )`,
    )
    .then(() => undefined)
    .catch((e) => {
      schemaReady = undefined;
      throw e;
    });
  return schemaReady;
}

function fromRow(r: { status: string; data: Proposal }): Proposal {
  return { ...r.data, status: r.status as ProposalStatus };
}

export class PgRepo implements ProposalRepo {
  async list(principal: string): Promise<Proposal[]> {
    await ensureSchema();
    const r = await getPool().query(
      "SELECT status, data FROM pa_proposals WHERE principal = $1 ORDER BY seq",
      [principal],
    );
    return r.rows.map(fromRow);
  }
  async save(principal: string, proposals: readonly Proposal[]): Promise<void> {
    await ensureSchema();
    for (const p of proposals) {
      await getPool().query(
        `INSERT INTO pa_proposals (principal, code, rev, status, data) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (principal, code, rev) DO UPDATE SET status = EXCLUDED.status, data = EXCLUDED.data`,
        [principal, p.code, p.rev, p.status, JSON.stringify(p)],
      );
    }
  }
  async transition(
    principal: string,
    code: string,
    rev: number,
    from: readonly ProposalStatus[],
    to: ProposalStatus,
    patch = {},
  ) {
    await ensureSchema();
    const r = await getPool().query(
      `UPDATE pa_proposals SET status = $5, data = data || $6::jsonb || jsonb_build_object('status', $5::text)
       WHERE principal = $1 AND code = $2 AND rev = $3 AND status = ANY($4::text[])
       RETURNING status, data`,
      [principal, code, rev, [...from], to, JSON.stringify(patch)],
    );
    return r.rows[0] ? fromRow(r.rows[0]) : null;
  }
}

let repo: ProposalRepo | undefined;
export function getRepo(): ProposalRepo {
  return (repo ??= new PgRepo());
}
export function setRepo(r: ProposalRepo | undefined): void {
  repo = r;
}
