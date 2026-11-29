#!/usr/bin/env bash
export PIRATE_RADIO_DEV_STACK=1

export PIRATE_RADIO_DEV_DIR="${PIRATE_RADIO_DEV_DIR:-/tmp/pirate-radio-dev}"

export DATABASE_URL="${DATABASE_URL:-postgres://pirate_radio:pirate_radio@127.0.0.1:5432/pirate_radio}"

# Defaults to `localhost` so it matches the origin Cursor Desktop forwards to
# your machine (`http://localhost:8123`); otherwise the OAuth transaction cookie
# is set on one host and the callback lands on another (`127.0.0.1`), which fails
# with invalid_oidc_callback.
export PIRATE_RADIO_DEV_HOST="${PIRATE_RADIO_DEV_HOST:-localhost}"

export LOCAL_OIDC_HOST="${LOCAL_OIDC_HOST:-$PIRATE_RADIO_DEV_HOST}"
export LOCAL_OIDC_PORT="${LOCAL_OIDC_PORT:-9443}"
export LOCAL_OIDC_CLIENT_ID="${LOCAL_OIDC_CLIENT_ID:-pirate-radio-local}"

export PIRATE_RADIO_OIDC_ISSUER="${PIRATE_RADIO_OIDC_ISSUER:-https://${LOCAL_OIDC_HOST}:${LOCAL_OIDC_PORT}}"
export PIRATE_RADIO_OIDC_CLIENT_ID="${PIRATE_RADIO_OIDC_CLIENT_ID:-$LOCAL_OIDC_CLIENT_ID}"
export PIRATE_RADIO_OIDC_CLIENT_SECRET="${PIRATE_RADIO_OIDC_CLIENT_SECRET:-local-secret}"

export SERVICE_HOST="${SERVICE_HOST:-127.0.0.1}"
export SERVICE_PORT="${SERVICE_PORT:-8123}"
export PIRATE_RADIO_PUBLIC_URL="${PIRATE_RADIO_PUBLIC_URL:-http://${PIRATE_RADIO_DEV_HOST}:${SERVICE_PORT}}"

export PIRATE_RADIO_LIBRARY_DIR="${PIRATE_RADIO_LIBRARY_DIR:-${PWD}/output/library}"
export PIRATE_RADIO_STATE_PATH="${PIRATE_RADIO_STATE_PATH:-${PIRATE_RADIO_LIBRARY_DIR}/state.json}"

export PWR_HEADLESS="${PWR_HEADLESS:-true}"
export NODE_TLS_REJECT_UNAUTHORIZED="0"
