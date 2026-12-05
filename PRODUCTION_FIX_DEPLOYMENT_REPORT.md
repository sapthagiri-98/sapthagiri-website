# Production Fix Deployment Report — MI + Student Growth Passport

Date: 2026-12-04 · Project `denmdonkbmcmqfxlunpy` · Branch `handoff/mi-sg-deploy` · Deployed commit `923e1c4`
Approved by the owner in chat: two corrective migrations + redeploy of `mi-api` and `student-growth-api` only.
No secrets, tokens or student data appear here.

## Verdict
Migrations applied and verified. Both functions redeployed (v1 → v2). Authentication refusals and database permissions verified live; one service-role write path proven live (then rolled back).
**This does NOT mean the application is production-ready.** Authenticated Management/teacher flows, real-data writes, the unique-chain behaviour, report generation, Unicode PDFs and cron remain unverified in production (see Outstanding risks).

## 1. Pre-deployment verification (all passed)
| Check | Result |
|---|---|
| Branch / tree | `handoff/mi-sg-deploy`, clean, `HEAD == origin` (`923e1c4` pushed) |
| QA fixes + regression tests committed and pushed | Yes |
| Migration contents inspected | Yes — sequence grants only (service_role, `app.mi_*`/`app.sg_*` sequences) and one unique index; additive, idempotent. (Comment ID corrected D-007→D-005 before applying; no SQL change) |
| Not already applied | `20261205%` versions: 0; index absent |
| Duplicate chains blocking the index | 0 (`sg_results` has 0 rows) |
| Sequence permissions before | 13 sequences, service_role USAGE on **0** |
| MI/SG data | 18 tables, **0 rows**; 0 `mi-%`/`sg-%` cron jobs; 0 QA users/objects |
| Unrelated functions | 16 other functions unchanged |

## 2. Migrations applied (in the approved order)
| # | Migration (production version) | Result |
|---|---|---|
| 1 | `20261205_mi_sg_service_role_sequence_grants.sql` → `20261204111745 mi_sg_service_role_sequence_grants` | success. Verified: 13/13 sequences have service_role USAGE+SELECT; anon/authenticated access **0** |
| 2 | `20261205_sg_results_chain_unique.sql` → `20261204111756 sg_results_chain_unique` | success. Verified: `uq_sg_results_chain` = UNIQUE btree (`task_id`, `COALESCE(supersedes_id,0)`) on `app.sg_results` |
(Production assigns its own timestamp versions; file names in the repo differ only in prefix.) No other table, policy, grant, row or sequence was touched.

## 3. Deployments
`npx supabase functions deploy <fn> --remote=denmdonkbmcmqfxlunpy --use-api --yes` from `923e1c4`, one function at a time.
| Function | Before | After | Status |
|---|---|---|---|
| `mi-api` | v1 | **v2** | ACTIVE, `verify_jwt: true` |
| `student-growth-api` | v1 | **v2** | ACTIVE, `verify_jwt: true` |
The other 16 functions show identical versions and hashes to the pre-deployment listing (e.g. fees-api 78, exams-api 54, student-api 36, whatsapp-api 19 with verify_jwt false as before). `MI_CRON_SECRET` was not set.

## 4. Live production verification
| Check | Result |
|---|---|
| Both functions boot and answer | **PASS** |
| No JWT | **PASS** — HTTP 401 `Missing authorization header` (both) |
| Anon key, no session / invalid session | **PASS** — "Not signed in or session expired." (both) |
| Cron entry points | **PASS** — no secret → refused; wrong secret → "Not allowed." (both) |
| `null` body (D-003 fix live) | **PASS** — "Invalid request body" instead of an error |
| Unknown function name | **PASS** — "Unknown function: nope" |
| Sequence permissions | **PASS** — 13/13 service_role, 0 client |
| Unique assessment-chain index exists | **PASS** |
| Actual service-role write | **PASS (limited)** — see below |
| Authenticated Management / teacher behaviour | **NOT TESTED** (no production session token may be created/used) |
| Unique-index conflict handling on real rows | **NOT TESTED** live (needs task + student rows) — verified in QA only |
| Fix retests for D-002, D-004, D-006–D-010, D-012 in production | **NOT TESTED** live — verified in QA only |

**Write test.** The only disposable, non-school target was one row in `app.mi_actions` (empty; not a school record). In a single transaction as role `service_role`, I inserted one row with description `QA-ZZ-WRITETEST-20261204 (rolled back)` and `created_by = 'qa-write-test'`; it returned id 1 (previously impossible: permission denied for sequence), then the transaction was **deliberately rolled back**. Verified afterwards: `mi_actions` 0 rows, 0 `QA-ZZ%` rows. `service_role` has no DELETE on that table, so nothing could or needed to be deleted. Side effect: the sequence is consumed once (`last_value` = 1), so the first real action will have id 2. No history row, no other table, no existing record was touched.

## 5. Post-deployment production state (read-only)
MI/SG data rows 0 · QA users 0 · storage objects 0 · cron jobs 0 · RLS enabled+forced on 18/18, policies 0, anon/authenticated grants 0 · migration history now ends with the two new versions.

## 6. Outstanding defects
- **D-013 (fixed, deployed):** named classes now read `Nursery`/`LKG`/`UKG`; numeric classes `Class 4` (`Cl 4` on charts). Unit test `Portal/tests/mi-class-label.test.ts` (PASS) and Deno type-check (PASS). **Not re-verified in a generated report** (no report may be generated in production; the QA stack is destroyed).
- **D-011 (OPEN — investigated, not integrated):** the SG PDFs use standard Latin fonts, so Telugu/Hindi print `?`. Candidates: Noto Sans Devanagari and Noto Sans Telugu (SIL OFL 1.1; npm `@fontsource/*` 5.3.0). Tested with pdf-lib + `@pdf-lib/fontkit` (no font invented; real files):
  - **Devanagari: renders correctly** (conjuncts and matras correct on visual inspection).
  - **Telugu: renders garbled** (wrong glyph shaping through fontkit) — **not acceptable**.
  - Latin text must be drawn with a Latin font (the Indic subsets lack Latin).
  - Conclusion: Telugu needs a different shaping route (e.g. HarfBuzz-based or browser-print rendering). No font was added to the repo; **no parent-facing report may be generated** until Unicode output for both scripts is verified. Needs your decision on approach.

## 7. Tests run in this phase
Deno type-check `mi-api` (PASS) and `student-growth-api` (PASS, unchanged since QA); vitest 324 tests: 323 pass, 1 fail (pre-existing Windows-path test), plus the new class-label test (PASS). The full QA environment suites (114 tests) were last run before D-013; they were not re-run (stack destroyed); D-013 changes only label text.

## 8. Not done, by instruction
No cron, no `MI_CRON_SECRET`, no Vault secret, no student/permission changes, no task generation, no parent communication, no other function touched, no merge to `main`, no PR.

## 9. Outstanding risks
1. Authenticated production behaviour unverified (needs the owner to run `LIVE_VERIFICATION_CHECKLIST.md` with real logins).
2. Hosted Edge Runtime behaviour for report generation (PDF/PPTX libraries via `npm:`) unverified; it degrades to ANALYSED if loading fails.
3. D-011 open (Telugu especially) and blocks parent-facing reports.
4. Live proof of the unique-chain index handling and first real writes will only occur on the first genuine action/assessment — monitor the function logs after the first use.
5. One student has two 2026-27 enrolments (handled by the D-006 rule; confirm their class in the portal).
6. The weekly auto-run/daily generation (cron) is untested in production by design.
7. Pre-existing failing Windows-path test.
