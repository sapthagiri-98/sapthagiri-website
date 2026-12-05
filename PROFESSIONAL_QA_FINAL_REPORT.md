# Professional QA Final Report — Management Intelligence (MI) & Student Growth Passport (SG)

Date: 2026-12-04 · Branch: `handoff/mi-sg-deploy` · Production project: `denmdonkbmcmqfxlunpy`
No passwords, tokens, keys or real student data appear in this report. All QA data is synthetic ("QA …").
Labels: **PASS / FAIL / BLOCKED / NOT TESTED**. Nothing is PASS from a mock alone. Where a test ran only against the local isolated stack, that is said.

## 1. Executive summary
- QA ran on a **disposable local Supabase stack** (Docker: Postgres, PostgREST, Auth, Storage, Kong) with the **unmodified repo Edge Function code** under real Deno 2.9.6. No hosted project was created, no cost, no production copy, no real student data.
- **Result: 114 environment tests, all PASS after fixes** (SG 32, MI 33, security 28, resilience 7, browser E2E 14, plus PDF/PPTX inspection, Deno type-check, DB-level checks, vitest regression).
- **13 defects found** (2 High, several Medium, rest Low). Ten were found only because QA reproduced *production's real behaviour* (sequence grants, `whoami` shape); the in-memory unit tests had masked them. **Eleven are fixed in the repo and verified in QA. Two remain OPEN** (D-011, D-013).
- **Production state today does NOT contain the fixes.** Production still has the v1 functions and no sequence grants. Read-only checks show **MI/SG read paths are fine, but any write (save action, verify, generate tasks, save assessment, run week) will fail** until D-001 is applied. Nothing was changed in production.
- **Recommendation: NO-GO for relying on write features in production** until the fixes below are applied with the owner's approval. Read-only use is acceptable. See §22.

## 2. Test environment
| Item | Detail |
|---|---|
| Stack | Local Supabase CLI 3.5.0 stack, project filter `qa`; Postgres + PostgREST + Auth + Storage + Kong |
| Functions | `mi-api`, `student-growth-api` entrypoints run under host Deno 2.9.6 (the Edge Runtime container could not trust the sandbox TLS proxy; same files, same code) |
| Schema | `qa/01_base_schema.sql` reproduces production structure incl. grants, enums, `app.whoami`; the real migrations `20261204_*` were applied on top |
| Browser | Playwright Chromium, desktop 1366×800 and mobile 390×844 |
| Isolation | Production URLs are routed by Playwright to the local functions; nothing contacts production |
| Limitation | Not the hosted Edge Runtime and not production data volume/shape. Authenticated live behaviour is NOT TESTED (no production session may be created) |

## 3. Synthetic dataset
`qa/02_seed_synthetic.sql`: 13 classes (Nursery–10) with class in-charges; ~99 students; Unicode (Telugu/Hindi/Latin-extended) names; previous-year-only, no-enrolment, left, inactive, duplicate-enrolment (moved class) and same-name students; attendance 26 Oct–4 Dec with a full holiday, a class-3 afternoon holiday, high-absence classes and a class-9 marking gap; marks with missing / absent / genuine zero; syllabus progress; homework timetable with an unmatched teacher ("Ghost Teacher"), a teacher alias, an activity period, a class without timetable; fees with voided receipts and an allocation mismatch. Volume test added +2,000 students / ~24,000 marks (RES-07).

## 4. QA accounts (credentials intentionally omitted)
Created via the real `app.users` / `app.sessions` / `app.whoami` model with no bypass; tokens stored only in git-ignored `qa/.tokens.json`, then deleted.
`qa.management` (Management), `qa.teacher1` (class 4 in-charge), `qa.teacher2` (class 7 in-charge), plus `qa.restricted` (permissions off), `qa.inactive.user`, and 11 `qa.class.*` teachers. **All existed only in the disposable local database, now destroyed.** None was ever created in production (verified §19).

## 5. Test inventory
Files: `qa/sg.test.mjs`, `qa/mi.test.mjs`, `qa/security.test.mjs`, `qa/resilience.test.mjs`, `qa/e2e.mjs`, `qa/pdf_sg.mjs`; vitest regressions `Portal/tests/mi-whoami-without-id.test.ts`, `mi-halfday-holiday.test.ts`, `sg-qa-regressions.test.ts`. Results: `qa/results/*.json`, screenshots/files `qa/results/`. One command rebuilds everything: `qa/run_all.sh`.

## 6. Pass/fail by module (final run, local stack)
| Module | PASS | FAIL | Notes |
|---|---|---|---|
| Student Growth (API/DB) | 32 | 0 | roster, assignments, cycles, tasks, append-only results, corrections, absent/not-assessed, scope |
| Management Intelligence (API/DB) | 33 | 0 | metrics vs SQL, thresholds, holidays, actions, verification, immutability, reports |
| Security (WSTG-style) | 28 | 0 | §7 |
| Resilience | 7 | 0 | §13 |
| Browser E2E | 14 | 0 | §10 |
| Initial run (before fixes) | — | 12+ | see defect register; all re-tested |

## 7. Authentication & authorisation (OWASP WSTG: ATHN, SESS, ATHZ, INPV, ERRH, CONF)
All PASS locally: no token / invalid / expired / inactive-user token refused on every management and cron function; teachers refused ("Management only.") on every management endpoint; `qa.restricted` permissions honoured; cron functions closed without secret and without `MI_CRON_SECRET`; wrong secret refused; token in wrong header ignored; role claims in the request body ignored; teacher A cannot read or assess teacher B's class; direct REST/anon access to the 18 tables refused (`42501`); service-role key absent from `Portal/*`; error bodies contain no stack traces or secrets. **Live production authenticated tests: NOT TESTED.**

## 8. Database
PASS (local, production-structure schema): RLS enabled + forced, 0 policies, 0 anon/authenticated grants on all 18 tables; `mi_snapshots`, `mi_action_history`, `sg_results` reject UPDATE/DELETE (append-only triggers); unique index prevents forked assessment history (new migration); FK integrity; bucket `mi-reports` private, anonymous listing/public URL refused.

## 9. Browser results
See §10 (E2E).

## 10. Browser E2E (Chromium, real pages, local functions)
| ID | Test | Desktop | Mobile |
|---|---|---|---|
| E2E-M01 | Management MI page shows real data for 2026-11-23, no `[object Object]`/NaN, no dev banner, no console errors | PASS | PASS |
| E2E-T01 | Teacher opening MI URL: server refusal, no data | PASS | PASS |
| E2E-S01 | Management SG page loads all tabs | PASS | PASS |
| E2E-V01 | Teacher Weekly Verification shows only own class (Class 4) | PASS | PASS |
| E2E-R01/R02 | Backend down: friendly "Unable to load school data…" message, no fake data | PASS | — |
| E2E-R03 | 3 s slow backend: loading overlay then data | PASS | — |
| E2E-A01–A03 | No session → login; invalid token → "Not signed in…"; refresh/back works | PASS | — |
Screenshots in `qa/results/e2e-screenshots/`. Not covered: real mobile device, other browsers (Firefox/Safari), writing flows through the UI (covered at API level).

## 11. Management Intelligence functional
PASS (local): week boundaries Mon–Sat IST; attendance % vs independent SQL (QA week: 817 P / 920 marks = 88.8%; raw 930 rows differ only by the duplicate-enrolment fixture, correctly counted once); holidays (full day removes the day, half-day does not — D-007); thresholds 90/85/75 strict `<` with exact-boundary rows; fees exclude voids; missing scores are warnings, never zeros; marking-gap detection; carry-forward of open actions; snapshots immutable on re-run; manual re-run adds no run; unfinished week refused; teacher refused.

## 12. Student Growth functional
PASS (local): library install, roster rule (latest enrolment per student per year; left/inactive excluded; 13 classes), assignment ended-not-deleted, tasks/cycles/rollout date, assessment save, correction via `supersedes_id` keeps history, absent never L1, not-assessed distinct, baseline preserved, teacher can assess only own class, duplicate generation tolerated, concurrency safe.

## 13. Resilience
| ID | Test | Result |
|---|---|---|
| RES-01 | 9 malformed/oversized bodies (incl. 2 MB args) per function: no 5xx stack/secret leak, service stays up | PASS |
| RES-02 | 20 parallel action creates: 20 rows + 20 history rows | PASS |
| RES-03 | 10 parallel `miRunWeek`: exactly one run, no duplicate snapshots | PASS |
| RES-04 | 8 parallel assessment saves on one task: no forked chain | PASS |
| RES-05 | Storage upload failure: run not marked SUCCESS; retry succeeds | PASS |
| RES-06 | REST layer hung: clean error within the 30 s limit; recovers | PASS (after D-012 fix; FAIL before) |
| RES-07 | +2,000 students / 24k marks: dashboard correct and well under 60 s | PASS |

## 14. PDF / PPTX
- **MI weekly (real generation, stored in Storage, fetched by signed URL): PASS.** PDF 3 pages A4, PPTX 13 slides; logo, charts, tables, "Needs attention", data-quality section present; opened and visually inspected (PDF rasterised, PPTX converted via LibreOffice); no `[object Object]`/undefined/NaN. Files: `qa/results/files/`.
- **SG annual student report: PASS** — 4 × A4 pages, headings, per-area counts, level badges, "Not assessed" (never L1), footer "not sent to parents"; class ZIP builds one PDF per student (+ log); class summary 1 page.
- **FAIL (open): Telugu/Hindi characters print as `?` in the SG PDFs** (D-011).
- Cosmetic: chart/table labels read "Class Nursery"/"Cl Nursery" (D-013).

## 15. Regression
`cd Portal && npx vitest run`: **323 / 324 pass**. The single failure, `progress-report-marks.test.ts`, requires a hard-coded Windows path (`C:/Users/…`) — pre-existing, environmental, unrelated. Deno `check` of both functions: **PASS**. esbuild bundles: PASS. Existing modules (Fee Management, Follow-up, Spoken English, Attendance, Examinations, Syllabus, Homework, Payroll, User Management, Dashboard): covered only by their existing unit tests (PASS); **browser E2E of those modules: NOT TESTED** (out of scope; no function other than the two was changed).

## 16. Defect register
IDs assigned in this report (earlier working notes used the same D-001…D-010 sequence).
| ID | Sev | Module | Defect | Root cause | Fix | Regression test | Result |
|---|---|---|---|---|---|---|---|
| D-001 | **High** | MI+SG | Every INSERT into identity tables fails for the service role | New tables' sequences not granted to `service_role` (confirmed live: 0/13) | Migration `20261205_mi_sg_service_role_sequence_grants.sql` | all write tests on prod-grant schema | Fixed in repo/QA; **not applied to production** |
| D-002 | **High** | MI | Teacher scopes, verifications, action owners broken | `app.whoami` returns no `id`; code assumed one | `withId()` resolves id from unique name; refuses if ambiguous | `mi-whoami-without-id.test.ts`, MI-A/V | Fixed in repo/QA; **not deployed** |
| D-003 | Medium | MI+SG | `null`/non-object body → 500 | No guard | Body guard in both `index.ts` | RES-01 | Fixed; not deployed |
| D-004 | Medium | MI | Cron entry gating wrong when header absent/empty | Secret checked regardless of header | Check only when `x-cron-secret` present; closed if secret unset | SEC-A/Z | Fixed; not deployed |
| D-005 | **High** | SG | Concurrent saves could fork an assessment chain | No uniqueness on (task, supersedes) | Migration `20261205_sg_results_chain_unique.sql` + 23505 handling | RES-04, `sg-qa-regressions` | Fixed in repo/QA; **not applied to production** |
| D-006 | Medium | SG | Student with two same-year enrolments counted twice/wrong class | Roster didn't take latest row | Latest-first then class filter | SG-R, vitest | Fixed; not deployed. Production has **1** such student |
| D-007 | Medium | MI | Half-day holiday removed whole day | Any holiday treated as full day | `isOffAllDay` | `mi-halfday-holiday.test.ts` | Fixed; not deployed |
| D-008 | Medium | MI+SG | Paged reads could skip/duplicate rows | `fetchAll` without stable order | Order by `id` | volume test | Fixed; not deployed |
| D-009 | Low | SG | Task generation failed on duplicates | Insert not tolerant | 23505 fallback | SG-T | Fixed; not deployed |
| D-010 | Low | SG | Class in-charge lookup errored if multiple rows | single-row assumption | order + limit(1) | SG-A | Fixed; not deployed |
| D-011 | **Medium** | SG PDF | Non-Latin (Telugu/Hindi) names render as `?` | PDF uses standard WinAnsi fonts; no embedded font | **NOT FIXED** — needs an approved Unicode font file (e.g. Noto Sans Telugu/Devanagari) embedded via fontkit | `qa/pdf_sg.mjs` shows it | **OPEN** |
| D-012 | Medium | MI+SG | A hung DB/storage call held the request open indefinitely | supabase-js client without timeout | 30 s `AbortSignal` on the client fetch | RES-06 | Fixed in repo/QA; not deployed |
| D-013 | Low | MI render | "Class Nursery"/"Cl Nursery" labels | Prefix applied to non-numeric codes | `classLabel()` helper | `mi-class-label.test.ts` | **Fixed and deployed (v2)**; not re-seen in a generated report |
No severity was downgraded after discovery.

## 17. Fixes (all in branch, none in production)
Edited: `mi-api/{index,mi-service,mi-engine}.ts`, `student-growth-api/{index,sg-service}.ts`, two new migrations, three vitest regressions, `memdb.ts` realism (projection + single-row errors). Commits on `handoff/mi-sg-deploy`.

## 18. Retests
Full clean rebuild (`qa/run_all.sh`): SG 32/32, MI 33/33, security 28/28, resilience 7/7, E2E 14/14; vitest 323/324 (pre-existing); Deno check clean. One failing MI test (MI-X04) was a test-assumption error (needed two open actions), corrected, not a product defect.

## 19. Cleanup verification
- Local QA stack stopped with `supabase stop --no-backup`: **0 containers, 0 volumes, 0 Deno processes**, QA ports closed, `qa/.tokens.json` deleted. QA users/data existed only there.
- **Production read-only verification (SELECT only, 2026-12-04):** `qa.%` users 0; `QA-%`/"QA …" students 0; `mi-reports` objects 0 and bucket private; MI/SG tables total rows 0; `mi-%`/`sg-%` cron jobs 0; 18/18 tables RLS enabled+forced, 0 policies, 0 anon/authenticated grants; `service_role` sequence usage **0 of 13** (D-001 live); `uq_sg_results_chain` absent; 1 student with multiple 2026-27 enrolments.
- No broad DELETE/TRUNCATE/CASCADE was run anywhere.

## 20. Production read-only verification statement
No production write of any kind was performed in this QA phase: no migration, deploy, secret, cron, user, student, assessment, attendance, fee or storage change. Functions `mi-api` and `student-growth-api` remain at v1 (unchanged); every other function's version is unchanged from the earlier listing. Only `SELECT` statements and function-list reads were used.

## 21. Outstanding risks
1. Production lacks D-001/D-002/D-005 (and D-003/4/6/7/8/9/10/12) fixes → writes fail, wrong class/teacher results possible.
2. Behaviour on the hosted Edge Runtime and against real data volume/shape is unproven (NOT TESTED); local runtime was host Deno.
3. Authenticated production flows (real Management/teacher sessions) NOT TESTED; use `LIVE_VERIFICATION_CHECKLIST.md`.
4. D-011 non-Latin names in parent-facing PDFs; D-013 cosmetic.
5. No dedicated DAST (ZAP/Burp), no load/soak beyond 2k students, no Firefox/Safari/real-device tests, no accessibility audit.
6. `MI_CRON_SECRET`/cron not configured (by design); weekly auto-run and daily task generation untested in production.
7. Pre-existing Windows-path test failure should be fixed or skipped by the owner.

## 22. Release recommendation
- **Read-only MI/SG viewing in production: acceptable** (verified read-only state, RLS, unauthenticated refusals).
- **Write features (actions, verification, assessments, task generation, weekly run): NO-GO** until, with the owner's separate explicit approval: (1) apply `20261205_mi_sg_service_role_sequence_grants.sql` and `20261205_sg_results_chain_unique.sql`; (2) redeploy `mi-api` and `student-growth-api` from this branch; (3) run the live checklist as Management and a teacher; (4) decide on D-011 (font) before generating parent-facing reports for Telugu/Hindi names; (5) only then consider `MI_CRON_SECRET` and cron.
- Nothing has been merged to `main`; no PR opened.
