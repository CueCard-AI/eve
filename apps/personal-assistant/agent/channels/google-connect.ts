// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// Per-user Google consent: GET /eve/v1/google/connect (signed link -> Google) and GET /eve/v1/google/callback.
// The public redirect URI is /oauth/google/callback; the reverse proxy rewrites it to GOOGLE_CALLBACK_ROUTE.
import { defineChannel, GET } from "eve/channels";
import { GOOGLE_CALLBACK_ROUTE, GOOGLE_CONNECT_PATH } from "../lib/connect-link.js";
import { handleCallback, handleConnect } from "../lib/google-connect-handlers.js";
import { getConnectionStore } from "../lib/google-connections.js";
import { tokenKeyFromEnv } from "../lib/token-crypto.js";

const NOT_CONFIGURED = (): Response => new Response("Not available.", { status: 400 });

function base() {
  const secret = process.env.PA_CONNECT_SECRET;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const publicUrl = process.env.TWILIO_PUBLIC_URL;
  if (!secret || !clientId || !clientSecret || !publicUrl) return null;
  return { secret, clientId, clientSecret, publicUrl };
}

export default defineChannel({
  routes: [
    GET(GOOGLE_CONNECT_PATH, async (request) => {
      const c = base();
      return c ? handleConnect(new URL(request.url), c) : NOT_CONFIGURED();
    }),
    GET(GOOGLE_CALLBACK_ROUTE, async (request) => {
      const c = base();
      return c
        ? handleCallback(new URL(request.url), {
            ...c,
            store: getConnectionStore(),
            key: () => tokenKeyFromEnv(),
          })
        : NOT_CONFIGURED();
    }),
  ],
});
