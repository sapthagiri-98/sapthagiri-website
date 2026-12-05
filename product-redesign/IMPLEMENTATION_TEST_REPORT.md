# Implementation test report (synthetic data only; nothing run against production)

| Suite | Command | Result |
|---|---|---|
| Unit + service + regression (vitest) | `cd Portal && npx vitest run` | **396 passed, 1 failed** (397 tests, 29 files). The 1 failure is `tests/progress-report-marks.test.ts` ("Live API Payload Integration"): it `require`s a file under `C:/Users/.../.gemini/...` that exists only on a developer's Windows machine. It failed identically before any redesign change (documented earlier) and is unrelated. |
| Browser E2E (Chromium, Playwright) | `node qa/redesign-e2e.mjs` | **85 / 85 passed** — desktop 1366 px and mobile 390 px, all Management views, exam-scope and FLN-ladder configuration, FLN baseline → monthly, Spoken English, PET whole-class + exceptions + duplicates, student search (Telugu/Hindi), report in Telugu/Hindi/English incl. A4 print to PDF (1 page, names extracted as text), remark, deliberate release, anonymous / invalid session, API down, slow API, malformed requests, concurrent saves. |
| Migration assertions (disposable Postgres 16) | `./qa/run_reconcile.sh` | **all passed** — legacy rows not back-filled, first-entry trigger, writer-declared source, invalid source rejected, RLS forced on 6 tables, no anon/authenticated grants, sequence grants, FLN ladder (5 domains × 5 classes × 5 steps + expected step), L5 result accepted, `se_checks` append-only, rollback leaves legacy rows and is itself reversible. |
| Independent SQL reconciliation | `./qa/run_reconcile.sh` | **449 / 449 comparisons agree** (attendance 68, marks 291, syllabus 82, fees 8). Cases: Sundays, full-day and half-day closures, class-listed holidays, a class with all pupils inactive, late teacher entry, bulk/correction entry, untagged legacy entry, missing slots, marks never entered / partly entered / entered late / subject not tracked / future exam, combined planned months ("July/August") and a class with no planned months, fees with dues, no-answer ×3, refused, referred, promised and overdue. |
| Deno type-check | `./scripts/deno-check.sh` | **passed** for `mi-api`, `student-growth-api`, `staff-attendance-api` (Deno 2.9.6). |

## Defects found by this testing and fixed
1. SQL reconciliation: inactive students (`students.is_active = false`) were counted in class rosters (attendance expectation, completeness, FLN/Spoken English counts) but excluded from fee follow-up. Now excluded everywhere (regression test added).
2. Deno type-check: two possibly-undefined accesses in `redesign-service.ts` (fixed); one pre-existing type error in the deployed `staff-attendance-api` (type-only fix).
3. Regression review: FLN cycles/results could have appeared in the legacy Student Growth windows, overview and support list; isolated and covered by a mutation-checked test.
4. Staff API: a missing secret would have been swallowed by the existing `catch` and shown as "no punches" (everyone absent); the secret read now fails visibly.
5. Mobile: step descriptions were hover-only; the expected step is now written out under each skill.

## Not run (and why)
- The older `qa/*.test.mjs` suites (mi / sg / security / resilience) need the local Supabase Docker stack, which is not available in this environment. The redesign's own suites above replace them for the new code; the old code paths are covered by the 28 passing vitest files.
- No production system was contacted by any test.
