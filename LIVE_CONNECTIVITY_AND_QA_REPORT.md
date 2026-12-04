# Live Connectivity and QA Report — Management Intelligence & Student Growth Passport

Date: 2026-12-04. Project `denmdonkbmcmqfxlunpy`. **Only read-only SQL (SELECT) and metadata listings were run against production. Nothing was inserted, updated, deployed, migrated or deleted.** Student names are masked in this report; no phone numbers, tokens or keys are reproduced.

Status vocabulary: VERIFIED LIVE (checked against the real database) · VERIFIED LOCALLY ONLY (in-memory/test double) · NOT DEPLOYED · BLOCKED · FAILED.

## A. POST-DEPLOYMENT LIVE VERIFICATION (2026-12-04, supersedes the "NOT DEPLOYED" statuses in §1–§20 below)
Scope: both migrations are applied and both Edge Functions are deployed (see `SUPABASE_EDGE_FUNCTION_DEPLOYMENT_REPORT.md`). This section records what was checked **from the cloud session without any user login**. No production data was created or modified by these checks (only SELECTs and unauthenticated/rejected API calls; verified afterwards: all 18 `mi_*`/`sg_*` tables still have 0 rows). Cron: 0 jobs. `MI_CRON_SECRET`: not set.

Result in one line: **deployed and authentication/RLS boundaries verified live; the authenticated data paths (Management dashboard figures, class rosters through the API, teacher denial) are NOT yet verified because they need a real portal session.** The owner-run steps are in `LIVE_VERIFICATION_CHECKLIST.md`; the SQL in `supabase/ops/mi_sg_live_diagnostics.sql`.

### A-1 Status table
| Item | Status |
|---|---|
| `mi-api`, `student-growth-api` deployed, v1, ACTIVE, `verify_jwt` on | **VERIFIED LIVE** (function list) |
| Request without JWT rejected (401 `Missing authorization header`) | **VERIFIED LIVE** |
| Anon key + no/invalid `x-session-token` → "Not signed in or session expired." (`miDashboard`, `sgGetConfig`) | **VERIFIED LIVE** |
| Cron-only functions (`miRunWeek`, `sgCronGenerate`) refused without secret → "Not allowed." | **VERIFIED LIVE** |
| Functions boot and load their imports | **VERIFIED LIVE** (they answer with their own JSON errors). |
| Functions can reach the database with the service role | **NOT VERIFIED**: an invalid token and a database error both return the same "Not signed in…" text, so the unauthenticated probes do not prove it. First proof will be a Management call returning data. |
| 18 tables exist, RLS enabled + forced, 0 policies, 0 grants to `anon`/`authenticated`, bucket `mi-reports` private | **VERIFIED LIVE** (catalog queries) |
| Management sees MI / SG data; figures equal source tables | **NOT VERIFIED** (needs Management session) |
| Teacher denied on Management endpoints ("Management only." is the server text) | **VERIFIED LOCALLY ONLY** (needs teacher session live) |
| 13 class rosters returned by the API with real names | **NOT VERIFIED** through the API; expected counts below are **VERIFIED LIVE against the database** |
| SG assessment history, baseline preservation, missing/absent handling | **VERIFIED LOCALLY ONLY** — cannot be tested live without writing permanent student records (SG tables are empty; results are append-only) |
| MI weekly run / snapshots / PDF+PPTX in storage | **NOT TESTED** (writes data; cron secret not set) |
| Cron jobs | **NOT ENABLED** (by instruction) |

### A-2 Security probes (live, no login)
| Probe | Result |
|---|---|
| REST read of `mi_settings`, `mi_snapshots`, `mi_actions`, `sg_results`, `sg_tasks`, `sg_competencies` in schema `app` with the **anon key** | HTTP 401, Postgres `42501` permission denied for all six |
| Same tables via the default `public` profile | HTTP 404 `PGRST205` (not exposed) |
| `pg_policies` for new tables / grants to `anon`,`authenticated` | 0 / 0 |
| Roles: users with explicit MI/Verification/Growth permission entries | 0 of 26 active — role defaults apply (Management: MI + Growth; Teacher: Weekly Verification + Growth). Server-side `requireAdmin` returns "Management only." |
| Service-role key in `Portal/*` | Not re-grepped this session; unchanged since last grep (only the anon JWT) |

### A-3 Independent expected values (from source tables, SELECT only)
| Domain | Value the dashboard must show | Source |
|---|---|---|
| Attendance 23–28 Nov 2026 | 1,612 P / 318 A of 1,930 marks = **83.5%**; 5 marked days (23,25,26,27,28 Nov; 24 Nov holiday has no marks and is excluded); previous week 16–21 Nov **84.1%** (1,957 P / 369 A) | `attendance_records`, `holidays` |
| Attendance by class (P/A/%) | Nursery 101/49/67.3 · LKG 98/42/70.0 · UKG 126/34/78.8 · 1: 136/24/85.0 · 2: 74/36/67.3 · 3: 140/10/93.3 · 4: 194/16/92.4 · 5: 108/12/90.0 · 6: 90/10/90.0 · 7: 119/21/85.0 · 8: 161/19/89.4 · 9: 121/29/80.7 · 10: 144/16/90.0 | same |
| Bands (critical <75, high <85, attention <90 — strict `<` in `attendanceBand`) | CRITICAL: 2, Nursery, LKG · HIGH: UKG, 9 · ATTENTION: 1, 7, 8 · OK: 3, 4, 5, 6, 10 | engine code + above |
| Fees 23–28 Nov | **₹1,22,300** (14 non-void receipts); year to date collected ₹36,99,818 vs charges ₹1,09,55,447 | `fee_payments`, `fee_charges` |
| Current week 30 Nov–4 Dec (partial) | attendance **87.3%** (1,685 P / 245 A, 5 days); fees ₹45,700 (7 receipts) | same |
| Marks data quality | **20** rows without score and not absent | `exam_marks` |
| Homework | 344 entries in 23–28 Nov; timetable source `hw_timetable` = 654 rows | `homework_entries` |
| Roster (open 2026-27 enrolments, active students, latest enrolment row per student) | Nursery 15, LKG 14, UKG 16, 1: 16, 2: 11, 3: 15, 4: 21, 5: 12, 6: 10, 7: 14, 8: 18, 9: 15, 10: 16 = **193**; 3 students lack an enrolment roll number (Nursery 2, class 7: 1) | `student_enrollments`, `students` |
These match the earlier figures in §7/§13; the roster query now uses the exact service rule (including enrollment-type exclusions) and still gives 193. They are database facts, **not** yet compared with API output.

### A-4 What is still untested and why
1. Every Management-only endpoint with real data (needs a Management session; owner declines to share one — use the checklist).
2. Teacher-denial and teacher-scope paths live (needs teacher sessions).
3. Anything that needs a write: SG library, tasks, assessments (history/baseline/missing handling), MI run/reports, action tracker, verification submissions.
4. Rendering of weekly PDF/PPTX in the Deno runtime and Storage upload.

---

> Sections 1–20 below are the pre-deployment record and are kept for history; where they say NOT DEPLOYED, section A applies.

## 1. Executive summary
- The "random student names" were **synthetic fixture students from the local in-memory dev API**. I had added a localhost override to `Portal/config.js` (in the previous task, to cure "Failed to fetch") that silently sent every MI/SG call on localhost to `scripts/dev-api.ts`. That was a design error: it should never have been the default. **Fixed**: the dev API is now opt-in (`?devapi=1`, localhost only), shows a permanent red "DEVELOPMENT DATA" banner, and is impossible on any non-localhost host.
- The real backends are **NOT DEPLOYED**: `mi-api` and `student-growth-api` are absent from the project's Edge Function list, and no `mi_*`/`sg_*` tables exist. Therefore **no MI or SG endpoint is VERIFIED LIVE**. With the dev API off, both pages now show *"Unable to load school data. Please check the connection or contact the administrator."* and no data.
- The live database was inspected read-only. The identity model my code assumes (students → student_enrollments by `student_uuid` + `academic_year`; in-charge via `class_incharge`) is **correct for the real schema**, and every column the services select exists with compatible types. The live roster yields **193 active 2026-27 students across all 13 classes**.

## 2. Root cause of the random student names
| Item | Finding |
|---|---|
| Origin | `scripts/dev-api.ts` → `tests/helpers/mi-fixtures.seed()` (synthetic students) via the localhost override block at the end of `Portal/config.js`. |
| Why it appeared | On `localhost`, `SUPABASE_MI_BASE`/`SUPABASE_SG_BASE` were rewritten unconditionally to `http://localhost:8787`. Also, the dev API treats any unknown session token as Management, so the real login token "worked". |
| Production exposure | None: the override only fires for hostname `localhost`/`127.0.0.1`. But the live site never had the functions either (see §4). |
| Other leakage routes checked | No fixtures/hardcoded student arrays in `management-intelligence.*`, `weekly-verification.*`, `student-growth.*`, `portal.js` (grep for fixture/seed/makeMemDb). No code path substitutes mock data on a failed request; errors propagate. |
| Fix | Opt-in flag, red banner, test `tests/dev-isolation.test.ts` (4 tests), and `portal.js` now maps network/404/non-JSON failures of the two new backends to the required "Unable to load school data…" message (other modules' behaviour is unchanged). |

## 3. Frontend-to-Supabase connection verification
| Check | Result |
|---|---|
| Default config (no flag) on localhost resolves MI/SG to `https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/{mi-api,student-growth-api}` | VERIFIED (browser, `PORTAL_CONFIG.DEV_API === false`) |
| `config.js` lists all MI (13) and SG (20) function names; `rpc()` routes them | VERIFIED LOCALLY ONLY (routing is code-level; remote end not deployed) |
| Request carries `x-session-token` from `sessionStorage.pv2_session` + anon `apikey` | VERIFIED by code read |
| Browser call to the live URL | Fails (CORS pre-flight is rejected because the function does not exist) → UI shows the clear error. |
| Anon key only in frontend; no `service_role` string anywhere in `Portal/*.js|html` | VERIFIED (grep; the embedded JWT decodes to role `anon`) |

## 4. Edge Function deployment status
`list_edge_functions` (17 functions): `mi-api` **NOT DEPLOYED**, `student-growth-api` **NOT DEPLOYED**. Existing functions (`followup-api`, `fees-api`, `exams-api`, …) are untouched. Migrations on the project: only `class_incharge_fee_followup`, `followup_sequence_grants`. The two 20261204 migrations are **NOT APPLIED**.

## 5. Actual database connectivity status
The Supabase management connector (read-only SQL) works. There is no service-role key in the dev environment, so the service code itself could not be run against the live DB; instead its queries were verified by schema/column comparison and by independent SQL (§6, §13). **Engine-vs-live comparison is BLOCKED until deployment.**

## 6. Real student identity verification (live, read-only)
| Fact | Value |
|---|---|
| `app.students` | 271 (201 `is_active`) |
| `app.student_enrollments` | 433 |
| Open 2026-27 enrollments (`leaving_date is null`) | **193**, all with an active student row |
| `app.fee_students` | 273 (a different table; its `student_id` matches `students.student_id` for 270 rows and never matches `student_uuid`) |
| Orphan enrollments / duplicate names | 0 / 0 |
| Students with >1 enrollment row in 2026-27 | **1** — the roster code takes the latest row by `id` per student, so they appear once |
| Current year | `2026-27` (`is_current`), `2025-26` closed |

Canonical identity for SG = `students.student_uuid` + the `student_enrollments` row for the academic year (the code never uses `fee_students`). Previous-year and left/inactive students are excluded by `academic_year`, `enrInactive()` and `students.is_active`.
Class labels in the DB are `Nursery, LKG, UKG, 1…10` (13 distinct); `normClass` maps them to the codes used by the services.

## 7. Class-wise verification (live counts vs the roster rule)
Open + active 2026-27 enrollments (excluded = left or inactive): Nursery 15 (0), LKG 14 (1), UKG 16 (1), 1: 16 (1), 2: 11 (0), 3: 15 (1), 4: 21 (1), 5: 12 (0), 6: 10 (0), 7: 14 (1), 8: 18 (0), 9: 15 (3), 10: 16 (0). **Total 193.** Each class has student IDs of the expected series (e.g. `P…` for pre-primary, `S…` for school). This is the count the SG roster must return; the API comparison itself is BLOCKED (not deployed). Task counts per class: none exist (no `sg_*` tables), and none were generated.
Name sample (masked): first/last letters only were inspected per class; full name comparison against the API is BLOCKED.

## 8. Teacher mapping verification (live)
- 13 active `class_incharge` rows, exactly one primary per class, all `user_id`s resolve to an existing `app.users` row (0 missing); 26 active users; no duplicate user names.
- `app.timetable` has **0 rows**; the portal's real timetable is `hw_timetable` (654 rows) — and that is the table MI reads. ✔
- Subject-teacher mapping in `hw_timetable` is by **teacher name text**, resolved through `teacher_aliases` (+ user name). Name matching is exact/alias-based; ambiguous matches are **not auto-assigned** (they show as unmapped) — design verified in tests, not run on live names.
- SG responsibilities live in `sg_assignments`, which does not exist yet; they are assigned by management in the UI, never inferred.

## 9. Management Intelligence API verification
| Function | Auth/Authz | DB query | Records | Status |
|---|---|---|---|---|
| all 13 `mi*` functions | `whoami`/role gates tested in unit tests | all source tables/columns exist live (see §13) | n/a | **NOT DEPLOYED** (VERIFIED LOCALLY ONLY for logic) |
Dashboard, Weekly Verification, Actions, Reports archive, Settings: VERIFIED LOCALLY ONLY.

## 10. Student Growth API verification
| Function group | Status |
|---|---|
| Student list/roster, class filter, competencies library, assignments, tasks, history, passport, annual report data | **NOT DEPLOYED**; roster rule verified against live data counts (§7); logic VERIFIED LOCALLY ONLY |
No real tasks or results were created.

## 11. Migration and RLS verification
Static review of `20261204_management_intelligence.sql` (158 lines, 8 tables) and `20261204_student_growth.sql` (163 lines, 10 tables): `create table if not exists`, `drop trigger if exists` → idempotent; FKs target `app.users(id)` (**bigint**, live-verified) and `app.students(student_uuid)` (**uuid**, live-verified); snapshot/result tables have mutation-blocking triggers (history is append-only); RLS is `enable` + `force` on all new tables with no policies (service-role-only access through the Edge Functions); no statement alters or deletes existing tables. Rollback is documented in `DATABASE_MIGRATIONS.md`. **Not executed anywhere against Postgres in this QA** — SQL syntax is therefore *statically reviewed only*; the first real execution should be on a Supabase branch/staging (see §20). pg_cron / pg_net / Vault / Storage (`mi-reports` bucket) in `supabase/ops/mi_sg_cron.sql`: NOT APPLIED. Note existing tables like `fee_payments` have RLS **off** (pre-existing; unchanged).

## 12. Security findings
| Boundary | Result |
|---|---|
| Management vs teacher on MI dashboard; teacher scope on verification; passport scope; cross-teacher result tampering | VERIFIED LOCALLY ONLY (server-side checks in `mi-service`/`sg-service`; unit tests + dev-API probes) |
| Private report files | Stored in private bucket; signed URLs only after authorisation — VERIFIED LOCALLY ONLY; bucket not created live |
| Service-role key exposure | None in frontend (grep). |
| Session expiry | Existing portal behaviour (`whoami`); new services return an error and the page shows it — not re-tested live. |
| **Finding (fixed)** | Dev API accepted any unknown token as Management and the UI used it by default → now opt-in + banner. The dev API must never be exposed beyond localhost. |
| **Finding (open)** | None of the live authentication paths for the new functions can be tested before deployment. |

## 13. Data calculation verification (independent SQL on live data, read-only)
| Domain | Independent live result | Engine comparison |
|---|---|---|
| Attendance, week 23–28 Nov 2026 | 1,930 marks (1,612 P / 318 A) → **83.5%**; 386 marks/day = 193 students × 2 sessions (matches the 193 roster); no marks on 24 Nov (Karthika Pournami holiday, correctly excluded from the denominator) | BLOCKED until deployed; logic tested locally |
| Fees, same week | non-void collected ₹1,22,300; void in week ₹0 (4 void receipts exist overall and are excluded by `not void`); year 2026-27 non-void collected ₹36,99,818 vs charges ₹1,09,55,447 | as above |
| Payment allocations | 0 non-void payments whose allocations differ from the amount | as above |
| Marks | 7,641 rows; **20 rows with no score and not absent** (reported as data-quality warnings, not zero) and 39 genuine zero scores | as above |
| Verification | 0 rows (table absent) → every item is UNVERIFIED by design | — |
Parent-communication data: `fu_contacts` exists (follow-up contacts), no WhatsApp delivery data is integrated; MI labels it "not available" rather than complete. IST window: week boundaries computed in IST in the engine (tested).

## 14. Browser testing results
- `?devapi` absent: MI and SG pages show only *"Unable to load school data…"*; no data, no names. **VERIFIED (browser).**
- Dev mode (`?devapi=1`): red banner visible; all 12 MI tabs, Weekly Verification, SG flows exercised in the earlier QA pass — **VERIFIED LOCALLY ONLY (synthetic data)**.
- Live data pages (real students, class filters, history): **BLOCKED** (not deployed).

## 15. PDF/PPTX validation
Structural tests (text extracted from PDF content streams, page counts, ZIP/PPTX validity, no `[object Object]`, overflow notices, class summary) pass on synthetic fixtures — VERIFIED LOCALLY ONLY. Not verified: visual rendering (no rasteriser), Deno `npm:` library loading, non-Latin-1 text (Telugu/Hindi names will not render with standard PDF fonts — **open risk for real parent reports**), school logo placement visually.

## 16. Test suite results
`cd Portal && npx vitest run`: **408 tests — 406 passed, 2 failed, 0 skipped**, 25 files. New in this task: `dev-isolation.test.ts` (4, all pass). Newly introduced failures: **0**.
The 2 failures are in `tests/followup-checkbox-ui.test.ts`. I could not run them at the git baseline: that file is **untracked** (never committed), and it asserts against the user's own uncommitted edits to `user-management.js` (`"Fee Follow-up"` appears 0 times in both HEAD and the working copy of that file). Neither of my commits touches `user-management.*`, `dashboard.js` or any follow-up file (checked with `git show --stat`). They are therefore not caused by this work, but "pre-existing at baseline" is inferred, not executed. Spoken-English, fee-follow-up service/engine/UI and all other existing tests pass.

## 17–19. Issues
**Discovered:** (1) dev API default on localhost (root cause of fake names); (2) backends/migrations not deployed; (3) unknown tokens treated as Management in dev API; (4) failure messages for the new backends were generic; (5) Latin-1-only PDF fonts; (6) one student with two 2026-27 enrollment rows (handled); (7) 20 unscored non-absent mark rows (live data-quality, not altered).
**Fixed:** 1, 3 (isolated behind the flag and banner), 4, plus added regression tests.
**Outstanding:** 2 (needs your deployment), 5, engine-vs-live comparison, live RLS/Storage/cron verification, first execution of migration SQL, Deno render check.

## 20. Exact deployment instructions (do not run until you approve)
1. Create a Supabase **branch** (or staging project) and apply `20261204_management_intelligence.sql`, then `20261204_student_growth.sql`; confirm both succeed and the 18 tables exist. Then apply to production.
2. Create the private Storage bucket `mi-reports`; set function secrets `MI_CRON_SECRET` (and use the same value in Vault secret `mi_cron_secret`).
3. `supabase functions deploy mi-api` and `supabase functions deploy student-growth-api` (same `verify_jwt` setting as `followup-api`).
4. Open Student Growth as Management → Setup → seed library, set rollout start; **then** generate tasks (this is the first write of real data — do it deliberately).
5. Optionally apply `supabase/ops/mi_sg_cron.sql` (or enable the GitHub Action fallback `mi-weekly-render.yml`).
6. Re-run this QA's §7/§13 comparisons against the live API: expected roster 193 (per class above), week 23–28 Nov attendance 83.5%, collected ₹1,22,300.

## Feature status table
| Feature | Status |
|---|---|
| Frontend routes to live Supabase by default | VERIFIED LIVE (config) / endpoint FAILED-by-absence |
| MI dashboard, Weekly Verification, Actions, Reports | NOT DEPLOYED (logic VERIFIED LOCALLY ONLY) |
| SG roster/tasks/passport/reports | NOT DEPLOYED (roster rule checked against live counts) |
| Migrations / RLS / cron / Storage | NOT DEPLOYED (static review only) |
| Real names/classes/teachers shown in UI | BLOCKED until deployment |
| Dev data isolation + error message | VERIFIED (browser + tests) |
