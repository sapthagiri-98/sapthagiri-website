# Sapthagiri School ERP — Data and Metrics Specification

Design only; nothing here is implemented. Master decisions are in `SAPTHAGIRI_PRODUCT_BLUEPRINT.md`; this file must not contradict it. Labels: **[FACT]** verified, **[ASSUMPTION]** needs a gate in `SAPTHAGIRI_IMPLEMENTATION_ROADMAP.md`, **[NEW]** new data.
Reliability scale: **High** (source is authoritative and complete) · **Medium** (source real but needs a stated assumption) · **Low** (do not show until the named fix lands).

## 1. Source inventory (what is available, unreliable, missing)

| Source (schema `app` unless noted) | Key columns | Production size (2026-12-04) | Verdict |
|---|---|---|---|
| `attendance_records` | `student_uuid, att_date, session, class, status, marked_by, marked_at`; unique `(student_uuid, att_date, session)` | 48,389 rows, 2026-06-15 → 12-04; 3,110 class-session slots | Status/date **reliable**. `marked_at`/`marked_by` = **last save** [FACT: upsert rewrites them] → unreliable for punctuality. Nursery–5 saved via shared "Attendance Entry" account. |
| `holidays` | date, scope, session | 20 rows (17 full-day all classes, 3 afternoon-only) | Reliable; interpreted by existing `isOff`/`isOffAllDay`. |
| `class_incharge` | class → staff | 13 rows | Reliable; use as *responsible person* for attendance. |
| `students`, `student_enrollments` | roster, class per year | — | Reliable; roster rule = latest enrolment per student per year. |
| `exam_marks` | `class, student_id, bucket, subject, scored, max, absent, entered_at` | 7,284 rows; buckets FA-1, FA-2, FA-3, SA-1; entries 2026-07-27 → 12-03 | Marks reliable. `entered_at` semantics **unverified** (gate G1). |
| `exam_plan` | exam name, class/subject, date, `syllabus` text | 759 rows, 2026-07-08 → 2027-03-16 | Dates reliable; names do not map to buckets (I-2); syllabus is free text. |
| `exam_schedule` | per-bucket timetable | 95 rows, one bucket | Partial. |
| `exam_locks` | | 30 rows | Informational. |
| `syllabus_lessons` | class, subject, order, `target_month`, `item_type` | 2,696 (130 SpokenEnglish) | Structure reliable; `target_month` coverage **unverified** (G3). |
| `syllabus_lesson_progress` | `state, completed_on, updated_at` | 1,328 rows; `updated_at` only from 2026-08-10; 62 without `completed_on` | Medium; metrics start 2026-08-10. |
| `syllabus_session_tasks` / `teacher_task_progress` | checklist ticks | 22,202 task rows | Source for Spoken English adherence (item_type SpokenEnglish). |
| `fu_contacts` | `contacted_on, outcome, created_by`, student link | 38 rows, 6 staff, 2026-11-21 → 12-03 | Reliable for contacts; promised-date field **unverified** (G4). |
| `fee_charges`, `fee_payments`, `fee_payment_allocations`, `fee_settings` | | — | Reliable (existing fee module). |
| Staff punches (external TeamOffice cloud via `staff-attendance-api`) | per-day `status, late, lateByMinutes, lateSession, gaps`, half-day logic | live API, not stored | **Reliable** for punch-based presence/late; depends on external service availability. Shift + `grace_minutes` per user. |
| `users` | `role, biometric_code, shift_type, s1_in…s2_out, grace_minutes, work_days, sunday_policy` | — | Reliable. |
| `biometric_assignments` | history-safe code→staff | 23 | Reliable. |
| `attendance_adjustments` | type PUNCH/LEAVE/STATUS | 123 / 1 / 3 | Manual corrections; a few LEAVE rows — **not** a leave-request system. |
| `payroll_monthly` | `late_penalty_leave, paid_leave_used, unpaid_leave` | 135 rows, 6 months | Medium: monthly totals only; use for leave volume, not for daily facts. |
| `app.staff_attendance` | — | **0 rows** | Do not use. |
| `app.timetable` | — | **empty** | Do not use; `hw_timetable` supplies teaching assignments (I-4). |
| `hw_timetable`, `teacher_aliases` | teacher names per class/subject | 654 slots | Used only as teaching-assignment mapping. |
| `holistic_marks` / `holistic_parameters` / `holistic_assignments` | | 816 / 110 / 0 | Classes 6–10, score rows; read-only display. |
| `homework_entries` | | 6,874 | **Out of scope for every metric.** |
| FLN, PET/activity, student speaking level, leave notice | — | **no data, no table** | **[NEW]** (§4). |
| `sg_*` (10 tables), `mi_*` (8 tables) | | 0 rows | Existing engine reused (§4.4); no data to migrate. |

## 2. Cross-cutting rules

- **Period default:** academic year to date (2026-06-15 →); week = Mon–Sat IST. Dates in IST.
- **Exceptions only:** each metric has an *exception rule*; below it the item does not appear on Management Home.
- **No composite score, no ranking.** A teacher view is a table of independent facts.
- **Missing ≠ poor.** A student/class with no assessment is "not assessed" and excluded from averages and flags.
- **Non-instructional days:** Sundays, holidays, closures excluded; half-day holiday expects only the open session.
- **Homework** is never read by any metric below.
- **Thresholds** below are proposed defaults, editable only by management in one settings row each; "no unnecessary configuration" → shipped with defaults.

## 3. Metric table (canonical definitions)

Columns: ID · Metric · Purpose · Formula · Source (tables/columns) · Grouping · Period · Exception rule · Owner · Reliability · Limitations.

### A. Attendance

| ID | Metric | Purpose | Formula | Source | Grouping | Period | Exception rule | Owner | Reliability | Limitations |
|---|---|---|---|---|---|---|---|---|---|---|
| A1 | Expected sessions | Denominator for coverage | Count of (class, date, session) where class has ≥1 enrolled student, date is a school day (not Sunday/holiday/closure), session is open on that date | `student_enrollments`, `holidays` | class, date | day / year | — | System | High (after I-5; today inferred by ≥3-in-35-days rule) | Class creation dates; sections added mid-year need an enrolment start. |
| A2 | Missing sessions | Find unsaved attendance | A1 − sessions with ≥1 row in `attendance_records` | `attendance_records(att_date,class,session)` | class, session, date, responsible | today / year | any expected session unsaved after its cut-off (morning 11:00, afternoon 17:00 — cut-offs [ASSUMPTION], from the attendance close times) | Class in-charge | High | Cut-offs to confirm (G5). |
| A3 | Coverage % | Class/year view | (A1 − A2) ÷ A1 | same | class, month | year | class < 98% | Class in-charge | High | — |
| A4 | Repeated omissions | Pattern | per responsible person, count of A2 days in a term; also weekday/session concentration | same + `class_incharge` | person | term | ≥3 in a term | Management | High | Cover arrangements not recorded. |
| A5 | Late entry — genuine | Timeliness | rows where `entry_source='TEACHER'` and `first_marked_at` date > `att_date` or time > cut-off | `first_marked_at`, `entry_source` **[NEW]** | class, person | term | ≥3 in a term | Class in-charge | High *after I-1*; **Low today** | Before I-1, shown as "unclassified"; never attributed. |
| A6 | Late entry — bulk/import/correction | Separate administrative entries | `entry_source IN ('OFFICE_BULK','IMPORT','CORRECTION')` | same | date | year | cluster of ≥20 slots on one date flagged for management as data event | Management | High after I-1 | Historical rows cannot be classified retroactively; the 2026-11-16 (316 slots), 08-17, 10-24, 08-22 clusters stay "unclassified". |
| A7 | Student attendance % | Class/student health | present ÷ (present+absent) over working days | `attendance_records.status` | class, student, month | week/year | class <90 / <85 / <75 (existing strict `<` thresholds); student repeated absence ≥N | Class in-charge | High | Session mix for half days. |

### B. Exams and marks

| ID | Metric | Purpose | Formula | Source | Grouping | Period | Exception rule | Owner | Reliability | Limitations |
|---|---|---|---|---|---|---|---|---|---|---|
| B1 | Bucket mapping | Link plan to marks | `exam_bucket_map(plan_exam_name → bucket)` | `exam_plan.exam_name`, **[NEW]** `exam_bucket_map` | exam | term | unmapped exams with marks → flagged | Management | Medium ([ASSUMPTION] FA-n/SA-1 mapping, G2) | Class tests, revision, JEE-NEET not monitored. |
| B2 | Turnaround days | Speed of marks entry | first marks entry date − exam end date, per class × subject × bucket | `exam_marks.entered_at` (first), `exam_plan` date | class, subject, teacher | per exam | > 7 days or no marks after 7 days | Subject teacher | Medium until G1 | If `entered_at` is last-save, use `first_entered_at` **[NEW]**. |
| B3 | Marks completeness % | Missing marks | students with a mark or `absent=true` ÷ students on roll | `exam_marks`, enrolments | class × subject × bucket | per exam | < 100% after 7 days | Subject teacher | High | Students joining after the exam. |
| B4 | Repeat delayers | Pattern | teacher with B2 exception in ≥2 of last 3 buckets | B2 | teacher | last 3 buckets | ≥2 of 3 | Management | Medium | Only 4 buckets exist this year; threshold applies from 3 buckets. |
| B5 | Turnaround trend | Is it improving | median B2 per bucket | B2 | school, class | across buckets | median rises 2 buckets in a row | Management | Medium | Few points. |
| B6 | Marks decline (students) | Support | score% change between consecutive buckets per student × subject | `exam_marks` | student, class | bucket pairs | drop ≥15 pts | Class in-charge | High | Different paper difficulty. Not shown as teacher performance. |

### C. Syllabus

| ID | Metric | Purpose | Formula | Source | Grouping | Period | Exception rule | Owner | Reliability | Limitations |
|---|---|---|---|---|---|---|---|---|---|---|
| C1 | Actual % | Progress | completed lessons ÷ lessons (excluding SpokenEnglish) | `syllabus_lessons`, `syllabus_lesson_progress.state/completed_on` | class × subject × teacher | date | — | Subject teacher | Medium (history from 2026-08-10) | 62 progress rows lack `completed_on`. |
| C2 | Expected % by date | Planned position | lessons with `target_month` ≤ month of date ÷ lessons; if `target_month` is blank → lessons required by the next exam from `exam_syllabus_scope` scaled linearly from term start to exam date | `syllabus_lessons.target_month`, **[NEW]** `exam_syllabus_scope`, `exam_plan` | class × subject | date | — | Management (scope) | Medium ([ASSUMPTION] `target_month` coverage, G3) | Without target_month and scope, C2 is "not available" — never defaulted to 100%. |
| C3 | Gap | Behind schedule | C1 − C2 (points) | C1, C2 | class × subject | date | < −10 pts "behind"; −10…0 "slightly behind" | Subject teacher | Medium | — |
| C4 | Scope-complete-before-exam | Finished in time | lessons in scope completed ≥7 days before exam ÷ class-subjects | C1, scope, `exam_plan` | exam | per exam | not complete 7 days before | Subject teacher | Medium | Needs scope rows. |
| C5 | Update frequency | Recency | days since last `updated_at`; updates per 4 weeks | `syllabus_lesson_progress.updated_at` | class × subject | rolling | > 21 days without update while behind | Subject teacher | Medium (from 2026-08-10) | Teachers may update in batches. |

### D. Fee follow-up

| ID | Metric | Purpose | Formula | Source | Grouping | Period | Exception rule | Owner | Reliability | Limitations |
|---|---|---|---|---|---|---|---|---|---|---|
| D1 | Contacts | Effort | count of `fu_contacts` | `fu_contacts.contacted_on, created_by` | staff, class | week/month | — | Staff | High | 38 rows so far. |
| D2 | Outcomes mix | Effectiveness | counts by `outcome` | same | staff | month | NO_ANSWER ×3 on a student | Staff | High | — |
| D3 | Promise status | Follow through | PROMISED with promised date (**[ASSUMPTION]** field exists or new optional date, G4); overdue if date < today and no payment after contact | `fu_contacts`, `fee_payments` | student, staff | open | overdue promise | Staff | Medium | If no date stored, "promise kept" cannot be computed; show contacts only. |
| D4 | Never contacted | Coverage | students with dues past due date ≥14 days and zero `fu_contacts` | `fee_charges`, `fu_contacts` | class | open | any | Class in-charge / office | High | — |
| D5 | Needs management | Escalation list | D4 OR NO_ANSWER ×3 OR REFUSED OR REFERRED | above | student | open | list | Management | High | Rule is a proposal. |

### E. Teacher punctuality and leave

| ID | Metric | Purpose | Formula | Source | Grouping | Period | Exception rule | Owner | Reliability | Limitations |
|---|---|---|---|---|---|---|---|---|---|---|
| E1 | Present/absent (staff) | Basic presence | per-day status from `staff-attendance-api` calendar (biometric punches + adjustments + holidays + work days) | external TeamOffice via API, `attendance_adjustments`, `users` | staff, date | month/term | unplanned absence | Staff | High while biometric service available | Depends on external cloud; punches not stored locally. |
| E2 | Late arrival | Punctuality | first punch > shift start + `grace_minutes`; minutes late; session (morning/afternoon) | API fields `late`, `lateByMinutes`, `lateSession` | staff | term | ≥3 late in a month | Staff | High only when a punch exists; "no punch" is **not** treated as late | Never inferred from student attendance. |
| E3 | Leave volume | Planned/unplanned | LEAVE adjustments + payroll `paid_leave_used`/`unpaid_leave` | `attendance_adjustments`, `payroll_monthly` | staff, month | term | unpaid > 0 | Management | Medium | Monthly totals; planned vs unplanned **cannot** be told apart without notice. |
| E4 | Advance notice | Planned vs unplanned | leave with a notice record ≥1 day before | **[NEW, optional]** `leave_notices` | staff | term | unplanned repeated ≥2 | Staff | Not measurable today | Until notices exist, E3 is reported without the planned/unplanned split. |
| E5 | Repeated gaps | Pattern | same weekday absent ≥3 times; or ≥3 absences adjacent to holidays | E1 | staff | term | ≥3 | Management | Medium | Needs E1 history. |

### F. Spoken English

| ID | Metric | Purpose | Formula | Source | Grouping | Period | Exception rule | Owner | Reliability | Limitations |
|---|---|---|---|---|---|---|---|---|---|---|
| F1 | Sessions taught | Programme adherence | checked SpokenEnglish tasks ÷ planned tasks to date | `syllabus_lessons(item_type='SpokenEnglish')`, `syllabus_session_tasks.checked`, `teacher_task_progress` | class | month | < 70% of planned | Spoken English teacher | Medium (teacher ticks) | Tick ≠ student participation. |
| F2 | Speaking level | Participation/improvement | rating per student: Silent · Words · Sentences · Fluent | **[NEW]** `se_checks` (student, month, level) | class, student | monthly | not yet checked in 6 weeks | Spoken English teacher | Medium (teacher judgement, fixed 4-level rubric) | Subjective but consistent rubric. |
| F3 | Improvement | Progress | students whose level rose since previous check ÷ checked | F2 | class | quarter | class with 0 movement for 2 checks | Management | Medium | — |

### G. FLN

| ID | Metric | Purpose | Formula | Source | Grouping | Period | Exception rule | Owner | Reliability | Limitations |
|---|---|---|---|---|---|---|---|---|---|---|
| G1 | Assessment regularity | Programme adherence | last assessment date per class × domain | **[NEW]** FLN results via existing `sg_results` engine (ladders) | class | rolling | baseline missing, or below-level group not rechecked in 30 days | Class in-charge | High (it is a date) | No data until collected. |
| G2 | Foundational status | Who needs support | per child per domain: current step vs grade-level step | same | class, student | latest | below grade level | Class in-charge | Medium (teacher assessment) | Ladder content is a proposal; align with SCERT/NIPUN descriptors before launch. |
| G3 | Improvement | Competencies improved | steps gained since baseline | same | class, student | term | zero gain across 2 checks | Class in-charge | Medium | — |
| G4 | Support list | Action | children below grade level in reading or arithmetic | G2 | class | latest | list | Class in-charge | Medium | — |

### H. Homework

| ID | Metric | Decision |
|---|---|---|
| H1 | Anything derived from `homework_entries` | **Not computed.** Removed from scores, alerts, reports, verification and evaluation. The homework page remains for teachers who choose to use it. |

### I. Student growth and activities

| ID | Metric | Purpose | Formula | Source | Reliability | Limitations |
|---|---|---|---|---|---|---|
| S1 | Activity events | Creative/sports record | rows of **[NEW]** `student_activities(student, activity, date, class, result)` | PET bulk entry | High (what was recorded) | Absence of a record means "no record", not "did not participate". |
| S2 | Assembly participation | Actual participation | `student_activities` where activity type = assembly role | same | High | Not attendance. |
| S3 | Holistic (existing) | Display Classes 6–10 | `holistic_marks` joined to `holistic_parameters` | existing | Medium | Score semantics per parameter; read-only. |
| S4 | Annual report content | Combine | A7, B-marks per bucket, F2, G2, S1–S3 | above | per item | Missing items printed "not assessed". |

## 4. New data definitions (proposal only — no migration written or applied)

| Item | Shape | Written by | Notes |
|---|---|---|---|
| `attendance_records.first_marked_at timestamptz`, `entry_source text` | trigger sets on INSERT, never on UPDATE; source from the API caller's context | system | Backfill: `first_marked_at` = current `marked_at` only where `marked_at` date = `att_date`; otherwise NULL ("unclassified"). |
| `exam_bucket_map(plan_exam_name, bucket, class_scope)` | ~10 rows/year | Management | |
| `exam_syllabus_scope(exam, class, subject, last_lesson_id)` | one per exam × class × subject | Management/HOD, pre-filled | |
| `student_activities`, `activity_types` | append-only events | PET | |
| `se_checks(student, month, level, checked_by)` | append-only | Spoken English teacher | |
| FLN via the existing SG engine | `sg_assignments` → `sg_tasks` → `sg_results` (append-only with `supersedes_id`), reusing cycles BASELINE / MONTHLY / TERM, with the 42-competency library replaced by FLN ladders | Class in-charge | Existing 18 `mi_*`/`sg_*` tables remain; RLS pattern reused. |
| `leave_notices(staff, leave_date, noticed_on)` | optional | Staff | Phase last; the metric is reported without it until then. |

## 5. Data limitations that remain even after the redesign

1. History cannot be reclassified: past "late" attendance entries stay *unclassified*.
2. Staff presence depends on the external TeamOffice service; if its API fails the page says "staff data unavailable", never "present".
3. FLN, speaking levels and activities start empty; trends need at least two checks.
4. Planned vs unplanned leave needs the optional notice record.
5. Syllabus expected-vs-actual needs `target_month` coverage or exam scope rows; without them it is "not available".
6. Spoken English *participation* is a teacher's rubric judgement, not a measurement.
