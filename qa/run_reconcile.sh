#!/usr/bin/env bash
# QA ONLY: rebuild a disposable LOCAL Postgres (never a hosted project), load schema + synthetic seed + extras, then run the SQL-vs-engine reconciliation.
# Needs the postgres 16 binaries (/usr/lib/postgresql/16/bin) and a non-root OS user named pgqa. Exits non-zero on any difference.
set -euo pipefail; cd "$(dirname "$0")/.."
B=/usr/lib/postgresql/16/bin; D=/var/tmp/pgqa; PORT=${PGPORT:-54399}; export PGPORT=$PORT
rm -rf $D; mkdir -p $D; chown pgqa $D
su pgqa -c "$B/initdb -D $D/data -A trust >/dev/null && $B/pg_ctl -D $D/data -o '-p $PORT -k /tmp' -l $D/log -w start" >/dev/null
trap 'su pgqa -c "$B/pg_ctl -D $D/data -m immediate stop" >/dev/null 2>&1 || true' EXIT
P="psql -h /tmp -p $PORT -U pgqa -d postgres -v ON_ERROR_STOP=1 -q"
$P -c "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role postgres superuser nologin; create schema app; grant usage on schema app to anon,authenticated,service_role; create schema storage; create table storage.buckets(id text primary key,name text,public bool,file_size_limit bigint,allowed_mime_types text[]);"
for f in qa/01_base_schema.sql supabase/migrations/20261204_management_intelligence.sql supabase/migrations/20261204_student_growth.sql supabase/migrations/20261205_mi_sg_service_role_sequence_grants.sql supabase/migrations/20261205_sg_results_chain_unique.sql qa/02_seed_synthetic.sql supabase/migrations/20261206_redesign_foundation.sql qa/03_reconcile_extras.sql; do $P -f $f 2>&1 | grep -v NOTICE || true; done
OUT=$($P -f qa/04_migration_assertions.sql 2>&1 || true); echo "$OUT" | grep -E "FAIL|assertions:"; echo "$OUT" | grep -q "assertions: all passed" || { echo "migration assertions FAILED"; exit 1; }
(cd Portal && npx vite-node ../scripts/reconcile-metrics.ts)
