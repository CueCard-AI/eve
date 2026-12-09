# personal-assistant (CueCloud pilot)

An eve agent: SMS in (Twilio) -> reads Gmail -> proposes ONE meeting -> asks for approval by SMS
(`YES <CODE>-<REV>`). Booking and the approval handler are the next task (F3); this app ends at the proposal.

## Environment

| Variable | Meaning |
| --- | --- |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | Twilio credentials and the sending number |
| `TWILIO_PUBLIC_URL` | Public base URL (ngrok). The signature URL is this plus `/eve/v1/twilio/messages` |
| `PA_ALLOWED_PHONES` | Comma-separated allow-list; both sides canonicalised (`+54` + 10 digits not starting with 9 becomes `+549...`) |
| `MODEL_BASE_URL` (default `https://openrouter.ai/api/v1`), `MODEL_API_KEY`, `MODEL_NAME` (default `thinkingmachines/inkling-2-mini`) | OpenAI-compatible model; max output tokens fixed at 2048 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | Google OAuth; access tokens are refreshed on demand and cached |
| `PA_SECRETS_FILE` | Where `google:connect` writes `GOOGLE_REFRESH_TOKEN=...` (mode 600) |
| `WORKFLOW_POSTGRES_URL` | Postgres world connection string |
| `PA_GOOGLE_MODE=fake` | Optional: in-memory Google client (no real Gmail) |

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

## Tests

```bash
pnpm test        # vitest
pnpm typecheck
```

## Layout and seams for F3

- `agent/channels/twilio.ts`: eve's Twilio channel (signature check, ack-fast via `waitUntil`, allow-list in `onText`).
- `agent/lib/assistant.ts`: tool logic (search_email, get_thread, check_availability, propose_meeting, ask_clarification), system prompt.
- `agent/lib/proposals.ts`: validation (ported from the Go `validate`), short code, SMS text. `Proposal` is what approval reads.
- `agent/lib/runtime.ts`: durable session state `assistantState` (threads, proposals); `setGoogleClient` installs the Google client.
- `agent/lib/google.ts`: the `GoogleClient` interface. `google-fake.ts`: in-memory fake. `google-adapter.ts`: binds F1's standalone functions plus `google-token.ts` access tokens to the interface.
