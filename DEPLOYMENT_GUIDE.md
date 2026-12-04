# Deployment guide - Management Intelligence + Student Growth Passport

**Production is untouched.** Everything below is a manual runbook for you. Do it on staging / a Supabase branch first.

## Order
1. **Migrations** (see `DATABASE_MIGRATIONS.md`): management_intelligence, then student_growth. Verify.
2. **Secrets**
   - Edge Function secret `MI_CRON_SECRET` = a long random string (used by both functions).
   - `select vault.create_secret('<same value>', 'mi_cron_secret');` (once, SQL editor).
3. **Deploy functions** (`supabase functions deploy mi-api` and `student-growth-api`). Check the mi-api logs for `renderer unavailable` - if present, Deno could not load the PDF/PPTX libraries: use the fallback (step 6).
4. **Seed**: management signs in, opens *Student Growth* and runs the library seed (`sgSeedLibrary`); sets assignments; reviews MI settings (thresholds, close time).
5. **Permissions**: grant "Management Intelligence", "Weekly Verification", "Student Growth" to the intended roles in User Management (all three are additive; absent = existing behaviour).
6. **Cron**: run `supabase/ops/mi_sg_cron.sql` (Sat 22:00 IST weekly, Sunday catch-up, daily SG task generation). Optionally add repo secrets `MI_BASE`, `MI_CRON_SECRET`, `SUPABASE_ANON_KEY` to enable `.github/workflows/mi-weekly-render.yml` (idempotent fallback).
7. **Frontend**: publish `Portal/` as usual. New files: `management-intelligence.*`, `weekly-verification.*`, `student-growth.*`, `sg-annual-pdf.js`, `mi-ui.css`, `vendor/`, plus additive edits to `config.js` and `portal.js`.
8. **Smoke test**: manual `miRunWeek` for the last completed week from the MI page; open the PDF/PPTX; submit a verification as a teacher before Saturday 21:30.

## Rollback
Frontend: revert the additive `config.js`/`portal.js` lines (menu items disappear). Cron: `cron.unschedule(...)`. Functions: delete `mi-api`, `student-growth-api`. Data: see `DATABASE_MIGRATIONS.md`. Existing modules are never modified, so rollback cannot affect them.

## Known manual checks
- First real run of Deno PDF/PPTX rendering (untested).
- Real teacher names vs `hw_timetable`/`teacher_aliases` (unmatched names are reported in data quality).
