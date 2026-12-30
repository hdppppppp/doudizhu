#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
docker compose version >/dev/null
test -s rongxia-ai-full-linux-amd64.tar.gz
test -s compose.yaml
sha256sum --ignore-missing -c SHA256SUMS
gzip -dc rongxia-ai-full-linux-amd64.tar.gz | docker load
docker compose up -d
for attempt in $(seq 1 90); do
  if curl --silent --fail http://127.0.0.1:8000/healthz; then
    printf '\nAI service is ready. API key: docker compose exec -T ai cat /data/api-key\n'
    exit 0
  fi
  sleep 1
done
docker compose logs --tail=50 ai
exit 1
