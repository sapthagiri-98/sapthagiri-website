#!/usr/bin/env bash
# Type-checks every Edge Function entry point that the redesign touches. Needs Deno (set DENO=/path/to/deno if it is not on PATH).
set -euo pipefail; cd "$(dirname "$0")/.."; D=${DENO:-deno}
for f in mi-api fln-api hall-ticket-api staff-attendance-api; do echo "== $f"; "$D" check --no-lock "supabase/functions/$f/index.ts"; done
echo "deno check: all passed"
