// CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
// One-off: runs the Google OAuth consent flow locally and stores the refresh token in PA_SECRETS_FILE.
// Usage: pnpm google:connect   (needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, TWILIO_PUBLIC_URL, PA_SECRETS_FILE)
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  buildAuthUrl,
  exchangeCode,
  OAUTH_CALLBACK_PATH,
  redirectUri,
  writeRefreshToken,
} from "../agent/lib/google-oauth.ts";

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is required.`);
    process.exit(1);
  }
  return v;
}

const clientId = need("GOOGLE_CLIENT_ID");
const clientSecret = need("GOOGLE_CLIENT_SECRET");
const publicUrl = need("TWILIO_PUBLIC_URL");
const secretsFile = need("PA_SECRETS_FILE");
const port = Number(process.env.PA_CONNECT_PORT ?? 8788);
const state = randomBytes(16).toString("hex");

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/") {
    res.writeHead(302, { location: buildAuthUrl({ clientId, publicUrl, state }) }).end();
    return;
  }
  if (url.pathname !== OAUTH_CALLBACK_PATH) {
    res.writeHead(404).end("not found");
    return;
  }
  const code = url.searchParams.get("code");
  if (url.searchParams.get("state") !== state || !code) {
    res.writeHead(400).end("invalid state or missing code");
    return;
  }
  try {
    const { refreshToken } = await exchangeCode({ clientId, clientSecret, publicUrl, code });
    writeRefreshToken(secretsFile, refreshToken);
    res.writeHead(200, { "content-type": "text/plain" }).end("Connected. You can close this tab.");
    console.log(`Refresh token written to ${secretsFile} (mode 600).`);
    server.close();
  } catch (err) {
    res.writeHead(500).end("token exchange failed");
    console.error(err instanceof Error ? err.message : "token exchange failed");
  }
});

server.listen(port, () => {
  console.log(`Listening on http://localhost:${port}. Forward ${redirectUri(publicUrl)} to this port (ngrok http ${port}).`);
  console.log(`Open ${publicUrl.replace(/\/+$/, "")}/ in a browser to start the consent flow.`);
});
