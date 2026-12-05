#!/usr/bin/env bash
# QA only: rebuild the disposable LOCAL database from scratch (never run against a hosted project).
set -euo pipefail; cd "$(dirname "$0")/.."
export PGPASSWORD=postgres; P="psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -q"
case "$($P -t -A -c 'select inet_server_port()')" in 5432) ;; *) echo "unexpected server"; exit 1;; esac   # local container only
# remove stored report objects through the Storage API (direct deletes are blocked), then drop the app schema in its own transaction
. /tmp/claude-0/s/690247667595/scratchpad/qa/env.sh
for i in 1 2 3; do names=$(curl -s -X POST "$API_URL/storage/v1/object/list/mi-reports" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "apikey: $SERVICE_ROLE_KEY" -H "Content-Type: application/json" -d '{"prefix":"","limit":1000}' | python3 -I -c "import sys,json;print(' '.join(x['name'] for x in json.load(sys.stdin) if isinstance(x,dict) and x.get('name')))" 2>/dev/null || true); [ -z "$names" ] && break
  for d in $names; do sub=$(curl -s -X POST "$API_URL/storage/v1/object/list/mi-reports" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "apikey: $SERVICE_ROLE_KEY" -H "Content-Type: application/json" -d "{\"prefix\":\"$d\",\"limit\":1000}" | python3 -I -c "import sys,json;print(json.dumps([sys.argv[1]+'/'+x['name'] for x in json.load(sys.stdin) if isinstance(x,dict) and x.get('name')]))" "$d" 2>/dev/null || echo '[]'); curl -s -X DELETE "$API_URL/storage/v1/object/mi-reports" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "apikey: $SERVICE_ROLE_KEY" -H "Content-Type: application/json" -d "{\"prefixes\":$sub}" >/dev/null; done; done
$P -c "drop schema if exists app cascade" 2>&1 | grep -v -E "NOTICE|DETAIL|drop cascades" || true
$P -c "create schema app"
for f in qa/01_base_schema.sql supabase/migrations/20261204_management_intelligence.sql supabase/migrations/20261204_student_growth.sql \
         supabase/migrations/20261205_mi_sg_service_role_sequence_grants.sql supabase/migrations/20261205_sg_results_chain_unique.sql qa/02_seed_synthetic.sql; do $P -f "$f" 2>&1 | grep -v NOTICE || true; done
$P -c "grant usage on schema app to anon, authenticated, service_role" ; python3 -I qa/make_sessions.py
