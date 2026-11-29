#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

npm ci
npx playwright install chromium

if ! command -v pg_ctlcluster >/dev/null 2>&1; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq postgresql postgresql-contrib
fi

npm run build
