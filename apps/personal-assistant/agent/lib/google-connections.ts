// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Per-principal Google connections: storage (Postgres, same database as repo.ts), encryption, and the one rule
// that decides which refresh token a principal may use. No eve imports: workflow steps load this module too.
import { getPool } from "./repo.js";
import { canonicalPhone } from "./phone.js";
import { decryptToken, encryptToken, tokenKeyFromEnv } from "./token-crypto.js";

export interface ConnectionRow {
  readonly principal: string;
  readonly googleEmail: string;
  readonly refreshTokenCt: string;
  readonly scopes: string;
  readonly connectedAt: Date;
  readonly updatedAt: Date;
}

export interface ConnectionStore {
  get(principal: string): Promise<ConnectionRow | null>;
  /** Insert or replace; connected_at is kept on replace. */
  upsert(row: ConnectionRow): Promise<void>;
}

export class MemoryConnectionStore implements ConnectionStore {
  readonly rows = new Map<string, ConnectionRow>();
  async get(principal: string) {
    return this.rows.get(principal) ?? null;
  }
  async upsert(row: ConnectionRow) {
    const prev = this.rows.get(row.principal);
    this.rows.set(row.principal, prev ? { ...row, connectedAt: prev.connectedAt } : row);
  }
}

let schemaReady: Promise<void> | undefined;
function ensureSchema(): Promise<void> {
  schemaReady ??= getPool()
    .query(
      `CREATE TABLE IF NOT EXISTS pa_google_connection (
         principal text PRIMARY KEY,
         google_email text NOT NULL,
         refresh_token_ct text NOT NULL,
         scopes text NOT NULL,
         connected_at timestamptz NOT NULL,
         updated_at timestamptz NOT NULL
       )`,
    )
    .then(() => undefined)
    .catch((e) => {
      schemaReady = undefined;
      throw e;
    });
  return schemaReady;
}

export class PgConnectionStore implements ConnectionStore {
  async get(principal: string): Promise<ConnectionRow | null> {
    await ensureSchema();
    const r = await getPool().query(
      "SELECT principal, google_email, refresh_token_ct, scopes, connected_at, updated_at FROM pa_google_connection WHERE principal = $1",
      [principal],
    );
    const x = r.rows[0];
    if (!x) return null;
    return {
      principal: x.principal,
      googleEmail: x.google_email,
      refreshTokenCt: x.refresh_token_ct,
      scopes: x.scopes,
      connectedAt: x.connected_at,
      updatedAt: x.updated_at,
    };
  }
  async upsert(row: ConnectionRow): Promise<void> {
    await ensureSchema();
    await getPool().query(
      `INSERT INTO pa_google_connection (principal, google_email, refresh_token_ct, scopes, connected_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (principal) DO UPDATE SET google_email = EXCLUDED.google_email,
         refresh_token_ct = EXCLUDED.refresh_token_ct, scopes = EXCLUDED.scopes, updated_at = EXCLUDED.updated_at`,
      [
        row.principal,
        row.googleEmail,
        row.refreshTokenCt,
        row.scopes,
        row.connectedAt,
        row.updatedAt,
      ],
    );
  }
}

let store: ConnectionStore | undefined;
export function getConnectionStore(): ConnectionStore {
  return (store ??= new PgConnectionStore());
}
export function setConnectionStore(s: ConnectionStore | undefined): void {
  store = s;
}

export async function saveConnection(
  s: ConnectionStore,
  key: Buffer,
  input: {
    principal: string;
    googleEmail: string;
    refreshToken: string;
    scopes: string;
    now?: Date;
  },
): Promise<void> {
  const now = input.now ?? new Date();
  await s.upsert({
    principal: input.principal,
    googleEmail: input.googleEmail,
    refreshTokenCt: encryptToken(key, input.principal, input.refreshToken),
    scopes: input.scopes,
    connectedAt: now,
    updatedAt: now,
  });
}

/** The legacy single-user token applies to exactly one principal: canonicalPhone(PA_GOOGLE_ENV_PRINCIPAL). */
export function envFallbackToken(
  principal: string,
  env: Record<string, string | undefined>,
): string | null {
  const token = env.GOOGLE_REFRESH_TOKEN;
  const envPrincipal = env.PA_GOOGLE_ENV_PRINCIPAL
    ? canonicalPhone(env.PA_GOOGLE_ENV_PRINCIPAL)
    : "";
  if (!token || !envPrincipal || !principal || principal !== envPrincipal) return null;
  return token;
}

/** The principal's own stored token first; the env token only for the env principal; otherwise null. */
export async function resolveRefreshToken(
  principal: string,
  opts: { store?: ConnectionStore; env?: Record<string, string | undefined> } = {},
): Promise<string | null> {
  const env = opts.env ?? process.env;
  const row = await (opts.store ?? getConnectionStore()).get(principal);
  if (row) return decryptToken(tokenKeyFromEnv(env), principal, row.refreshTokenCt);
  return envFallbackToken(principal, env);
}

/** Fake mode and a static access token (tests, kill test) need no per-user connection. */
export function googleIsStubbed(env: Record<string, string | undefined> = process.env): boolean {
  return env.PA_GOOGLE_MODE === "fake" || !!env.GOOGLE_ACCESS_TOKEN;
}
