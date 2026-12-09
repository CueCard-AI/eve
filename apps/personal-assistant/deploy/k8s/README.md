# personal-assistant on cuecloud-staging

CueCloud addition (CueCard-AI/eve fork, branch `pa-pilot`). This is the pilot's deployment on the staging cluster. It is applied by hand with `kubectl`; Flux and `cuecloud-infra` do not own the namespace.

| File                     | What                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `00-namespace.yaml`      | namespace `personal-assistant`, pod security `restricted`                                                                          |
| `10-postgres.yaml`       | CNPG cluster `pa-pg`: the eve workflow world (database `world`, 1 instance, 2 Gi)                                                  |
| `20-app.yaml`            | the app (`node:24-slim` running the Nitro build from the `pa-code` volume), 1 replica, plus its service                            |
| `30-edge.yaml`           | public edge: a DigitalOcean load balancer (TCP 80/443) in front of Caddy                                                           |
| `31-edge-caddyfile.yaml` | Caddy site: Let's Encrypt for the public name; it proxies only `/eve/v1/health` and `/eve/v1/twilio/*`, and everything else is 404 |
| `40-network.yaml`        | only the edge reaches the app, and only the app reaches the database                                                               |
| `push-code.sh`           | copies `.output` onto `pa-code` and restarts the app                                                                               |

There is no custom image because the `cuecloud` registry is at its 5-repository limit.

## First deploy

```
k() { command kubectl --context cuecloud-staging "$@"; }
k apply -f 00-namespace.yaml -f 10-postgres.yaml -f 40-network.yaml -f 30-edge.yaml
# secret pa-env: the same KEY=VALUE names live.sh requires, plus TWILIO_PUBLIC_URL=https://<public name>
k -n personal-assistant create secret generic pa-env --from-env-file=<file, mode 600>
k apply -f 20-app.yaml && pnpm build && bash push-code.sh
```

Then bootstrap the world schema once (`pnpm db:bootstrap`) with `WORKFLOW_POSTGRES_URL` pointed at a port-forward of `svc/pa-pg-rw`. Take the user and password from the `pa-pg-app` secret's `uri`.

Finally, set the Caddyfile's site name and `TWILIO_PUBLIC_URL` to the same public name. Twilio's signature is checked over that exact URL. Point the number's SmsUrl at `https://<name>/eve/v1/twilio/messages`.

## Update the code

`pnpm build && bash deploy/k8s/push-code.sh`

## Public name

Today the name is `pa.<lb-ip-dashed>.sslip.io`, which resolves with no DNS setup. A `cuecloud.io` record (DNS only, not proxied) pointing at the same IP can replace it. Change it in the Caddyfile, `TWILIO_PUBLIC_URL` and the Twilio SmsUrl together.
