# Management Intelligence – Phase 1 Audit

Audit date: 2026-12-04. Method: read-only. Repo files were read and the Supabase project (`denmdonkbmcmqfxlunpy`, ap-south-1, **free plan**) was queried with SELECTs only. Nothing was changed.

Scope caveat: I read in full the follow-up engine, the portal RPC router and the config. For the other edge functions I used their names, the table dump and the `Portal/config.js` function lists. I did not read their source. Phase 2 must read each function it builds on before relying on it.

---
## 1. Architecture

| Layer | Finding |
|---|---|
| Frontend | Plain multi-page HTML/JS in `Portal/`. No build step. Hosted as a static site (repo root has `CNAME`). |
| API | `Portal/portal.js` `rpc(fn,args)` sends `POST {fn,args}` with headers `Authorization: Bearer <anon>`, `apikey` and `x-session-token`. The reply is `{ok,data\|error}`. `Portal/config.js` (`SUPABASE_*_FNS` lists) maps each function name to a Supabase Edge Function. Names not mapped fall back to the legacy Google Apps Script. |
| Edge functions (17 deployed) | The `followup-api`, `syllabus-api`, `timetable-api` and `upi-inbox-api` sources are in the repo. The other deployed functions are not in the repo (dashboard, attendance, homework, users, exams, fees, payroll, staff attendance, `attendance-reminder`, WhatsApp). |
| Database | Postgres schema `app`, 77 tables. Edge functions appear to access it with the service role. RLS policies were not inspected. |
| Audit | `app.audit(...)` RPC writes to `app.audit_logs` (298 rows; modules: FeeFollowUp, Payroll, students). |
| Tests | Vitest + jsdom, with in-memory DB doubles in `Portal/tests/helpers/fudb.ts`. |
| Libraries | `Portal/node_modules` holds only `xlsx`, `vitest` and `jsdom`. **There is no PDF or PPTX library installed.** |

## 2. Auth / RBAC
- Login produces a row in `app.sessions` (4,075 rows). The token travels in `x-session-token`. Each edge function calls `db.rpc("whoami",{p_token})`.
- Roles in use (`app.users.role`): **Teacher 22, Management 2, Tutor 1, DTP 1**. `app.roles` is empty, so role names are free text.
- `users.permissions` is JSON. The keys seen are module names (Daily Student Attendance, Digital Homework Diary, Examinations Management, Fee Management System, Management Dashboard, Payroll Management, Syllabus Tracker, and others). `false` switches a module off for a user. Only 7 users have explicit permissions.
- The pattern to reuse: `who.role === "Management"` gates admin APIs. Teachers are scoped by the `class_incharge` and timetable tables.
- Recommendation: add the new module keys "Management Intelligence" (Management only) and "Weekly Verification" (teachers). Enforce them server-side, as `followup-api` does.

## 3. Domain inventory – what is tracked

Row counts are real counts. Dates are the data's own min/max.

| Domain | Tables | State | Notes |
|---|---|---|---|
| Students / classes | `students` (271), `student_enrollments` (433; 193 active in 2026-27), `fee_students` (273) | Good | 13 classes (Nursery, LKG, UKG, 1–10). `phone1` is never empty. Two student tables (`students`, `fee_students`) exist, so identity must be reconciled. |
| Teachers | `users` (26), `class_incharge` (13 active), `hw_timetable` (654 slots, 21 teachers), `teacher_aliases` (1), `teacher_links` (0) | Good, with gaps | Teacher names in timetable and homework are strings, so name matching is needed. 9 teachers are not class in-charges. Class in-charge is the one clear "responsibility" mapping. |
| Attendance (students) | `attendance_records` (48,269; 2026-06-15 to 2026-12-04; Morning/Afternoon; status A/P) | Good | 174 distinct class-day-session slots in the last 7 days. `marked_by` and `marked_at` exist, so "was it marked on time" can be computed. `holidays` (20) lets the analysis exclude non-working days. |
| Staff attendance | `staff_attendance` (0 rows), `attendance_adjustments` (127), `payroll_monthly` (135), `biometric_assignments` (0) | Partial | The raw table is empty. Real data sits in adjustments and payroll. Payroll is sensitive, and the report should show aggregates only. |
| Exam marks | `exam_marks` (7,641; FA-1/2/3, SA-1; CT/UT/HA/SA/DIRECT), `holistic_marks` (816; 5 classes only), `exam_plan` (759), `exam_locks` (0 rows) | Good | `entered_by` and `entered_at` exist. 20 marks have no score and are not marked absent. Holistic data covers only 5 of 13 classes. `exam_locks` and `exam_schedule` are empty. |
| Lesson completion | `syllabus_lessons` (2,696), `syllabus_lesson_progress` (1,363: 1,301 done, 42 in progress), `syllabus_session_tasks` (22,202) | Good | 33 classes/subjects tracked. `completed_on` is set for all completed rows. `target_month` allows planned-vs-actual comparison. State values are the strings TRUE / IN_PROGRESS / FALSE. |
| Homework | `homework_entries` (6,972; 405 in the last 7 days), `hw_timetable` | Good | Daily per class and subject. Can be compared against the timetable to find missing entries. |
| Fees | `fee_charges` (1,611), `fee_payments` (1,621; some void), `fee_payment_allocations`, `fee_adjustments`, `receipts` (0, legacy) | Good | Two years (2025-26, 2026-27). Void flag present. |
| Parent communication | `fu_contacts` (38), `fu_holds`, `fu_overrides`, `fu_restrictions`, `fu_settings` | **Fee-related only** | `reminder_log` (0) and `notifications` (0) are empty. WhatsApp and Firebase code exists in the portal, but the database has **no general parent-communication log**. |
| Admin tasks / approvals | `fu_restrictions` (approve/reject), `payroll_monthly.status` | **Not tracked generally** | No task, meeting, action-item or approval table exists. |
| Audit | `audit_logs` (298) | Partial | Written by only 3 modules. Attendance, marks and homework edits are not audited. |
| Existing dashboard | `Portal/management-dashboard.js` (single call `getManagementDashboard`; the function body is not in the repo) | Exists | The new module is independent and must not alter it. |

## 4. What is NOT tracked (so it cannot be reported, or must be shown as "unverified")
1. Parent communication other than fee follow-up (calls, meetings, circulars, WhatsApp delivery).
2. Admin tasks, approvals other than restrictions and payroll, and meeting minutes or action items.
3. Any teacher confirmation that work was done or deliberately skipped (no verification concept exists).
4. Lesson plan submissions (`lesson_plans` has 0 rows) and teacher task progress (0 rows).
5. Class timetable (`timetable` has 0 rows). Only `hw_timetable` is populated, so "scheduled periods" can come only from it.
6. Student-level behaviour or discipline, and parent-teacher meetings.
7. Staff attendance raw punches (0 rows).
8. Dates when marks were due. `exam_plan` has exam dates, but there is no marks-entry deadline.
9. Historical weekly snapshots. All data is current-state, so week-on-week comparison has to be built from the first run onward, or recomputed from timestamps (attendance, marks, progress, homework and payments all have timestamps).

## 5. Data-quality observations (to feed the "Data Quality & Exceptions" section)
- 20 `exam_marks` rows have a null score and no absent flag.
- `students` has 271 rows but only 193 enrollments are active in 2026-27. The gap is a difference of counts, not a per-student check. It may be 2025-26 leavers, but this needs a rule.
- `students` (271) and `fee_students` (273) differ by 2.
- `holistic_marks` covers 5 classes only.
- Teacher identity across tables is by name string (`hw_timetable.teacher_name`, `homework_entries.author`, `exam_marks.entered_by`).
- Only 1 alias and 0 teacher links exist, so a name-matching layer is required.

## 6. Scheduling – safest free option
Candidates:
1. **`pg_cron` + `pg_net` → edge function** (recommended). Both extensions are installed (pg_cron 1.6.4, pg_net 0.20.4). Job `attendance-reminder-5min` already runs this way every 5 minutes, which proves the pattern works on this project. Saturday 22:00 IST is `30 16 * * 6` (UTC). It costs nothing and needs no new service.
2. GitHub Actions cron (already used by `sync-spoken-english.yml`). It is free, but it depends on repo secrets and can be delayed. Use it only as a fallback trigger.
3. Supabase scheduled functions, which are the same mechanism as option 1.

Duplicate safety: a `mi_runs` row with a unique key `(week_start, run_type)` is claimed with `INSERT … ON CONFLICT DO NOTHING`. The job proceeds only if it wins the claim. Failed runs stay `FAILED` and can be retried explicitly. A catch-up job (for example Sunday 08:00 IST) re-checks for a missing report.

Free-tier limits to design for: edge function wall-clock and CPU limits (about 150 s wall time on the free plan, to be confirmed in Phase 5), so the pipeline must be split into stages (collect, analyse, render PDF, render PPTX), each idempotent. Database size is small today. Storage for generated files (Supabase Storage free tier, 1 GB) is ample.

## 7. Free PDF / PPTX options (to confirm in Phase 5)
- PPTX: `pptxgenjs` (MIT) via `npm:` import in Deno.
- PDF: `pdf-lib` (MIT) or `jsPDF`, with charts drawn as SVG/PNG by hand. No headless browser is available on the free tier.
- Fonts and logos: `Portal/logo-full.jpg`, `Portal/logo-mark.jpg`. Brand colour: maroon.
- Risk: library compatibility inside the Supabase Deno runtime. A spike is needed first. Fallback is generating the files in a GitHub Action (Node), which is also free.

---
## 8. PROPOSAL (nothing implemented)

### 8.1 New tables (all prefixed `mi_`, schema `app`, additive only, no changes to existing tables)
| Table | Purpose |
|---|---|
| `mi_runs` | One row per weekly run. Columns: week_start, week_end, run_type, status (CLAIMED/SUCCESS/FAILED), started_at, finished_at, error, unique (week_start, run_type). |
| `mi_snapshots` | The frozen metric values for a week: week_start, metric_key, scope (school/class/teacher), scope_id, value, numerator, denominator, source_note, verified_state. This enables week-on-week comparison. |
| `mi_verifications` | A teacher's Saturday submission: week_start, teacher_id, class, area, status (CONFIRMED/MISSED/EXPLAINED), explanation, submitted_at. |
| `mi_findings` | The rule results: week_start, rule_key, class/student/teacher, severity, evidence JSON, kind (FACT/SUGGESTION). |
| `mi_actions` | Meeting action items: description, owner (user id), priority, due_date, status, remarks, created_in_week, closed_in_week. |
| `mi_action_history` | Status changes for each action (an audit trail). |
| `mi_reports` | File metadata: week_start, kind (PDF/PPTX), storage_path, generated_at, size, checksum. |

Other changes: one Storage bucket `mi-reports` (private). Audit logging into the existing `app.audit_logs` with module `ManagementIntelligence`. No data is duplicated. Snapshots hold only derived values, and everything else is read from the source tables.

### 8.2 Architecture
- **One new edge function `mi-api`** (RPC style like `followup-api`) with a pure `mi-engine.ts` (metrics, rules and recommendations, no I/O, fully unit-testable) and a thin service layer.
- The Management dashboard is a new page `management-intelligence.html/js` that does not touch `management-dashboard.*`.
- The teacher page `weekly-verification.html/js` shows the teacher's own classes only. It uses the timetable and in-charge mapping, and is mobile-first.
- Scheduler: pg_cron (Saturday 16:30 UTC) calls `mi-api` through pg_net with a secret kept in Vault. A Sunday catch-up job re-runs only if the claim for the week is missing or FAILED.
- Missing teacher verification is recorded as **"unverified"**. It is never assumed done.
- Every metric gets a definition (formula, source table, exclusions) kept in one `mi-metrics.ts` registry. The same registry feeds the dashboard tooltips and the report appendix, so the documented calculation and the real one cannot drift apart.

### 8.3 Phased plan
| Phase | Deliverable | Test focus |
|---|---|---|
| 2 | Migration, `mi-engine` metrics for the 10 dashboard sections, `mi-api` read endpoints, dashboard page | calculations on seeded data, role gating, empty and missing data |
| 3 | Verification table, teacher API and page | a teacher sees only their own classes, double-submit, late submit |
| 4 | Weekly pipeline: claim, collect, compare with the prior week, apply rules, store findings | duplicate runs, partial failure and resume, week boundaries (Mon–Sat IST) |
| 5 | PDF + PPTX generation (spike first) | failure handling, 12–15 slides, slides skipped when data is absent |
| 6 | Action tracker UI and next-week carry-over | status transitions, overdue detection |
| – | Documentation in `Portal/README.md` or a new `MANAGEMENT_INTELLIGENCE.md`: tables, APIs, jobs, files | – |

### 8.4 Decisions needed from you before Phase 2
1. **Rules for "students/classes needing attention"** (for example attendance below X%, marks below Y). Do you have thresholds, or should I propose defaults and show them on screen?
2. **Teacher-to-class responsibility.** Class in-charge covers 13 classes. Should subject teachers (from `hw_timetable`) also verify, or only in-charges?
3. **Parent communication.** Only fee follow-ups are recorded today. Is it acceptable to show that section as "fee follow-up only; other communication not tracked", or do you want a small new log table?
4. **PDF/PPTX generation location.** Try the Supabase edge function first (fully automatic), with GitHub Actions as the fallback?
5. **Who receives the files.** The weekly archive page for Management only, plus a download link? No email or WhatsApp is proposed, because those would need a paid or external service.
6. **Academic year and week definitions.** I assume the 2026-27 year and Monday–Saturday weeks in IST.

No schema change, deployment or code change has been made. I'm waiting for your approval and answers.
