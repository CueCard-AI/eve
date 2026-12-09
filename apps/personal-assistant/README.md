# personal-assistant (CueCloud pilot)

An eve agent: SMS in (Twilio) -> reads Gmail -> proposes ONE meeting -> asks for approval by SMS
(`YES <CODE>-<REV>`). Approval (`YES <CODE>-<REV>`) is intercepted before the model and books through a durable workflow.

## Environment

| Variable                                                                                                                             | Meaning                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`                                                                      | Twilio credentials and the sending number                                                                                                                         |
| `TWILIO_PUBLIC_URL`                                                                                                                  | Public base URL (ngrok). The signature URL is this plus `/eve/v1/twilio/messages`                                                                                 |
| `PA_ALLOWED_PHONES`                                                                                                                  | Comma-separated allow-list; both sides canonicalised (`+54` + 10 digits not starting with 9 becomes `+549...`)                                                    |
| `MODEL_BASE_URL` (default `https://openrouter.ai/api/v1`), `MODEL_API_KEY`, `MODEL_NAME` (default `thinkingmachines/inkling-2-mini`) | OpenAI-compatible model; max output tokens fixed at 2048                                                                                                          |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`                                                                   | Google OAuth; access tokens are refreshed on demand and cached                                                                                                    |
| `PA_SECRETS_FILE`                                                                                                                    | Where `google:connect` writes `GOOGLE_REFRESH_TOKEN=...` (mode 600)                                                                                               |
| `WORKFLOW_POSTGRES_URL`                                                                                                              | Postgres world connection string                                                                                                                                  |
| `PA_GOOGLE_MODE=fake`                                                                                                                | Optional: in-memory Google client (no real Gmail)                                                                                                                 |
| `GOOGLE_API_BASE`                                                                                                                    | Optional: base URL of the Google APIs (default `https://www.googleapis.com`; Gmail uses `<base>/gmail/v1/...`). Tests and the kill test point it at a fake server |
| `GOOGLE_ACCESS_TOKEN`                                                                                                                | Optional: static access token instead of the refresh-token flow (tests only)                                                                                      |
| `TWILIO_API_BASE`                                                                                                                    | Optional: base URL of the Twilio REST API (default `https://api.twilio.com`), for the channel's replies and our deterministic SMS                                 |
| `WORKFLOW_POSTGRES_JOB_LOCK_STALE_SECONDS`                                                                                           | How long a SIGKILLed worker's job stays locked before another process resumes it (default 300; `live.sh` uses 30)                                                 |

Copy `.env.example` to `.env` and fill it in. Never commit it.

## Run locally

From the monorepo root, install and build eve once (the workspace `eve` package must be built):

```bash
pnpm install --filter personal-assistant...
pnpm --filter eve build
```

Then, in `apps/personal-assistant`:

```bash
# 1. Postgres world on a free port (not 5432)
docker run -d --name pa-eve-pg -e POSTGRES_USER=world -e POSTGRES_PASSWORD=world -e POSTGRES_DB=world \
  -p 127.0.0.1:54329:5432 postgres:17-alpine
export WORKFLOW_POSTGRES_URL=postgres://world:world@localhost:54329/world
pnpm db:bootstrap            # creates the schema (re-run after upgrading @workflow/world-postgres)

# 2. dev server (loads .env)
pnpm dev                     # prints: Twilio SMS route: POST /eve/v1/twilio/messages -> ...

# 3. tunnel, in another terminal (use the dev server port it prints)
ngrok http --url=<your-domain>.ngrok-free.dev <port>
```

Point the Twilio number's Messaging "A message comes in" webhook (SmsUrl, HTTP POST) at
`${TWILIO_PUBLIC_URL}/eve/v1/twilio/messages`. Production-style run: `pnpm build && pnpm start`.

## Connect Google (one-off)

```bash
pnpm google:connect
```

Starts a tiny server on `PA_CONNECT_PORT` (default 8788). Forward `${TWILIO_PUBLIC_URL}/oauth/google/callback`
to it (`ngrok http 8788` on the same domain, with the dev server stopped), open `${TWILIO_PUBLIC_URL}/`, and consent.
Scopes: `gmail.modify`, `calendar.events`, `calendar.calendarlist.readonly`, `calendar.events.freebusy`,
`userinfo.email`, `openid`; `access_type=offline`, `prompt=consent`. The refresh token goes to `PA_SECRETS_FILE`
(mode 600) and is never printed. Load it into `GOOGLE_REFRESH_TOKEN`.

## Approval and booking (F3)

- `agent/channels/twilio.ts` `onText`: the principal is the canonical phone (`+5411...` and `+54911...` are one user); replies go to the raw `From`.
  `YES <CODE>-<REV>` (case-insensitive) is matched exactly against durable proposals (`agent/lib/repo.ts`, table `pa_proposals`) with status
  `proposed`; a superseded or unknown revision never books. `STATUS` answers; `STOP`/`HELP` are left to Twilio.
- `propose_meeting` stores the proposal, sends the approval SMS itself (the model never writes it) and ends the turn.
- A valid approval starts `bookingWorkflow` (`agent/lib/booking-workflow.ts`): approve, create event, read it back, finalize, send SMS; each is its own step.
  The event id is `sha256(principal|code|rev)` truncated to 32 hex, so a replay after a crash hits Google's 409 and fetches the same event.
  `booked` is written only after the readback matches; a mismatch or a 403 sends "I could not verify the booking; nothing was confirmed." and marks `uncertain`.
- `agent/vendor/`: Google Calendar and Gmail functions copied from CueCard-AI/activepieces@7d04907 (MIT, see `LICENSE-activepieces`).

## Tests

```bash
pnpm test        # vitest
pnpm typecheck
pnpm test:kill   # SIGKILL the app after Google accepted the insert, restart: one event, one confirmation SMS (~20 s + build)
LIVE_ENV_DIR=<dir> NGROK_DOMAIN=<domain> pnpm live [-- --dry-run]   # Postgres + app + ngrok + Twilio SmsUrl
```

## Layout

- `agent/channels/twilio.ts`: eve's Twilio channel (signature check, ack-fast via `waitUntil`, allow-list in `onText`).
- `agent/lib/assistant.ts`: tool logic (search_email, get_thread, check_availability, propose_meeting, ask_clarification), system prompt.
- `agent/lib/proposals.ts`: validation (ported from the Go `validate`), short code, SMS text. `Proposal` is what approval reads.
- `agent/lib/runtime.ts`: durable session state `assistantState` (threads, proposals); `setGoogleClient` installs the Google client.
- `agent/lib/google.ts`: the `GoogleClient` interface. `google-fake.ts`: in-memory fake. `google-adapter.ts`: binds F1's standalone functions plus `google-token.ts` access tokens to the interface.
