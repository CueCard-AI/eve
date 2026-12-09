// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// provenance: candidate; ttl: 2027-06-01. Crash proof for the booking: SIGKILL the app after the (fake) Google has
// ACCEPTED the insert and before the workflow step records its result, restart on the same Postgres world,
// and assert one event, booked only after a GET, exactly one confirmation SMS.
//
// Everything outside the app is fake and local: Google (Gmail + Calendar), Twilio REST, and the OpenAI-compatible
// model (scripted tool calls). The app is the real built eve app (`eve build` + `eve start`) on the real Postgres world.
//
//   pnpm test:kill            (needs Postgres: KILL_PG_ADMIN_URL, default postgres://world:world@localhost:54329/world)
//   KILL_SKIP_BUILD=1 pnpm test:kill   reuse the existing .output
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import pg from "pg";

const APP = fileURLToPath(new URL("..", import.meta.url));
const ADMIN_URL = process.env.KILL_PG_ADMIN_URL ?? "postgres://world:world@localhost:54329/world";
const DB = `pa_kill_${process.pid}_${randomBytes(3).toString("hex")}`;
const dbUrl = (() => {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${DB}`;
  return u.toString();
})();
const RAW_FROM = "+541155551234"; // Twilio's form (no mobile 9)
const CANON = "+5491155551234"; // what the principal is keyed by
const AUTH_TOKEN = "fake-auth-token";
const SID = "ACfakefakefakefakefakefakefakefake";
const t0 = Date.now();
const log = (m: string) =>
  console.log(`[kill-test +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(
  what: string,
  fn: () => T | undefined | Promise<T | undefined>,
  ms = 60_000,
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for: ${what}`);
    await sleep(100);
  }
}

// ---------- fake servers ----------
async function listen(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => void,
): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => handler(req, res, Buffer.concat(chunks).toString("utf8")));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, port: (server.address() as AddressInfo).port };
}
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const googleState = {
  events: new Map<string, Record<string, unknown>>(),
  inserts: 0, // POST attempts that reached the server
  conflicts: 0, // 409 answers
  gets: 0,
  requestIds: [] as string[], // conferenceData.createRequest.requestId of every POST
  accepted: undefined as undefined | (() => void),
  acceptedP: undefined as unknown as Promise<void>,
  holdFirst: true,
};
googleState.acceptedP = new Promise<void>((r) => (googleState.accepted = r));
const FUTURE = new Date(Date.now() + 3 * 24 * 3600_000);
const dayStr = FUTURE.toISOString().slice(0, 10);

function gmailThread(format: string) {
  const text = "Hi, can we meet on " + dayStr + " at 15:00 Buenos Aires time? Ana";
  return {
    id: "thr-1",
    messages: [
      {
        id: "msg-1",
        internalDate: String(Date.now() - 3600_000),
        snippet: text,
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "From", value: "Ana Perez <ana@example.com>" },
            { name: "To", value: "Me <me@example.com>" },
            { name: "Subject", value: "Catch up" },
          ],
          body: format === "full" ? { data: Buffer.from(text).toString("base64url") } : {},
        },
      },
    ],
  };
}

async function startGoogle() {
  return listen((req, res, body) => {
    const url = new URL(req.url ?? "/", "http://x");
    const p = url.pathname;
    if (p === "/gmail/v1/users/me/threads" && req.method === "GET")
      return json(res, 200, { threads: [{ id: "thr-1", snippet: "Catch up" }] });
    if (p === "/gmail/v1/users/me/threads/thr-1")
      return json(res, 200, gmailThread(url.searchParams.get("format") ?? "full"));
    if (p === "/calendar/v3/calendars/primary/events" && req.method === "POST") {
      googleState.inserts++;
      const ev = JSON.parse(body) as Record<string, unknown> & { id?: string };
      const id = String(ev.id ?? "");
      if (googleState.events.has(id)) {
        googleState.conflicts++;
        return json(res, 409, { error: { message: "The requested identifier already exists." } });
      }
      const rid = (ev["conferenceData"] as { createRequest?: { requestId?: string } } | undefined)
        ?.createRequest?.requestId;
      if (rid !== undefined) googleState.requestIds.push(rid);
      googleState.events.set(id, {
        ...ev,
        status: "confirmed",
        htmlLink: `https://calendar.example/event/${id}`,
        ...(rid !== undefined && {
          hangoutLink: `https://meet.google.com/${id.slice(0, 3)}-${id.slice(3, 7)}-${id.slice(7, 10)}`,
          conferenceData: { createRequest: { requestId: rid, status: { statusCode: "success" } } },
        }),
      });
      if (googleState.holdFirst) {
        // The insert is ACCEPTED (stored) but the app never gets the answer: the test kills it now.
        googleState.holdFirst = false;
        googleState.accepted?.();
        return; // hold the response open; the SIGKILL closes the socket
      }
      return json(res, 200, googleState.events.get(id));
    }
    const m = /^\/calendar\/v3\/calendars\/primary\/events\/([^/]+)$/.exec(p);
    if (m && req.method === "GET") {
      googleState.gets++;
      const ev = googleState.events.get(decodeURIComponent(m[1]!));
      return ev ? json(res, 200, ev) : json(res, 404, { error: { message: "Not Found" } });
    }
    json(res, 404, { error: { message: `unexpected ${req.method} ${p}` } });
  });
}

const sms: { to: string; body: string }[] = [];
async function startTwilio() {
  return listen((req, res, body) => {
    if (req.method === "POST" && /\/Messages\.json$/.test(req.url ?? "")) {
      const f = new URLSearchParams(body);
      sms.push({ to: f.get("To") ?? "", body: f.get("Body") ?? "" });
      return json(res, 201, { sid: "SMfake" + sms.length, status: "queued" });
    }
    json(res, 404, {});
  });
}

// Scripted OpenAI-compatible model: search_email -> get_thread -> propose_meeting (which ends the turn).
async function startModel() {
  return listen((req, res, body) => {
    if (!/\/chat\/completions$/.test(req.url ?? "")) return json(res, 404, {});
    const r = JSON.parse(body) as { messages: { role: string }[] };
    const tools = r.messages.filter((m) => m.role === "tool").length;
    const args: unknown[] = [
      { query: "Ana" },
      { thread_ref: "thr-1" },
      {
        thread_ref: "thr-1",
        message_ref: "msg-1",
        guest_email: "ana@example.com",
        start: `${dayStr}T15:00:00`,
        end: `${dayStr}T15:30:00`,
        time_zone: "America/Argentina/Buenos_Aires",
      },
    ];
    const names = ["search_email", "get_thread", "propose_meeting"];
    const chunk = (delta: unknown, finish: string | null, extra: object = {}) =>
      `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`;
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (tools < 3) {
      res.write(
        chunk(
          {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: `call_${tools}`,
                type: "function",
                function: { name: names[tools], arguments: JSON.stringify(args[tools]) },
              },
            ],
          },
          null,
        ),
      );
      res.write(
        chunk({}, "tool_calls", {
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      );
    } else {
      res.write(chunk({ role: "assistant", content: "ok" }, null));
      res.write(
        chunk({}, "stop", { usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }),
      );
    }
    res.end("data: [DONE]\n\n");
  });
}

// ---------- app process ----------
let appPort = 0;
async function freePort(): Promise<number> {
  const { server, port } = await listen((_q, r) => r.end());
  await new Promise((r) => server.close(r));
  return port;
}
let app: ChildProcess | undefined;
let appLog = "";
function startApp(env: Record<string, string>): ChildProcess {
  const child = spawn(
    `${APP}/node_modules/.bin/eve`,
    ["start", "--port", String(appPort), "--host", "127.0.0.1"],
    {
      cwd: APP,
      env: { ...process.env, ...env },
      detached: true, // own process group so SIGKILL takes the whole tree
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", (d) => (appLog += d));
  child.stderr?.on("data", (d) => (appLog += d));
  return child;
}
function killApp(): void {
  if (app?.pid) {
    try {
      process.kill(-app.pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
}
async function waitHealthy(): Promise<void> {
  await until(
    "app health",
    async () => {
      try {
        return (await fetch(`http://127.0.0.1:${appPort}/eve/v1/health`)).status === 200
          ? true
          : undefined;
      } catch {
        return undefined;
      }
    },
    90_000,
  );
}

function inbound(body: string): Promise<Response> {
  const url = `http://127.0.0.1:${appPort}/eve/v1/twilio/messages`;
  const params = new URLSearchParams({
    From: RAW_FROM,
    To: "+18392749118",
    Body: body,
    MessageSid: "SM" + randomBytes(8).toString("hex"),
    AccountSid: SID,
  });
  const base =
    url +
    [...params.keys()]
      .sort()
      .map((k) => k + params.get(k))
      .join("");
  const sig = createHmac("sha1", AUTH_TOKEN).update(base).digest("base64");
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sig },
    body: params,
  });
}

async function main(): Promise<void> {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  admin.on("error", () => undefined);
  await admin.connect();
  await admin.query(`CREATE DATABASE ${DB}`);
  const servers: Server[] = [];
  let pool: pg.Pool | undefined;
  let ok = false;
  try {
    if (!process.env.KILL_SKIP_BUILD) {
      log("eve build");
      const b = spawnSync(`${APP}/node_modules/.bin/eve`, ["build"], {
        cwd: APP,
        encoding: "utf8",
        env: { ...process.env, WORKFLOW_POSTGRES_URL: dbUrl },
      });
      if (b.status !== 0)
        throw new Error("eve build failed:\n" + (b.stdout + b.stderr).slice(-2000));
    }
    const boot = spawnSync(`${APP}/node_modules/.bin/bootstrap`, [], {
      cwd: APP,
      encoding: "utf8",
      env: { ...process.env, WORKFLOW_POSTGRES_URL: dbUrl },
    });
    if (boot.status !== 0)
      throw new Error("db bootstrap failed:\n" + (boot.stdout + boot.stderr).slice(-1500));
    const g = await startGoogle();
    const tw = await startTwilio();
    const mo = await startModel();
    servers.push(g.server, tw.server, mo.server);
    appPort = await freePort();
    const env = {
      WORKFLOW_POSTGRES_URL: dbUrl,
      TWILIO_ACCOUNT_SID: SID,
      TWILIO_AUTH_TOKEN: AUTH_TOKEN,
      TWILIO_FROM_NUMBER: "+18392749118",
      TWILIO_PUBLIC_URL: `http://127.0.0.1:${appPort}`,
      TWILIO_API_BASE: `http://127.0.0.1:${tw.port}`,
      PA_ALLOWED_PHONES: CANON,
      GOOGLE_API_BASE: `http://127.0.0.1:${g.port}`,
      GOOGLE_ACCESS_TOKEN: "fake-access-token",
      MODEL_BASE_URL: `http://127.0.0.1:${mo.port}/v1`,
      MODEL_API_KEY: "fake",
      MODEL_NAME: "fake",
      // A SIGKILLed worker leaves its job locked; by default it is released after 300 s. 10 s keeps the test short.
      WORKFLOW_POSTGRES_JOB_LOCK_STALE_SECONDS:
        process.env.WORKFLOW_POSTGRES_JOB_LOCK_STALE_SECONDS ?? "10",
      PORT: String(appPort),
      NODE_ENV: "production",
    };
    pool = new pg.Pool({ connectionString: dbUrl });
    pool.on("error", () => undefined); // the database is dropped while the pool is closing
    const proposals = async () =>
      (
        await pool!
          .query("SELECT code, rev, status, data FROM pa_proposals ORDER BY seq")
          .catch(() => ({ rows: [] }))
      ).rows as { code: string; rev: number; status: string; data: { htmlLink?: string } }[];

    log("start app (run 1)");
    app = startApp(env);
    await waitHealthy();

    log("inbound: ask for a meeting (scripted model drives search -> thread -> propose)");
    const r1 = await inbound("Set up a coffee with Ana");
    if (r1.status >= 300)
      throw new Error("webhook refused: " + r1.status + " " + appLog.slice(-800));
    const proposalSms = await until(
      "proposal SMS",
      () => sms.find((s) => /Reply YES [A-Z2-9]{4}-1/.test(s.body)),
      60_000,
    );
    if (proposalSms.to !== RAW_FROM)
      throw new Error(`proposal SMS went to ${proposalSms.to}, expected the raw From ${RAW_FROM}`);
    const code = /YES ([A-Z2-9]{4})-1/.exec(proposalSms.body)![1]!;
    log(`proposal SMS sent to raw From, code ${code}-1`);
    const row = (await proposals())[0];
    if (!row || row.status !== "proposed")
      throw new Error("proposal not stored as proposed: " + JSON.stringify(row));

    log("inbound: lowercase approval");
    await inbound(`yes ${code.toLowerCase()}-1`);
    await Promise.race([
      googleState.acceptedP,
      sleep(60_000).then(() => {
        throw new Error("Google never received the insert\n" + appLog.slice(-1500));
      }),
    ]);
    log(
      `fake Google ACCEPTED the insert (${googleState.events.size} event); SIGKILL the app before the step result is recorded`,
    );
    killApp();
    await sleep(500);
    const beforeRestart = {
      events: googleState.events.size,
      sms: sms.length,
      status: (await proposals())[0]?.status,
    };
    log(
      `state at crash: events=${beforeRestart.events} sms=${beforeRestart.sms} proposal=${beforeRestart.status}`,
    );
    if (beforeRestart.status === "booked")
      throw new Error("proposal was already booked before the restart: the kill was too late");

    log("restart app (run 2) on the same world database");
    appLog = "";
    app = startApp(env);
    await waitHealthy();
    const booked = await until(
      "proposal settled (booked or uncertain) after restart",
      async () =>
        (await proposals()).find((p) => p.status === "booked" || p.status === "uncertain"),
      90_000,
    ).catch(async (e) => {
      throw new Error(
        `${e.message}; proposal=${JSON.stringify((await proposals())[0])}; inserts=${googleState.inserts} conflicts=${googleState.conflicts} gets=${googleState.gets}; app log tail:\n${appLog.slice(-1500)}`,
      );
    });
    await sleep(2000); // let any duplicate side effect show up
    const confirmations = sms.filter((s) => s.body.startsWith("Booked:"));
    const failures: string[] = [];
    if (booked.status !== "booked")
      failures.push(`proposal ended ${booked.status}, expected booked`);
    if (googleState.events.size !== 1)
      failures.push(`expected exactly 1 Google event, found ${googleState.events.size}`);
    if (googleState.gets < 1) failures.push("booked without any GET (readback)");
    if (googleState.conflicts < 1)
      failures.push("the re-run insert did not hit the 409 -> get path");
    if (confirmations.length !== 1)
      failures.push(`expected exactly 1 confirmation SMS, found ${confirmations.length}`);
    if (confirmations[0] && confirmations[0].to !== RAW_FROM)
      failures.push("confirmation went to " + confirmations[0].to);
    if (!booked.data.htmlLink) failures.push("booked proposal has no htmlLink");
    if (
      !/^https:\/\/meet\.google\.com\//.test(
        String((booked.data as { meetLink?: string }).meetLink ?? ""),
      )
    )
      failures.push("booked proposal has no meet.google.com meetLink");
    if (confirmations[0] && !/Meet: https:\/\/meet\.google\.com\/\S+/.test(confirmations[0].body))
      failures.push("confirmation SMS has no meet.google.com link: " + confirmations[0].body);
    const evId = [...googleState.events.keys()][0];
    const distinct = [...new Set(googleState.requestIds)];
    if (distinct.length !== 1 || distinct[0] !== evId)
      failures.push(
        `conference requestIds ${JSON.stringify(googleState.requestIds)} != [event id ${evId}]`,
      );
    log(
      `events=${googleState.events.size} inserts=${googleState.inserts} 409s=${googleState.conflicts} GETs=${googleState.gets} sms=${sms.length} confirmations=${confirmations.length} status=${booked.status}`,
    );
    if (failures.length) throw new Error(failures.join("; "));
    ok = true;
  } finally {
    killApp();
    await pool?.end().catch(() => undefined);
    for (const s of servers) (s.closeAllConnections?.(), s.close());
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin.end().catch(() => undefined);
  }
  console.log(
    ok ? "KILL TEST: PASS (1 event, booked after GET, 1 confirmation SMS)" : "KILL TEST: FAIL",
  );
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error("KILL TEST: FAIL\n" + (e instanceof Error ? e.message : String(e)));
    killApp();
    process.exit(1);
  },
);
