# Management Intelligence (MI)

Weekly, evidence-based management reporting for the Sapthagiri portal. Plain HTML/JS front end, one Supabase Edge Function (`mi-api`), `app.mi_*` tables. No second auth system; no paid service; the deployed system does not depend on Claude.

## What it does
- **Weekly cycle (IST, Mon-Sat).** Teachers confirm/dispute the week's attendance, marks, syllabus and homework status for their own scope on **Weekly Verification**. Verification closes **Sat 21:30 IST**; the report job runs **Sat 22:00 IST** with a **Sunday catch-up**. A week that already succeeded is never regenerated (unique `(week_start, run_type)`).
- **Immutable snapshots.** Every metric is stored with key, formula, source table, period, scope, numerator, denominator and verification status. `mi_snapshots`, `mi_findings` and `mi_action_history` are append-only (DB trigger).
- **Weekly PDF** (12 sections: executive summary, academic, attendance, teacher responsibilities, fees, teaching & learning, student growth (aggregate), administrative operations, parent communication, data quality, Monday decisions review, suggested focus) and **PPTX** (12-15 slides, editable native charts, maroon master with logo; sections without data are skipped, no empty charts).
- **Action tracker** with status history, carry-over, and a derived OVERDUE state. Monday decisions are reviewed the following Saturday.

## Rules applied
- Attendance bands default <90 Attention, <85 High, <75 Critical (editable in settings). Marks are never called "overdue". Fees show voided receipts separately and **no individual student financial detail**. No unmatched-UPI metric (no verified table). Parent communication = fee follow-up only. Data-quality warnings are kept apart from operational failures. A teacher who has not verified shows **UNVERIFIED**, not "incomplete".
- Teacher scope comes from `class_incharge` (all four areas) plus `hw_timetable` name / `teacher_aliases` matches (HOMEWORK and SYLLABUS only). Unmatched names become data-quality findings and are never guessed.
- Verification is validated server-side against the caller's own scope and the closing window; a note is required unless CONFIRMED; a remark is required to COMPLETE/DEFER an action.

## Files
| File | Role |
|---|---|
| `Portal/management-intelligence.html/.js` | Management dashboard, actions, reports, settings |
| `Portal/weekly-verification.html/.js` | Teacher verification |
| `Portal/mi-ui.css` | Shared styles |
| `supabase/functions/mi-api/mi-engine.ts` | Pure logic (weeks, thresholds, analyses) |
| `supabase/functions/mi-api/mi-service.ts` | Handlers + staged, resumable `runWeek` |
| `supabase/functions/mi-api/render.ts`, `logo.ts` | PDF (pdf-lib) + PPTX (pptxgenjs) |
| `supabase/functions/mi-api/index.ts` | HTTP entry; cron-secret path |
| `supabase/migrations/20261204_management_intelligence.sql` | Schema, RLS, triggers, private bucket `mi-reports` |
| `supabase/ops/mi_sg_cron.sql` | pg_cron jobs (manual, not a migration) |
| `scripts/mi-render.mjs`, `.github/workflows/mi-weekly-render.yml` | Node fallback renderer |

## Tables (schema `app`)
`mi_settings`, `mi_runs`, `mi_snapshots`, `mi_findings`, `mi_verifications`, `mi_actions`, `mi_action_history`, `mi_reports`; storage bucket `mi-reports` (private, signed URLs, 10 min).

## Endpoints (`POST {fn,args}` with `x-session-token`)
Browser: `miWhoAmI`, `miGetSettings`, `miSaveSettings`, `miDashboard`, `miMyVerifications`, `miSubmitVerification`, `miActions`, `miActionHistory`, `miSaveAction`, `miSetActionStatus`, `miListReports`, `miSnapshots`, `miRunWeek` (management, manual).
Cron-secret only (`x-cron-secret` = `MI_CRON_SECRET`, constant-time compare): `miRunWeek` (schedule), `miRenderModel`, `miStoreReports`.

## Permissions
New module permissions: **Management Intelligence** (management only) and **Weekly Verification** (teachers). `permissions[module] === false` switches a module off, like existing modules. Both are additive menu entries in `portal.js`.

## Libraries
pdf-lib 1.17.1, pptxgenjs 4.0.1 (dev/test + `npm:` in Deno), jszip 3.10.1. All MIT, free.

## Configuration
Edge secret `MI_CRON_SECRET`; Vault secret `mi_cron_secret` (same value) for pg_cron. `SUPABASE_MI_BASE/FNS` in `Portal/config.js`. GitHub secrets for the fallback: `MI_BASE`, `MI_CRON_SECRET`, `SUPABASE_ANON_KEY`.

## Limitations (honest)
- **Deno rendering is unverified**: Deno was not available here, so `npm:` loading of pdf-lib/pptxgenjs inside the Edge Function has not been exercised. If it fails, the run stays `ANALYSED` and the **GitHub Actions fallback** completes it (tested in Node through the same handlers).
- Tested only against an in-memory database double, never a real Supabase project.
- PDF uses standard fonts: Latin-1 only (`₹` is printed "Rs"; Telugu/Hindi glyphs become `?`).
- Fee outstanding **by class** is omitted (fee tables are not keyed to `students`). School totals only.
- Student-growth content in the MI report is aggregate-only from `sg_tasks`.
- No unmatched-UPI metric.
