# SESSION HANDOFF — Management Intelligence (MI) + Student Growth Passport (SG)

Written 2026-12-04. Supabase project `denmdonkbmcmqfxlunpy` (ap-south-1). No secrets are stored in this file.

## 0. Hard rules (carry over unchanged)
- Do NOT apply production migrations, generate production assessment tasks, edit student records/permissions, change cron jobs, or deploy/modify any Edge Function other than `mi-api` and `student-growth-api`. Migrations need the owner's **separate explicit approval**.
- Read-only SQL against production is allowed. Never print secrets, tokens, service-role keys or student phone numbers; mask student names.
- Do not push to GitHub / open PRs unless the owner has approved (the owner earlier said "do not commit to github yet").
- Do not claim success from local/in-memory tests alone; label results VERIFIED LIVE / VERIFIED LOCALLY ONLY / NOT DEPLOYED / BLOCKED / FAILED.

## 1. Repository state
- Branch `main`; 3 local commits on top of `origin/main` (`f3eecde`): `cc7d3e6` (MI+SG feature), `bf6fde9` (QA fixes), `78631ab` (dev-API isolation + `LIVE_CONNECTIVITY_AND_QA_REPORT.md`), plus the commit containing this file.
- Code: `supabase/functions/mi-api/`, `supabase/functions/student-growth-api/`, `supabase/migrations/20261204_management_intelligence.sql`, `supabase/migrations/20261204_student_growth.sql`, `supabase/ops/mi_sg_cron.sql`, `Portal/{management-intelligence,weekly-verification,student-growth}.{html,js}`, `Portal/sg-annual-pdf.js`, `scripts/dev-api.ts`, `scripts/mi-render.mjs`, `.github/workflows/mi-weekly-render.yml`, docs (`DEPLOYMENT_GUIDE.md`, `DATABASE_MIGRATIONS.md`, `TESTING_REPORT.md`, `LIVE_CONNECTIVITY_AND_QA_REPORT.md`, …).
- The owner's UNRELATED uncommitted work exists only on their Windows machine and was deliberately NOT committed: `Portal/dashboard.js`, `Portal/user-management.{html,js}`, `Portal/class-followup.*`, `Portal/class-incharge-admin.js`, `Portal/firebase-messaging-sw.js`, follow-up tests, `scripts/hdfc_upi_gmail_monitor.gs`, `supabase/functions/{followup-api,upi-inbox-api}`, two older migrations, `staging/` (contains a data backup — must NOT be pushed), `Claude outputs/`, `.claude/`. A cloud checkout will therefore lack these; the 2 failing tests in `Portal/tests/followup-checkbox-ui.test.ts` depend on them and only exist locally.

## 2. Key findings so far
- Fake student names came from the local in-memory dev API (`scripts/dev-api.ts`) that an earlier `config.js` override made the localhost default. Now opt-in via `?devapi=1` with a red banner; pages otherwise show "Unable to load school data. Please check the connection or contact the administrator."
- Live DB (read-only verified): 271 students (201 active), 433 enrollments, 193 open 2026-27 enrollments over 13 classes (Nursery 15, LKG 14, UKG 16, 1:16, 2:11, 3:15, 4:21, 5:12, 6:10, 7:14, 8:18, 9:15, 10:16), 13 active primary class in-charges all mapped to real users, `app.whoami(p_token text)` exists, `fee_settings.CurrentYear = 2026-27`. `app.timetable` is empty; MI correctly reads `hw_timetable` (654 rows). All columns used by the services exist. Independent expected values for week 23–28 Nov 2026: attendance 1,612 P / 318 A = 83.5% (24 Nov holiday has no marks); non-void fee collection ₹1,22,300; 20 mark rows without score and not absent.
- Extensions installed live: pgcrypto, supabase_vault, pg_cron, pg_net. Storage bucket `mi-reports` does NOT exist yet (the MI migration inserts it).

## 3. Deployment status (as of this handoff)
| Item | Status |
|---|---|
| `mi-api` | NOT DEPLOYED |
| `student-growth-api` | NOT DEPLOYED |
| Migrations `20261204_management_intelligence.sql`, `20261204_student_growth.sql` | NOT APPLIED (awaiting owner approval) |
| `supabase/ops/mi_sg_cron.sql`, secret `MI_CRON_SECRET`, Vault `mi_cron_secret` | NOT APPLIED / NOT SET |
| Supabase CLI | `npx supabase` v3.5.0 runs; **not authenticated** (`AccessTokenRequiredError`) — needs `supabase login` or `SUPABASE_ACCESS_TOKEN` (owner-provided). `supabase/.temp/project-ref` = `denmdonkbmcmqfxlunpy` (linked file present; `supabase/.temp` is local state). Deno is not installed locally. |
| Alternative | The Supabase MCP connector (`deploy_edge_function`) is authenticated in the desktop session; may not exist in the cloud session. |

Function facts: both are self-contained (only `https://esm.sh/@supabase/supabase-js@2` plus sibling files; `mi-api/render.ts` lazily loads `npm:pdf-lib@1.17.1` and `npm:pptxgenjs@4.0.1` and degrades to ANALYSED if they fail). Env: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (platform-provided), `MI_CRON_SECRET` (must be set as a function secret; guards `miRunWeek`, `miRenderModel`, `miStoreReports`, `sgCronGenerate`). Use default `verify_jwt` (true) like `followup-api`; the frontend sends the anon key as Bearer.

## 4. Work in progress when the session stopped
A background job in `<scratchpad>/dry` was dry-running both migrations (twice, to prove idempotency) in an in-memory PGlite Postgres with stub `app.users(id bigint)`, `app.students(student_uuid uuid)` and `storage.buckets`, then checking RLS is enabled+forced on all 18 new tables. **Result unknown** (machine shutdown) — redo it: `npm i @electric-sql/pglite` in a scratch dir and run both files twice. Also planned: bundle-check both functions (esbuild with https/npm externals) since Deno is unavailable.

## 5. Remaining tasks (in order)
1. Re-run the PGlite migration dry-run; fix any SQL error in the migration files; run `cd Portal && npx vitest run` (expect only the 2 follow-up failures locally; in a cloud checkout those follow-up tests are absent).
2. Bundle-check `mi-api` and `student-growth-api`.
3. Produce the exact production migration sequence for the owner (order: MI migration → SG migration; MI references `app.users`; SG references `app.users`, `app.students`; create bucket via migration; later `mi_sg_cron.sql` after setting Vault secret). **Ask for approval before applying anything.**
4. After approval: apply migrations, set `MI_CRON_SECRET`, deploy ONLY `mi-api` and `student-growth-api` to `denmdonkbmcmqfxlunpy`, then invoke each with a real session token (owner supplies a test login; never print it) and verify: unauthenticated → "Not signed in…", teacher → denied on management endpoints, Management → data; compare roster counts (193 / per-class above) and the week figures in §2.
5. Write `SUPABASE_EDGE_FUNCTION_DEPLOYMENT_REPORT.md` (per function: name, status, error, dependencies, auth verification, invocation result, blockers; distinguish *deployed* from *operational against live DB*).
6. Confirm no service-role value appears in `Portal/*` (last grep: only the anon JWT is present).

## 6. Resuming on Claude Code on the web
1. Open claude.ai/code, connect the GitHub repo `sapthagiri-98/sapthagiri-website`, select the branch the owner pushed for this handoff (see the chat for its name), and start a session with: "Read SESSION_HANDOFF.md and continue from §5 step 1."
2. Provide in the cloud environment (as environment secrets, not in chat/repo): `SUPABASE_ACCESS_TOKEN`. Connect the Supabase connector if you want read-only SQL checks.
3. `cd Portal && npm ci` for tests.
