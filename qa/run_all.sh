#!/usr/bin/env bash
# QA only: clean rebuild of the LOCAL stack data, restart functions on the current repo code, run every suite.
set -e; cd "$(dirname "$0")/.."
. /tmp/claude-0/s/690247667595/scratchpad/qa/env.sh; . /tmp/claude-0/s/690247667595/scratchpad/qa/fn.env
export MI_CRON_SECRET ANON_KEY API_URL DENO=${DENO:-/tmp/claude-0/s/690247667595/scratchpad/denotest/node_modules/deno/deno}
qa/reset_and_seed.sh 2>&1 | grep -E "ERROR|sessions" || true
qa/run_functions.sh
for s in sg mi security resilience; do [ -f qa/$s.test.mjs ] && node qa/$s.test.mjs 2>&1 | grep -vE "^(ERROR|CONTEXT|HINT|LINE|\s+\^)" | tee qa/out/$s.log | grep -E "^(FAIL|BLOCKED|== )" || true; done
