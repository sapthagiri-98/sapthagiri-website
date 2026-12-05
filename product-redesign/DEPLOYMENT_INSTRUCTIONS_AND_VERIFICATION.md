# Production deployment instructions and verification checklist (NOT EXECUTED)

Nothing below has been run against production. Each numbered step needs explicit owner approval. Branch: `claude/redesign-implementation` (not merged to main).

## 0. Before anything
- Take a database backup / confirm point-in-time recovery is enabled.
- Confirm the three TeamOffice secrets exist (names only) before touching `staff-attendance-api` (see security/…REMEDIATION.md).

## 1. Database (additive, reversible)
Apply `supabase/migrations/20261206_redesign_foundation.sql` (idempotent; verified on a disposable Postgres 16: clean apply, re-apply, rollback, re-apply).
Rollback: `supabase/rollback/20261206_redesign_foundation_down.sql` (drops only new objects; FLN seed rows removed only if unused; legacy rows untouched).
Verify after apply (read-only):
- `select count(*) from app.attendance_records where first_marked_at is not null` = 0 until new saves (history is never back-filled).
- RLS enabled+forced on the six new tables; `anon`/`authenticated` have no grants; `service_role` has sequence USAGE.
- `select count(*) from app.student_activity_types` = 9; `app.sg_competencies where area_code='FLN'` = 5 (inactive until reviewed).

## 2. Edge Functions (`mi-api`, `student-growth-api`, and — only after the three TeamOffice secrets are confirmed — `staff-attendance-api`)
`staff-attendance-api` is now in the repository (`supabase/functions/staff-attendance-api/index.ts`) with the credential fallbacks removed; it fails closed if a secret is missing. Run `scripts/deno-check.sh` first. Use the same CLI approach as earlier deploys. New handlers are additive; existing handlers are unchanged. Verify with a Management token: `rdHome`, `rdAttendance`, `rdSyllabus`, `rdFees`, `rdTeachers` return `ok:true`; with a Teacher token `rdHome` returns "Management only."; with no token → "Not signed in".

## 3. Frontend
Publish `Portal/` changes (new: management-home, my-work, student-profile, rd-ui.*; edited: portal.js, config.js). Legacy MI/Weekly Verification/Student Growth menu entries are hidden by `REDESIGN_HIDE_LEGACY_MENUS` (set `false` in config.js to restore; pages themselves are untouched).

## 4. Owner configuration after deploy
1. Grant the PET the explicit permission `"Activity Entry": true` (Staff page).
2. Management: Exams & marks → confirm the exam-name → marks-bucket mapping once (until then "Marks overdue" correctly shows Not available).
3. Review the FLN step wording and the expected step per class (Management Home > Spoken English & FLN). The text is the project's own proposal and is not verified against SCERT/NIPUN documents. The FLN competencies stay inactive in the generic Student Growth module on purpose.
4. (Optional) attendance entry-source tagging in `staff-attendance-api` (see security doc).

## 5. Local verification commands (synthetic data only)
- `cd Portal && npx vitest run` — unit and service tests
- `node qa/redesign-e2e.mjs` — browser tests (starts its own dev API)
- `./qa/run_reconcile.sh` — disposable Postgres: migration assertions + independent SQL reconciliation (needs postgres 16 binaries and an OS user `pgqa`)
- `./scripts/deno-check.sh` — Deno type-check

## 6. Verification checklist
[ ] Management sees all seven views, no "undefined/NaN"   [ ] Teacher cannot call Management APIs
[ ] In-charge can save FLN/Spoken English only for own class; subject teacher read-only
[ ] PET can save activities, cannot save FLN/SE/marks; can open student profiles read-only
[ ] Annual report prints on A4 with Telugu/Hindi names; release needs deliberate confirmation; nothing is sent to parents
[ ] Biometric failure shows "unavailable", not zero lates   [ ] No cron enabled, no MI_CRON_SECRET set
