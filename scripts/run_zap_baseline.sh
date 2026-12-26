#!/usr/bin/env bash
set -euo pipefail

STAGING_URL="${STAGING_URL:-}"
if [ -z "$STAGING_URL" ]; then
  echo "Usage: STAGING_URL=https://staging.verity.app $0" >&2
  exit 1
fi

mkdir -p reports
docker run --rm \
  -v "$(pwd)/.zap:/zap/wrk/:ro" \
  -v "$(pwd)/reports:/zap/reports:rw" \
  ghcr.io/zaproxy/zaproxy:stable \
  zap-baseline.py \
    -t "$STAGING_URL" \
    -c /zap/wrk/rules.tsv \
    -r /zap/reports/zap-baseline-report.html
