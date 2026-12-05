# Supabase Edge Function Deployment Report — MI + Student Growth Passport

# UPDATE 2026-12-04 (later) — migrations applied, functions DEPLOYED

Owner approved in chat. Executed from the cloud session only (no local machine involved):
- Migrations `management_intelligence` and `student_growth` applied via the Supabase connector. Verified read-only: all 18 `app.mi_*` / `app.sg_*` tables exist with RLS enabled and forced.
- Credential: Supabase API token saved as an environment network secret for `api.supabase.com` (injected by the proxy; value never seen or printed). Supabase CLI 3.5.0 authenticated and listed project `denmdonkbmcmqfxlunpy`.
- `npx supabase functions deploy <fn> --remote=denmdonkbmcmqfxlunpy --use-api --yes` for **`mi-api` and `student-growth-api` only**. Both are v1, ACTIVE, `verify_jwt: true`. All other functions are unchanged (versions identical to the earlier listing).

| Item | Status |
|---|---|
| `mi-api` | **DEPLOYED** (v1, ACTIVE) |
| `student-growth-api` | **DEPLOYED** (v1, ACTIVE) |
| Both migrations | **APPLIED** |
| Cron jobs, `MI_CRON_SECRET`, Vault secret | **NOT APPLIED / NOT SET** (not approved yet) |
| Authenticated (Management / teacher) behaviour and live data figures | **NOT VERIFIED** — needs a real session token |

Live invocations (VERIFIED LIVE, no real session token used):
- Request without any JWT → HTTP 401 `Missing authorization header` (platform `verify_jwt`).
- With the public anon key, no / invalid `x-session-token`: `mi-api miDashboard` and `student-growth-api sgGetConfig` → `Not signed in or session expired.`
- Cron-only functions (`miRunWeek`, `sgCronGenerate`) without the secret → `Not allowed.` (also because `MI_CRON_SECRET` is unset, so cron entry points are closed).
- Unknown function name → `Unknown function: nope`.
This proves both functions boot, import their dependencies and enforce authentication. It does not yet prove they work against live data.

Remaining: authenticated checks (teacher denied on management endpoints; Management gets data; 193-student roster and week 23–28 Nov figures), then optional `MI_CRON_SECRET` + cron.

---


> The sections below are the pre-deployment report, kept for history; the table above supersedes their NOT DEPLOYED / NOT APPLIED statuses.

Date: 2026-12-04 · Project: `denmdonkbmcmqfxlunpy` · Branch: `handoff/mi-sg-deploy`
No secrets or student data appear in this report.

## Bottom line
**Nothing was deployed, applied or changed.** Both functions are NOT DEPLOYED. All production steps below await the owner's separate explicit approval in chat.

| Item | Status |
|---|---|
| `mi-api` | **NOT DEPLOYED** (awaiting approval; also depends on migration 1) |
| `student-growth-api` | **NOT DEPLOYED** (awaiting approval; also depends on migration 2) |
| Migration `20261204_management_intelligence.sql` | **NOT APPLIED** |
| Migration `20261204_student_growth.sql` | **NOT APPLIED** |
| `supabase/ops/mi_sg_cron.sql`, `MI_CRON_SECRET`, Vault `mi_cron_secret` | **NOT APPLIED / NOT SET** |
| Live invocation / auth verification | **NOT DONE** (nothing deployed, so nothing is VERIFIED LIVE) |

## Environment findings
- `SUPABASE_ACCESS_TOKEN`: **not set** in this cloud environment, so the Supabase CLI cannot be used.
- A **Supabase connector (MCP) is present**. It was used for **read-only** calls only (`list_edge_functions`, `list_migrations`):
  - Production has 17 existing functions; neither `mi-api` nor `student-growth-api` is among them. They all show `verify_jwt: true` except `whatsapp-api` (false), which is unrelated and untouched.
  - The production migration history lists only `20261125111459 class_incharge_fee_followup` and `20261125112214 followup_sequence_grants`, so no MI/SG migration is applied.
- Deno is not installed (the bundle check used esbuild instead).

## Checks run in this session
1. **Portal tests** (`cd Portal && npm ci && npx vitest run`): **VERIFIED LOCALLY ONLY.** 21 files (20 passed, 1 failed). 314 tests (313 passed, 1 failed).
   - The one failure is `tests/progress-report-marks.test.ts` ("Live API Payload Integration"). It `require`s a hard-coded Windows path (`C:/Users/.../sample_c8_fa1.json`) that exists only on the owner's machine. It is environmental and unrelated to MI/SG.
   - The 2 known follow-up failures did not appear (those test files are absent here), as predicted.
2. **esbuild bundle check** (`--bundle --platform=neutral --format=esm`, `https://*` and `npm:*` externalised): **both PASS with no errors**.
   - `mi-api/index.ts` → 135.2 kB.
   - `student-growth-api/index.ts` → 65.0 kB.
   - This proves only that imports resolve and the syntax is valid. It is not a Deno type-check and not a runtime test. No source changes were needed.
3. PGlite migration dry-run from the handoff (§4): both migrations ran twice without error. This proves syntax and idempotency only, not compatibility with the full production schema.

## Exact production sequence (for owner approval, in this order)
| # | Step | Detail |
|---|---|---|
| 1 | Apply `supabase/migrations/20261204_management_intelligence.sql` | MI migration. Needs `app.users`. |
| 2 | Apply `supabase/migrations/20261204_student_growth.sql` | SG migration. Needs `app.users` and `app.students(student_uuid)`. |
| 3 | Set function secret `MI_CRON_SECRET` | Owner generates the value. Never commit or print it. |
| 4 | Deploy `mi-api`, then `student-growth-api` | Default `verify_jwt: true`. The platform provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Deploy no other function. |
| 5 | Verify by real invocation | See the list below. |
| 6 (optional) | Run `vault.create_secret('<MI_CRON_SECRET value>','mi_cron_secret')`, then `supabase/ops/mi_sg_cron.sql` | Only after steps 1–5 pass. |

Verification in step 5, using an owner-supplied test login:
- Unauthenticated call → "Not signed in…".
- Teacher call → denied on management endpoints.
- Management call → data.
- Roster counts match the live DB: 193 open 2026-27 enrollments, per class Nursery 15, LKG 14, UKG 16, 1:16, 2:11, 3:15, 4:21, 5:12, 6:10, 7:14, 8:18, 9:15, 10:16.
- Week 23–28 Nov 2026 figures: attendance 1,612 P / 318 A = 83.5%; non-void fee collection ₹1,22,300; 20 mark rows without score and not absent.

Migrations can be applied via the Supabase connector (`apply_migration`) or the CLI (needs `SUPABASE_ACCESS_TOKEN`). The ordering between the two migrations is for safety only, since they do not reference each other's tables.

## Production DB changes, by artifact
All changes are additive. No existing table, column, policy or function is altered.

**Migration 1 — Management Intelligence** (8 tables in schema `app`):
- Tables: `mi_settings`, `mi_runs`, `mi_snapshots`, `mi_verifications`, `mi_findings`, `mi_actions`, `mi_action_history`, `mi_reports`.
- Indexes: `ix_mi_snap_week`, `ix_mi_verif_week`, `ix_mi_findings_week`, `ix_mi_actions_open`, `ix_mi_ah_action`.
- Function and triggers: `app.mi_block_mutation()`, plus `trg_mi_snapshots_ro` and `trg_mi_action_history_ro`, which make those two tables append-only.
- RLS is enabled and forced on all 8 tables, with no policies. Only the service-role function can access them.
- Inserts one row into `storage.buckets`: private bucket `mi-reports` (`on conflict do nothing`).

**Migration 2 — Student Growth** (10 tables in schema `app`):
- Tables: `sg_settings`, `sg_areas`, `sg_competencies`, `sg_competency_grades`, `sg_assignments`, `sg_cycles`, `sg_tasks`, `sg_results`, `sg_remarks`, `sg_reports`.
- Indexes: `ix_sg_comp_area`, `uq_sg_assign_open` (unique), `ix_sg_assign_user`, `ix_sg_tasks_class`, `ix_sg_tasks_student`, `ix_sg_res_student`, `ix_sg_res_task`, `ix_sg_reports_year`.
- Function and trigger: `app.sg_block_mutation()` and `trg_sg_results_ro`, which make `sg_results` append-only.
- RLS is enabled and forced on all 10 tables, with no policies.
- The handoff reports 18 `mi_*`/`sg_*` tables in total.

**Edge Function secret:** `MI_CRON_SECRET` (new).

**Ops script `supabase/ops/mi_sg_cron.sql`** (manual, not a migration). It creates a Vault secret and 3 `pg_cron` jobs that call `net.http_post` with an `x-cron-secret` header:
- `mi-weekly-report`: Sat 16:30 UTC (22:00 IST).
- `mi-weekly-catchup`: Sun 03:30 UTC (09:00 IST).
- `sg-daily-generate`: daily 00:30 UTC (06:00 IST). This one creates assessment tasks, which is a data-writing action.
- Rollback: `select cron.unschedule('mi-weekly-report'); select cron.unschedule('mi-weekly-catchup'); select cron.unschedule('sg-daily-generate');`

**Edge Functions:** two new functions, `mi-api` and `student-growth-api`. They are not deployed, and no existing function is changed.

## Per-function detail
| | `mi-api` | `student-growth-api` |
|---|---|---|
| Status | NOT DEPLOYED | NOT DEPLOYED |
| Error | none (bundle OK) | none (bundle OK) |
| Dependencies | `https://esm.sh/@supabase/supabase-js@2`; sibling files; `render.ts` lazily loads `npm:pdf-lib@1.17.1` and `npm:pptxgenjs@4.0.1` and degrades to ANALYSED if they fail | `https://esm.sh/@supabase/supabase-js@2`; sibling files |
| Auth verification | NOT DONE | NOT DONE |
| Live invocation | NOT DONE | NOT DONE |
| Blockers | Owner approval for migration 1, secret and deploy. Deployment channel needs `SUPABASE_ACCESS_TOKEN` (CLI) or the connector's `deploy_edge_function`. | Same, with migration 2 |

*Deployed* and *operational against the live DB* are different states. Neither has been reached.

## Open items
- The Windows-path test in `progress-report-marks.test.ts` should be fixed or skipped by the owner. It was not touched here.
- Step 6 of the handoff (no service-role value in `Portal/*`) was not re-run in this session.
