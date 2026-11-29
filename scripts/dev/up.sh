#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=scripts/dev/env.sh
source scripts/dev/env.sh

if curl -s -o /dev/null -m 2 "http://${SERVICE_HOST}:${SERVICE_PORT}/health"; then
  echo "[up] serve already answers on ${SERVICE_HOST}:${SERVICE_PORT}. Open ${PIRATE_RADIO_PUBLIC_URL}, or set SERVICE_PORT and LOCAL_OIDC_PORT to boot a second stack." >&2
  exit 1
fi

npm run build
bash scripts/dev/start.sh

oidc_pid=""
cleanup() {
  if [ -n "$oidc_pid" ]; then kill "$oidc_pid" 2>/dev/null || true; fi
}
trap cleanup EXIT

if curl -sk -o /dev/null -m 2 "$PIRATE_RADIO_OIDC_ISSUER/.well-known/openid-configuration"; then
  echo "[up] reusing local OIDC issuer at $PIRATE_RADIO_OIDC_ISSUER"
else
  node scripts/dev/local-oidc.mjs &
  oidc_pid=$!
fi

echo "[up] reader: ${PIRATE_RADIO_PUBLIC_URL} (sign-in auto-approves ${LOCAL_OIDC_USERNAME:-demo.reader})"
bash scripts/dev/serve.sh
