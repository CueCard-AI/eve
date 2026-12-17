#!/usr/bin/env bash
# CueCloud addition (CueCard-AI/eve fork, branch pa-pilot). Copies apps/personal-assistant/.output onto the
# pa-code volume of the personal-assistant namespace, then restarts the app. Run after `pnpm build`.
#   CONTEXT=cuecloud-staging bash deploy/k8s/push-code.sh
set -euo pipefail
CTX="${CONTEXT:-cuecloud-staging}"; NS=personal-assistant
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
k() { command kubectl --context "$CTX" -n "$NS" "$@"; }
[ -f "$APP_DIR/.output/server/index.mjs" ] || { echo "no build: run pnpm build first" >&2; exit 2; }
# The app keeps serving while the code uploads: an SMS that arrives with the app down is lost (Twilio does not retry).
# The volume is ReadWriteOnce, so the loader must run on the app's node.
NODE="$(k get pod -l app.kubernetes.io/name=pa -o jsonpath='{.items[0].spec.nodeName}' 2>/dev/null || true)"
k delete pod pa-code-loader --ignore-not-found --wait=true
k apply -f - <<POD
apiVersion: v1
kind: Pod
metadata: {name: pa-code-loader, namespace: personal-assistant, labels: {app.kubernetes.io/name: pa-code-loader}}
spec:
  automountServiceAccountToken: false
  restartPolicy: Never
  ${NODE:+nodeName: $NODE}
  securityContext: {runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: {type: RuntimeDefault}}
  containers:
    - name: loader
      image: node:24-slim
      command: ["sleep", "600"]
      securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: [ALL]}}
      volumeMounts: [{name: code, mountPath: /app}]
  volumes: [{name: code, persistentVolumeClaim: {claimName: pa-code}}]
POD
k wait --for=condition=Ready pod/pa-code-loader --timeout=180s
k exec pa-code-loader -- sh -c 'rm -rf /app/.output.new /app/.output.old && mkdir -p /app/.output.new'
COPYFILE_DISABLE=1 tar --no-xattrs -C "$APP_DIR/.output" -czf - . | k exec -i pa-code-loader -- tar -C /app/.output.new -xzf -
k exec pa-code-loader -- sh -c 'if [ -d /app/.output ]; then mv /app/.output /app/.output.old; fi; mv /app/.output.new /app/.output && ls /app/.output/server/index.mjs && du -sh /app/.output'
k delete pod pa-code-loader --wait=false
if k get deploy/pa >/dev/null 2>&1; then
  k scale deploy/pa --replicas=1
  k rollout restart deploy/pa
  k rollout status deploy/pa --timeout=240s
fi
echo "code pushed"
