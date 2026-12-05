#!/usr/bin/env bash
# QA only: run the two Edge Function entrypoints (the exact repo files) under real Deno against the LOCAL Supabase stack.
# (The Edge Runtime container cannot trust this sandbox's TLS proxy, so the same code runs under host Deno 2.x.)
set -e; cd "$(dirname "$0")/.."
DENO=${DENO:-deno}; . /tmp/claude-0/s/690247667595/scratchpad/qa/env.sh
pkill -f "deno run -A --no-lock supabase/functions" 2>/dev/null || true; sleep 1
for pair in mi-api:9001 student-growth-api:9002; do n=${pair%%:*}; p=${pair##*:}
  DENO_CERT=${DENO_CERT:-/root/.ccr/ca-bundle.crt} DENO_SERVE_ADDRESS=tcp:127.0.0.1:$p SUPABASE_URL=http://127.0.0.1:54321 \
  SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY MI_CRON_SECRET=$MI_CRON_SECRET nohup $DENO run -A --no-lock supabase/functions/$n/index.ts > qa/fn-$n.log 2>&1 &
done
for p in 9001 9002; do for i in $(seq 1 60); do curl -s -m 2 -o /dev/null -X POST http://127.0.0.1:$p/ -d '{}' && break; sleep 1; done; done; echo functions up
