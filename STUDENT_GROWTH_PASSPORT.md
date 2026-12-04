# Student Growth Passport (SG)

Competency-based growth tracking for **Nursery - Class 10** across five areas: **Telugu, English, Hindi, Mathematics, Spoken English**. Uses `students` / `student_enrollments` (active enrollment for the year). No new auth system.

## Model
- Levels **L1 Not Yet Acquired, L2 Learning, L3 Competent, L4 Mastered**, plus a separate **Not Assessed** state. **Absent is never L1.** Reports distinguish *Assessed / Not assessed / Absent / Insufficient evidence*.
- **Assignment models:** distributed (several teachers), single assessor, hybrid. Assignment changes keep history (end-dated, never overwritten). Results are append-only; a later assessment adds a row.
- A drop in level is **flagged for review**, not treated as failure. **No teacher rankings** anywhere; completion is shown as record coverage only.
- Competency library (`sg-library.ts`) is a **starter set written for this project, not SCERT/NCERT-verified**. Management can edit/deactivate competencies (`sgListCompetencies`, `sgSetCompetencyActive`, `sgSaveConfig`).

## Pages
`student-growth.html/.js`: teacher work queue and assessment entry; management overview, individual passport, assignments, configuration, and **Reports** (annual printable report).
`sg-annual-pdf.js`: client-side generator (pdf-lib + JSZip, vendored in `Portal/vendor/`). **Annual A4, 4 pages**: (1) profile & overall growth, (2) Telugu/English/Hindi, (3) Mathematics & Spoken English, (4) learning journey & remarks. Individual PDF preview, **class ZIP** (one PDF per student + class summary, with SHA-256 log written via `sgLogReports`) and class summary PDF. **Management preview only: nothing is sent to parents.**

## Tables (schema `app`)
`sg_settings`, `sg_areas`, `sg_competencies`, `sg_competency_grades`, `sg_assignments`, `sg_cycles`, `sg_tasks`, `sg_results` (append-only), `sg_remarks`, `sg_reports`.

## Endpoints (`student-growth-api`)
`sgWhoAmI`, `sgSeedLibrary`, `sgGetConfig`, `sgSaveConfig`, `sgListCompetencies`, `sgSetCompetencyActive`, `sgListAssignments`, `sgSetAssignment`, `sgSetSingleAssessor`, `sgEndAssignment`, `sgGenerateTasks`, `sgMyWork`, `sgClassTasks`, `sgSaveAssessments`, `sgStudentPassport`, `sgOverview`, `sgSupportList`, `sgReportData`, `sgSaveRemark`, `sgLogReports`; cron-only `sgCronGenerate` (daily task generation, same `MI_CRON_SECRET`).

## Permissions / config
Module permission **Student Growth**. `SUPABASE_SG_BASE/FNS` in `Portal/config.js`. Teachers only see/assess their assigned class-area tasks; management sees everything.

## Limitations
- PDFs are Latin-1 only (Telugu/Hindi competency text prints as `?`; use English names in the library or embed a Unicode font later).
- Library not curriculum-verified. Backend tested against an in-memory double only; `student-growth.js` UI was not browser-tested against a live backend.
- The annual PDF layout is tested for structure (4 pages, A4, states), not visually reviewed on a printer.
