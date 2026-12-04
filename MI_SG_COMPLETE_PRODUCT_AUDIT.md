# MI + SG Complete Product & Implementation Audit

Audit date: 2026-12-04 · Branch `handoff/mi-sg-deploy` · Production project `denmdonkbmcmqfxlunpy`
Scope: Management Intelligence (MI), Weekly Verification (WV) and Student Growth Passport (SG) as built so far.
This is an audit only. No code, schema, deployment or data was changed to produce it. Production was queried with `SELECT` only (counts, column names, date ranges; no student names or personal data).

**Labels used throughout:** **[FACT]** = verified in code or by a read-only production query (file/function or query named). **[OBSERVATION]** = my judgement from the facts. **[RECOMMENDATION]** = suggestion only; nothing here is implemented or decided.

**Honesty notes up front**
- **[FACT]** No authenticated production session was ever used. Everything about how MI/SG behave with real data and real users in production is **unverified live**. Pass results come from a synthetic local QA stack (114 tests) and a read-only look at production tables.
- **[FACT]** Production MI/SG tables hold **0 rows** (verified 2026-12-04). Nothing has been generated, assessed or recorded yet. The pages would show empty states plus live computations from existing school tables.
- **[FACT]** Production deployment: `mi-api` v2 and `student-growth-api` v2 (ACTIVE), migrations applied, cron **not** enabled, `MI_CRON_SECRET` **not** set.
- **[OBSERVATION]** I built a weekly, class-level *activity-completeness* review. It does **not** yet answer most of the teacher-performance questions in Part 4 (see §4 and §6). Several important data sources already in production were not used at all.

---

## PART 1 — What exists (complete inventory)

### 1.0 Entry points and code map
| Item | Path |
|---|---|
| Menu entries | `Portal/portal.js` `MENU` (ids `mi`, `weekverify`, `growth`) — **[FACT]** none belongs to a `SUBTABS` group; each is a single menu item |
| MI page | `Portal/management-intelligence.html` + `Portal/management-intelligence.js` (114 lines) |
| WV page | `Portal/weekly-verification.html` + `Portal/weekly-verification.js` (49 lines) |
| SG page | `Portal/student-growth.html` + `Portal/student-growth.js` (139 lines) + `Portal/sg-annual-pdf.js` (199 lines) |
| MI API | `supabase/functions/mi-api/{index,mi-service,mi-engine,render,logo}.ts` (≈ 650 lines) |
| SG API | `supabase/functions/student-growth-api/{index,sg-service,sg-engine,sg-library}.ts` (≈ 800 lines) |
| Tables (18) | `supabase/migrations/20261204_management_intelligence.sql` (8 `mi_*`), `…_student_growth.sql` (10 `sg_*`) |
| Cron / ops | `supabase/ops/mi_sg_cron.sql` (**not applied**), `.github/workflows/mi-weekly-render.yml`, `scripts/mi-render.mjs` (Actions fallback renderer) |
| Role gates | `requireAdmin()` in both services ("Management only."); `x-cron-secret` → role `System` for `miRunWeek`, `miRenderModel`, `miStoreReports`, `sgCronGenerate` |
| Frontend → API | `Portal/portal.js` `rpc()` routes by function name lists in `Portal/config.js` (`SUPABASE_MI_FNS`, `SUPABASE_SG_FNS`) |

Menu visibility **[FACT]** (`portal.js`): MI `mgmt: true` (Management only); WV `teacherOnly: true`; SG no role flag (permission `Student Growth`; page itself shows only the *Assess* tab to non-admins via `sgWhoAmI`).

### 1.1 Module A — Management Intelligence (`/management-intelligence.html`) — Management only
Page header: title, a one-line note ("Week … (Mon–Sat, IST) …"), and a **Week of** date field + **Load** button. 11 tabs on one level (no sub-tabs). Every metric row stores formula + source table; **[FACT]** the file's header comment says "click a number's row to see them", but `management-intelligence.js` never references `formula` or `source_table` outside that comment, so **the explanation feature is not exposed in the UI** (the API returns `formula` and `source_table` with each metric; the UI never displays them per metric).

| # | Tab (function) | Shows | Source (metric keys → tables) | User input | Actions | Status |
|---|---|---|---|---|---|---|
| 1 | **Overview** (`tOverview`) | 5 stat tiles: School attendance %, Sessions marked %, Verification %, Open actions, Overdue actions; 3 cards: *Facts needing attention*, *Data-quality warnings*, *Suggestions (rule-based)* | `attendance_pct`, `attendance_sessions_marked`, `verification_rate`, `mi_actions`, `mi_findings` | none | none | Implemented (live-computed from school tables; synthetic-QA verified) |
| 2 | **Academic** (`tAcademic`) | Table class × (Average %, Marks n/N); tiles *Marks entry complete %*, *Students with a drop*; findings card | `marks_avg_pct` (class), `marks_entry_complete`, `marks_declining_students` ← `exam_marks` | none | none | Implemented |
| 3 | **Attendance** (`tAttendance`) | Tiles School %, Previous week %, Sessions marked %, marked-late; table class × Attendance badge × Present/marks; threshold note; findings | `attendance_pct`, `attendance_pct_prev_week`, `attendance_marked_late`, `repeated_absence_students` ← `attendance_records`, `holidays` | none | none | Implemented; **"marked late" definition questionable (§3)** |
| 4 | **Teachers** (`tTeachers`) | Tiles Verified / UNVERIFIED / Missed-flagged; table Teacher × Class × Area × "Data shows" × "Teacher says" | `mi_verifications` + system state from attendance/homework/marks/syllabus + `class_incharge`, `hw_timetable`, `teacher_aliases`, `users` | none | none | Implemented. Alphabetical, "not ranked" by design |
| 5 | **Fees** (`tFees`) | Collected this week, collected YTD, charges, outstanding, students with dues, voided receipts/amount, follow-ups logged, allocation mismatches | `fee_collected_week/year`, `fee_outstanding`, `fee_students_with_dues`, `fee_void_*`, `fee_followups_week`, `fee_allocation_mismatch` ← `fee_payments`, `fee_charges`, `fee_payment_allocations`, `fu_contacts`, `fee_settings` | none | none | Implemented (school totals only) |
| 6 | **Teaching** (`tTeaching`) | Two class tables: Syllabus completion (lessons done %, count) and Homework coverage vs timetable (%, slots) | `syllabus_done_pct`, `homework_coverage_pct` ← `syllabus_lessons`, `syllabus_lesson_progress`, `homework_entries`, `hw_timetable` | none | none | Implemented. **Homework is in scope here — conflicts with your decision to exclude it (§6)** |
| 7 | **Growth** (`tGrowth`) | Aggregate SG completion (done/absent/pending), or "No Student Growth assessments have been generated yet" | `growth_assessment_completion` ← `sg_tasks` | none | none | Implemented; **empty in production (0 tasks)** |
| 8 | **Data quality** (`tQuality`) | Findings of kind DATA_QUALITY; "Timetable names not linked to a user" list | `mi_findings`; `hw_timetable.teacher_name` vs `users`/`teacher_aliases` | none | none | Implemented |
| 9 | **Actions** (`tActions`) | Summary line (Open/Overdue/Deferred), list of action cards with owner, priority, due date, status, history button | `mi_actions`, `mi_action_history` (via `miActions`, `miActionHistory`) | **New action form:** What needs to happen (text ≤500), Owner **user id** (number, optional), Priority (LOW/MEDIUM/HIGH/URGENT), Due date, "Decided in the Monday meeting of week" (date). **Status buttons** with remark (required except In-progress) | `+ New action`, set status (pending/in progress/completed/deferred), history | Implemented; writes to production on use |
| 10 | **Reports** (`tReports`) | Table of stored PDF/PPTX per week (signed links), Runs table (week, status, tries, note) | `mi_reports`, `mi_runs`, Storage bucket `mi-reports` | none | **Generate report for the selected week** (writes run, snapshots, findings, files); note says it auto-runs Saturday 10 PM IST — **[FACT] cron is not enabled** | Implemented; hosted-runtime rendering **unverified** |
| 11 | **Settings** (`tSettings`) | Thresholds (attention/high/critical), repeated-absence days, attendance-drop pts, marks-drop pts, homework coverage %, verification close time | `mi_settings` (`miGetSettings`/`miSaveSettings`) | 7 numeric/time inputs | **Save settings** | Implemented |

MI API functions (`mi-service.ts` handlers) **[FACT]**: `miWhoAmI`, `miGetSettings`, `miSaveSettings`, `miDashboard`, `miMyVerifications`, `miSubmitVerification`, `miActions`, `miActionHistory`, `miSaveAction`, `miSetActionStatus`, `miListReports`, `miSnapshots`, `miRunWeek`, plus System-only `miRenderModel`, `miStoreReports`.

Findings rules emitted by `mi-service.ts` **[FACT]**: `att_band`, `att_drop`, `att_missing`, `att_no_history`, `att_repeated`, `marks_declining`, `marks_missing`, `hw_low`, `fee_void`, `fee_alloc`, `teacher_unmapped`, `unverified`, `verif_issue`, `sg_att`, `sg_verify` (the last two are generic "suggestions").

**Weekly report files** (`render.ts`) **[FACT]**: PDF (≈3 A4 pages: executive summary, academic, attendance, teachers/verification, syllabus/homework, fees, growth aggregate, actions, parent-communication line, data quality, Monday decisions, focus) and a PPTX (≈13 slides: title, summary, attendance, exceptions, academic, syllabus, homework, teacher verification donut, fees, growth, data quality, focus, "how these numbers are made"). Both generated and visually inspected in QA only (synthetic data).

### 1.2 Module B — Weekly Verification (`/weekly-verification.html`) — teachers
- Header; a note with the week and "Open until Saturday 21:30 IST"; one tile "n / N Verified".
- One block per **class** the teacher is responsible for (class in-charge → attendance, homework, marks, syllabus areas; subject teachers matched by `hw_timetable` names/aliases → subject areas).
- Per **area** line: area name, status badge (UNVERIFIED / Confirmed / Reported missed / Explained / Issue flagged), a **System check** line computed from existing data (e.g., "Some records are missing — 2 session(s) not marked"), the teacher's own note, and four buttons: **✓ Confirm**, **Report missed**, **Explain exception** (note required), **Flag an issue** (note required).
- Data: reads `miMyVerifications`; writes `miSubmitVerification` → `mi_verifications` (one row per week/teacher/class/area, updatable). After the window closes the buttons disappear and items stay UNVERIFIED.
- **[FACT]** Implemented, verified only on synthetic QA. **[OBSERVATION]** The page shows the teacher what the system already knows, then asks them to confirm it — see §2.

### 1.3 Module C — Student Growth Passport (`/student-growth.html`)
Header line: "Telugu · English · Hindi · Mathematics · Spoken English. Levels: L1 Not Yet Acquired · L2 Learning · L3 Competent · L4 Mastered." Tabs: **Management** sees 6 (Assess, Overview, Support list, Assignments, Annual reports, Setup); **teachers** see only *Assess*; users with no assignment see "You have no assessment responsibilities assigned."

| # | Tab / element | What it is | Source | Input | Actions | Status |
|---|---|---|---|---|---|---|
| 1 | **Assess** (`workHome`) | List of cards "Class X · Area" with each open cycle (label, closes-on, done/absent/pending) | `sgMyWork` ← `sg_assignments`, `sg_cycles`, `sg_tasks` | none | **Assess (n)** / Review | Implemented |
| 1a | **Assessment grid** (`openGrid`/`drawGrid`) | Students (rows, roll order) × competencies (columns); per cell buttons **1·2·3·4 · A(bsent)**; label under the cell (level name / "Absent" / "Not assessed"); sticky bar | `sgClassTasks` | tap a level per student per competency | click competency name → dialog with objective, how to assess, activity, level descriptors; **Set all untouched…** (choose a level for all untouched cells); **Save progress** (`sgSaveAssessments`); **← Back** (confirms discard) | Implemented. Results are append-only; corrections add new rows |
| 2 | **Overview** (`overview`) | Filters Class (13 + all), Area (5 + all), **Apply**; tiles: Assessments done %, Done/Absent/Pending, Students assessed %, Improved, Unchanged, Dropped (review), Need more history, Need support; tables By area (Assessed, L1–L4), Completion by class, Assessor completion (alphabetical) | `sgOverview` ← `sg_tasks`, `sg_results`, `sg_assignments`, `sg_competencies` | filters | Apply | Implemented; **empty in production** |
| 3 | **Support list** (`support`) | Cards of students flagged (drop, core competency at L1, no movement below L3 across 3 assessments) with a **Passport** button | `sgSupportList` | none | open passport dialog | Implemented |
| 3a | **Student passport** (dialog, `passport`) | Per competency: current level, baseline, trend (▲ improved / = same / ▼ dropped / needs another assessment), assessor, or Absent/Pending/Not assessed | `sgStudentPassport` | none | Close | Implemented. **Only reachable from the Support list** (no student search/list page) |
| 4 | **Assignments** (`assignments`) | "Set assignment" card: Class, Area (or "All areas (single assessor)"), Teacher, From date, **Save**; table of open assignments with **End** | `sgListAssignments`, `sgSetAssignment`, `sgSetSingleAssessor`, `sgEndAssignment` ← `sg_assignments` | selects + date | Save, End (confirm) | Implemented. Assignments are **manual** (the 13 in-charges are not auto-assigned) |
| 5 | **Annual reports** (`reports`) | Class dropdown; **Preview first student**, **Download class ZIP**, **Class summary PDF** | `sgReportData` (+ `sgLogReports` after ZIP) → client-side `sg-annual-pdf.js` (`studentPdf`, `classZip`, `classSummaryPdf`) | class | 3 buttons | Implemented; **Telugu/Hindi names print as `?` (D-011 open)**. Nothing is sent to parents |
| 6 | **Setup** (`config`) | Rollout start, Year end, Term ends (comma list), Window days, Rotation groups, **Save schedule**; Competency library card with **Install starter library** and **Generate due assessment tasks** | `sgGetConfig/sgSaveConfig`, `sgSeedLibrary`, `sgGenerateTasks` ← `sg_settings`, `sg_areas`, `sg_competencies`, `sg_competency_grades`, `sg_cycles`, `sg_tasks` | 5 inputs | 3 buttons (all write) | Implemented. **No separate competency-library browser page**: the library can be installed but not browsed/edited in the UI (`sgListCompetencies`, `sgSetCompetencyActive` exist in the API; the UI does not call them) |

SG API handlers **[FACT]** (`sg-service.ts`): `sgWhoAmI`, `sgSeedLibrary`, `sgGetConfig`, `sgSaveConfig`, `sgListCompetencies`, `sgSetCompetencyActive`, `sgListAssignments`, `sgSetAssignment`, `sgSetSingleAssessor`, `sgEndAssignment`, `sgGenerateTasks`, `sgMyWork`, `sgClassTasks`, `sgSaveAssessments`, `sgStudentPassport`, `sgOverview`, `sgSupportList`, `sgReportData`, `sgSaveRemark` (**no UI**; the PDF prints remarks, so they are always empty), `sgLogReports`, System-only `sgCronGenerate`.

**Starter library** (`sg-library.ts`) **[FACT]**: 42 competencies — TEL 8, ENG 8, HIN 6, MAT 11, SPK 9 — with grade bands (core vs rotating). It is **my own starter content, not SCERT-aligned** (stated in the UI).

**Assessment schedule logic** (`sg-engine.ts`) **[FACT]**: no cycle before `rolloutStart` (default **2026-12-07**); BASELINE (all CORE competencies) at rollout; MONTHLY rotating groups; TERM (term ends 2026-09-30 / 2027-01-31 — the first has already passed, so it is skipped) and FINAL; `windowDays` default per config; results append-only (`supersedes_id`); progress = baseline vs current; support rules in `needsSupport`.

**Workload estimate [OBSERVATION]** In QA the baseline created 2,156 pending tasks for ≈ 90 synthetic students (≈ 24 each). Extrapolated to the 193 real students ≈ **4,600 individual judgements in the first window** across 13 classes. That is a large new manual burden.

### 1.4 Implementation status summary
| Area | Status |
|---|---|
| MI 11 tabs, WV page, SG 6 tabs | Fully implemented (UI+API+DB) — QA-verified on synthetic data; **not exercised with real logins or real data** |
| Weekly PDF/PPTX | Implemented; verified in local QA; **hosted-runtime rendering unverified** (renderer libraries load via `npm:` at runtime and degrade to "ANALYSED" if they fail) |
| Auto weekly run / daily task generation | Code exists; **cron not enabled**, secret not set |
| MI formula/source "click to explain" | **Not exposed in UI** (data only) |
| SG competency browser/editor | API only, **no UI** |
| `sgSaveRemark` (teacher/principal remarks) | API only, **no UI to write them**. **[FACT]** The annual PDF page 4 *does* print "Class teacher remarks" and "Principal remarks" (`sg-annual-pdf.js` ~L141–152), so in practice both always read "No remark recorded." |
| Telugu/Hindi in PDFs | **Not working** (D-011) |
| Dev-only items (`scripts/dev-api.ts`, `scripts/dev-up.mjs`, localhost role switcher in `Portal/config.js`) | Synthetic **mock data**, local only; not part of the product |

---

## PART 2 — Interface & usability audit (critical)

**[OBSERVATION]** I built three new places (MI, WV, SG) with 11 + 1 + 6 tabs: **18 views** for a school that wants "very few modules". It is closer to a reporting toolkit than a management dashboard.

### 2.1 Unnecessary / questionable pages and tabs
| Item | Problem | Verdict |
|---|---|---|
| MI **Settings** tab | 7 numeric thresholds for a school that has never asked for tuning; defaults are fine | Unnecessary now |
| MI **Reports** tab (generate button, runs table) | An engineer's job-queue view exposed to management; the button duplicates the cron job; "Tries/Status/Note" are operational internals | Mostly unnecessary; archive list only is useful |
| MI **Data quality** tab | Mixes real exceptions with "unmatched timetable names" — an admin cleanup list, not a management insight | Merge into Overview or drop |
| MI **Growth** tab | Duplicates SG Overview; empty until SG runs | Duplicate |
| MI **Academic**, **Attendance**, **Teaching**, **Fees** tabs | Four separate tables of "class × percentage"; management must open each to learn "what needs attention", which the Overview already summarises | Could be one exceptions-first screen |
| MI **Teachers** tab | Shows verification status, not teacher work quality | Misleading title for what it measures |
| WV **Explain exception / Flag an issue / Report missed / Confirm** (4 buttons × 4 areas per class) | Four buttons for what is effectively "ok / not ok + note" | Over-complicated |
| SG **Setup** tab | Rollout/term/rotation settings are programme-design decisions, not routine screens | Hide from normal navigation |
| SG **Assignments** tab | Manual per-class × per-area assignments although a class in-charge/timetable already exists | Should default automatically |
| SG **Support list** + **Overview** | Both are "who needs attention"; separate pages | Merge |

### 2.2 Duplicate functionality (already in the portal)
- **[FACT]** The existing portal already has: Management Dashboard (`dashboard-api`), Staff Attendance tracker (`staff-attendance.html`), Examinations Tracker/Management, Syllabus Tracker, Fee Follow-up (`class-followup.html`, `fu_*`), Payroll, Holidays, Student Management. MI re-presents slices of these as "class × %" tables instead of linking exceptions to them.
- Spoken English already has its own tracker in Syllabus (`syllabus-api/spoken-*.ts`), and SG added a *second* Spoken English concept (9 SPK competencies).
- Holistic/extracurricular grading already exists in the exam system (`holistic_parameters/marks`, §5) and SG ignores it.

### 2.3 Repeated data entry / manual teacher work
- **WV makes teachers confirm things the system already measured** (attendance marked? marks present? syllabus updated?). **[OBSERVATION]** That is manual work that adds no information when the "System check" is already shown; it should be needed only for *exceptions* (e.g., an explanation for a genuine gap).
- **SG requires every student × every competency to be tapped by a teacher** (≈ 24 per student in the baseline) — the largest new burden ([§1.3]). "Set all untouched…" lets a teacher paint one level over everything, which invites low-quality data. It also encourages un-observed ratings.
- Assignments must be created manually by Management per class × area.
- MI action form asks for **"Owner user id (number)"** — nobody knows user ids.

### 2.4 Jargon, text and clicks
- Heavy explanatory text on every tab ("not operational failures", "rule-based", "UNVERIFIED is not the same as incomplete", "no marks deadline exists…"). **[OBSERVATION]** It reads like a defensive spec, not a quick-glance dashboard.
- Terms like "snapshot", "run", "attempts", "baseline/rotation groups", "L1–L4", "supersedes" leak into UI or docs.
- Management must press **Load** after choosing a date, pick a tab, and read tables. No visual indicators beyond coloured badges; **no charts on screen** (charts exist only in the exported PPTX). No drill-down from a class row to its students or from an exception to its source page.
- **Information that should be automatic but is not:** which teacher/class has missing attendance (named teacher), overdue marks after an exam, syllabus behind the exam schedule, fee follow-up due today.
- Teachers' "ordinary" experience: WV needs 4 decisions per area; SG grids are wide tables (mobile-hostile for 5–11 competency columns) — **[OBSERVATION]** not tested with real teachers or on real phones.

### 2.5 Honest verdict
**[OBSERVATION]** The current MI/SG interface is too deep, too wordy, and too report-like. Its strongest parts are the correctness safeguards (immutability, honest "not assessed" states, holiday handling). Its weakest parts are the number of screens, the amount of manual input it asks from teachers, and the fact that it does not yet measure the things management actually wants (Part 4).

---

## PART 3 — Actual data integration

Legend: **A** = in existing portal and integrated; **B** = exists in production, **not integrated**; **C** = needs new teacher input; **D** = cannot currently be measured; **E** = simulated/mock. Production facts are from read-only queries on 2026-12-04.

### 3.1 Matrix — every MI/SG metric and report
| Metric / report | Tables & columns | Code (function) | Class | Real-data status |
|---|---|---|---|---|
| School & class attendance % | `app.attendance_records(att_date, class, session, status, student_uuid, marked_at)` ; `app.holidays`; roster via `student_enrollments` | `attendanceAnalysis` (mi-engine) in `collect()` | A | Production has 48,389 rows 2026-06-15 → 2026-12-04 (3,110 class-session slots). **Not run live with auth** |
| Sessions marked % / missing sessions | same; **expected sessions are inferred** (a class/session counts as expected if ≥ 3 days of that session exist in the prior 35 days) | `inferSessions`, `attendanceAnalysis.missing` | A (inference) | Only looks at the **selected week with a 35-day history**; **not since June** |
| "Marked late" | `attendance_records.marked_at` vs `att_date` (IST date strictly later) | `attendanceAnalysis.late` | A | **Unreliable** — see §3.2 |
| Repeated absence | `status='A'` per student ≥ N days | `attendanceAnalysis.repeated` | A | counts only (names deliberately not shown to MI) |
| Marks average / entry complete / decline | `app.exam_marks(class, student_id, bucket, subject, scored, max, absent, entered_at)` | `examAnalysis` | A | 7,284 rows, buckets FA-1/FA-2/FA-3/SA-1 (entered 2026-07-27 → 2026-12-03). "Decline" = last two buckets ordered by first entry time |
| Syllabus done % / updated this week | `syllabus_lessons`, `syllabus_lesson_progress(state, completed_on, updated_at)` | `syllabusAnalysis` | A | 2,696 lessons (incl. 130 SpokenEnglish); 1,328 progress rows; `updated_at` only from 2026-08-10; 62 rows have no `completed_on` |
| Homework coverage | `homework_entries`, `hw_timetable` | `homeworkAnalysis` | A | 6,874 entries / 654 slots. **Out of scope per your decision** |
| Fees collected/outstanding/voids | `fee_payments`, `fee_charges`, `fee_payment_allocations`, `fee_settings` | `feeAnalysis` | A | See live checklist; independent SQL expected ₹1,22,300 for 23–28 Nov |
| Follow-ups logged | `fu_contacts(contacted_on, outcome, created_by)` | count only | A | 38 rows 2026-11-21 → 2026-12-03, 6 staff; outcomes include REACHED 17, PROMISED 10, NO_ANSWER 6, REFERRED 4, REFUSED 1 |
| Teacher ↔ class/subject mapping | `class_incharge` (13), `hw_timetable.teacher_name`, `teacher_aliases`, `users` | `teacherScopes` | A | Subject mapping relies on the **homework timetable**, not the master timetable (`app.timetable` is empty) |
| Verification | `mi_verifications` | | new table (C) | 0 rows |
| Actions, runs, snapshots, findings, reports | `mi_actions`, `mi_action_history`, `mi_runs`, `mi_snapshots`, `mi_findings`, `mi_reports` | | new (C for actions) | 0 rows |
| SG library, config, assignments, cycles, tasks, results, remarks, reports | `sg_*` (10 tables) | | new (C — all teacher input) | 0 rows. **No SG data exists** |
| Annual PDF | `sgReportData` → `SGPdf` | | new | Telugu/Hindi names print `?` |
| Weekly PDF/PPTX | `mi_snapshots`, `mi_findings` | `render.ts` | | Rendering on hosted runtime **unverified** |

### 3.2 Specific data-trust problems found
1. **[FACT] `attendance_records.marked_at` is not a reliable "time entered".** For 3,110 class-session slots since June, 554 have an earliest `marked_at` whose IST date is after the attendance date, but they cluster: **316 slots share a single date (2026-11-16), 86 on 2026-08-17, 80 on 2026-10-24, 72 on 2026-08-22**. That pattern looks like bulk back-entry or an import/edit, not 554 independent late teachers. **[OBSERVATION]** My "marked late" tile therefore risks blaming teachers for bulk administrative entries. It needs the real write path (attendance-api, not in this repo checkout) checked before it is used for any judgement.
2. **[FACT] Time-of-day of first marks** (since 2026-10-01): mostly 09–11 h and 13 h IST, a few later. A time-of-day punctuality rule is *possible* but only if `marked_at` is reliable (see 1).
3. **[FACT] `app.staff_attendance` is empty (0 rows).** Staff punch data is not in that table.
4. **[FACT] Exam schedule in production is richer than I used:** `exam_plan` has **759 rows (2026-07-08 → 2027-03-16)** with named exams (Class Tests 1–6, Formative Assessment 1–4, SA-1, Summative Assessment 1–2, Revision Tests, JEE-NEET tests); `exam_schedule` has 95 rows for one bucket (2026-07-27 → 2026-08-11); `exam_locks` 30 rows. **MI reads none of these.**
5. **[FACT] Marks buckets (FA-1, FA-2, FA-3, SA-1) do not map one-to-one to `exam_plan.exam_name`** (e.g., "Formative Assessment 1"); a mapping would be needed.
6. **[FACT] Syllabus progress only has activity since 2026-08-10** (August 548, Sept 262, Oct 148, Nov 389, Dec 19 updates). There is **no per-subject planned timeline** against which "behind schedule" could be judged.
7. **[FACT] Holidays:** 20 rows (see earlier QA: full-day for all classes; 3 afternoon-only). Interpreted by `isOff`; synthetic tests passed; **live unverified**.

### 3.3 Classification
**(1) Already available and integrated:** attendance, marks, syllabus, fees, fee follow-up counts, holidays, class in-charge mapping (as above).
**(2) Available but not integrated:** `exam_plan`, `exam_schedule`, `exam_locks`; `holistic_marks` (816 rows), `holistic_parameters` (110 rows), `holistic_assignments` (0 rows); `attendance_adjustments` (123 PUNCH, 1 LEAVE, 3 STATUS), `biometric_assignments` (23), `payroll_monthly` (135 rows, 6 months; columns include `late_penalty_leave` — 38 rows > 0 — `paid_leave_used` 102 rows > 0, `unpaid_leave` 22 rows > 0); `syllabus_session_tasks` (22,202 rows; `checked`), `teacher_task_progress`, `lesson_plans`; Spoken English checklists (`syllabus_lessons.item_type='SpokenEnglish'`, 130 lessons for all 13 classes); `fu_holds`, `fu_restrictions`, `fu_settings`.
**(3) Requires new teacher input:** all SG assessment results; WV confirmations; MI actions.
**(4) Cannot currently be measured:** staff *arrival time* (no reliable source verified — see §4E); leave *advance notice* (no request/approval table exists: only `attendance_adjustments` rows of type LEAVE/STATUS, 4 rows); student *participation* in Spoken English (only teacher checklist ticks exist); assembly participation; classroom behaviour (a `holistic` parameter exists but is a score row, not an event record).
**(5) Simulated/mock:** only the local dev API (`scripts/dev-api.ts`, fixtures in `Portal/tests/helpers/`), the local QA database (`qa/02_seed_synthetic.sql`), and test fixtures. **Nothing in production MI/SG is mocked or hard-coded**, but equally **nothing has yet been shown against real data by an authenticated user**.

---

## PART 4 — Teacher performance: does MI support management's goals?

Homework is excluded from all assessments below as instructed. **[FACT]** The current MI *includes* homework (metric `homework_coverage_pct`, finding `hw_low`, WV area HOMEWORK, report slide, Settings field). That must be removed/disabled before any performance use. (It is currently used only as a class-level coverage figure, not in any ranking; there are no rankings.)

| Goal | Supported today? | What exists | Gap |
|---|---|---|---|
| **A1** Teachers enter attendance every school day | **Partially** | `att_missing` finds expected-but-unmarked sessions **within the selected week**, using inferred sessions and holiday logic | No view since June; per-class not per-teacher; no accumulated count |
| **A2** Entered on time | **Not reliably** | `attendance_marked_late` (next-day rule) | `marked_at` clusters suggest bulk back-entry (§3.2); no deadline/time-of-day rule; not yet validated |
| **A3** Missing sessions from June 2026 to date | **No** | Only 35-day history for sessions, one week for gaps | Needs a year-to-date scan over `attendance_records` since 2026-06-15 vs holidays/Sundays (data exist: 3,110 slots to compare) |
| **A4** Genuine missing vs holiday/Sunday/half-day | **Partly** | `isOff`/`isOffAllDay`: Sundays, holidays by class and session (QA-verified, incl. half-day fix D-007) | School closures other than `holidays` rows are unknown; exam days / events with shortened attendance not modelled |
| **A5** Recurring late entries / inconsistencies | **No** | none | Needs per-teacher trend once `marked_at` is trusted |
| **B1** Time from exam completion to marks entry | **No** | `exam_marks.entered_at` exists (min/max per bucket); `exam_plan.exam_date` exists | MI never joined plan dates to entry times. FA-1 entries span 2026-07-27 → 2026-12-03, i.e. the first/last entry per bucket is already wide — a per-class, per-subject delay is computable but not built |
| **B2** Delayed or missing marks by class/subject | **Partly** | `marks_missing` counts rows with no score & not absent (QA/prod expectation: 20 rows in the 2026-11-23 check) | No deadline; not tied to exam date |
| **B3** Compare exam schedule vs marks entry | **No** | — | Needs `exam_plan`/`exam_schedule` ↔ `exam_marks` mapping (bucket naming differs, §3.2) |
| **C1** Syllabus update frequency | **Partly** | `updatedThisWeek` per class | One week only; no history/frequency |
| **C2** Syllabus progressing vs exam schedule | **No** | — | No planned timeline; needs `exam_plan` + lesson sequence |
| **C3** Subjects falling behind / completed before exams | **No** | `syllabus_done_pct` is a flat completion % | Needs per-subject expected % by date |
| **D** Fee follow-up frequency/consistency/overdue | **Partly** | `fee_followups_week` (count) | No per-staff frequency, no overdue-promise list (data exists: `promised_on`, `outcome`, `created_by`); must avoid reporting burden (they are logged inside the existing Fee Follow-up module, so no extra entry needed) |
| **E1** Teacher punctuality | **Not established** | — | `staff_attendance` is empty; punches live in `attendance_adjustments`(123) / elsewhere; arrival time source **unverified** — do not infer |
| **E2** Leave planning / advance notice / recurring gaps | **No** | `payroll_monthly` has leave usage & late-penalty counts (per month) | No request date, so "advance notice" cannot be measured; recurring gaps require day-level leave data |
| **F** Spoken English participation & progress | **No** | SG has 9 SPK competencies (teacher-assessed levels); Syllabus has a spoken checklist (teachers tick planned tasks) | Neither measures *student speaking participation over time*; checklist measures teacher delivery only. No data on participation |
| **G** FLN assessment frequency / progress over time | **Designed, no data** | SG baseline → monthly → term → final with progress, regression, support rules; 42 competencies; trend per student | **0 results**; rollout 2026-12-07; workload heavy (~24 judgements/student); teacher-effort metric exists only as "assessor completion" counts (alphabetical, not a score) |

**[OBSERVATION]** Of the 7 areas A–G, MI today gives *partial week-level* answers for A, B(missing), C(update), D(count) and nothing meaningful for E and F. The WV flow measures teacher *self-confirmation*, which is not performance evidence.

---

## PART 5 — Student Growth Passport vs intended direction

| Report element | Data exists? | In SG today | Easily collected? | Suggested owner |
|---|---|---|---|---|
| Attendance | Yes (`attendance_records`) | **Not in the annual PDF** **[FACT]** (`sg-annual-pdf.js` contains no attendance, exam or extracurricular section: page 1 overview, pages 2–3 the five competency areas, page 4 learning journey + remarks) | Automatic | System |
| Telugu/English/Hindi literacy | Partially: exam marks by subject (`exam_marks`); SG competencies (no results yet) | Competencies only | SG assessments (manual) vs marks (automatic) | Class teacher / subject teacher |
| Mathematics | `exam_marks`; SG MAT 11 competencies | Competencies only | same | Maths teacher |
| Spoken English participation/progress | Checklist only (teacher side) | 9 SPK competencies | Needs observation sheet | Spoken English teacher |
| FLN development | None yet | Yes, designed | Manual (heavy) | Class teacher |
| Examination performance & improvement | Yes (`exam_marks`, 4 buckets) | **Not in SG reports** (MI has class averages and "declining students" counts) | Automatic | System |
| Creative & extracurricular | **Yes: `holistic_marks` (816 rows, classes 6–10, buckets FA-1/FA-2/SA-1) with parameters** *Assembly & Spoken Skills, Attendance & Punctuality, Discipline & Student Behavior, Extra & Co-curriculars, Handwriting & Notes, Sports & Physical Activity* | **Not used** | Already entered by existing module | Class/PET teachers |

**[FACT]** The existing exam/holistic module already captures **assembly & spoken skills, extra/co-curricular, sports/physical activity and behaviour** per student per exam bucket for **classes 6–10 only** (0 rows in `holistic_assignments`; teacher per parameter stored in `holistic_parameters.teacher_name`). **[OBSERVATION]** Before inventing new records, the first step should be to surface this existing data in the passport and extend it to the other classes.

**Proposed measures** (nothing implemented; **[RECOMMENDATION]**):
| Measure | Data exists? | Collection model | Owner |
|---|---|---|---|
| Drawing/painting, singing/music, dance, martial arts | No | **Event/participation list**: PET/activity teacher records "participants and award/level" per event or per term in one bulk screen (select class, tick participants, optional level) | PET / activity teachers |
| Sports & physical activity | Partly (`holistic` "Sports & Physical Activity") | Per-term bulk rating by PET (one row per student per term) | PET |
| Assembly participation | `holistic` "Assembly & Spoken Skills" exists for classes 6–10 | Record **only participation events** (who performed/led), not daily presence; term roll-up | Assembly in-charge |
| Classroom behaviour | `holistic` "Discipline & Student Behavior" | Exception-based notes (only record notable positive/concerning events), plus term rating | Class teacher |

**Classroom behaviour & CCTV (analysis, not a proposal to build):** **[RECOMMENDATION]** Automated CCTV scoring of students should **not** be used. Issues: (a) *privacy and consent* — minors are filmed for security, not assessment; using footage for profiling needs explicit guardian consent and is unlikely to be proportionate under India's Digital Personal Data Protection Act, 2023 (children's data, restrictions on tracking/behavioural monitoring of children); (b) *safeguarding* — creates a surveillance record about children that can leak or be misused; (c) *validity* — classroom behaviour from video is context-dependent, biased, and error-prone; (d) *practical* — storage, access control, retention and legal review are heavy. Less intrusive alternatives: teacher exception-based notes, short termly rubric (5 behaviours, 1–4), peer-/self-reflection for older classes, counsellor referrals, positive recognition events recorded by staff, parent feedback form.

---

## PART 6 — ERP design assessment

| Expectation | Current MI/SG | Assessment |
|---|---|---|
| Very few main modules | 3 new menu items (MI, WV, SG) on top of ~17 existing | **Fail** — should be 1 management view + teacher views embedded in existing modules |
| Very few navigation levels | MI: page → 11 tabs → rows. SG: page → 6 tabs → dialogs | **Fail** (2–3 levels) |
| Minimal text | Heavy notes on every tab | **Fail** |
| Clear visual indicators | Colour badges, stat tiles; **no on-screen charts** | **Partial** |
| Interactive dashboards | Week picker + tabs; no drill-down, no filters except SG overview | **Fail** |
| Useful alerts / exceptions | Overview "facts needing attention" with severity | **Partial** — class-level, no named owner |
| Automatic calculations from existing data | Attendance, marks, syllabus, fees are automatic | **Pass (for what is covered)** |
| Minimal manual entry | WV confirmations; SG ≈ 24 taps per student | **Fail** |
| Simple teacher interfaces | WV: 4 buttons × areas; SG: wide grid | **Fail/Unproven** |
| Management understands the school quickly | Must open several tabs | **Fail** |
| What happened / what needs attention / what action | Facts + suggestions + actions list exist but are separate | **Partial** |

**[OBSERVATION]** Not every measurable activity needs a module. Everything computed from existing school data should be an *indicator on a single exceptions-first management screen*; only genuinely new observations (SG, extracurricular) need input screens, and those should be bulk/periodic and owned by one role each.

---

## PART 7 — Deliverables

### 7.1 Complete inventory
See §1 (modules A–C, every tab, control and API function).

### 7.2 Page-by-page navigation map
```
Portal menu
├─ Management Intelligence (Management only)  /management-intelligence.html
│   ├─ [Week of date] [Load]
│   ├─ Overview → 5 tiles; Facts; Data-quality; Suggestions
│   ├─ Academic · Attendance · Teachers · Fees · Teaching · Growth · Data quality
│   ├─ Actions → [+ New action] dialog; [status] dialogs; [history] dialog
│   ├─ Reports → [Generate report] ; reports table (PDF/PPTX links) ; runs table
│   └─ Settings → 7 inputs ; [Save settings]
├─ Weekly Verification (teachers)  /weekly-verification.html
│   └─ per class → per area → [Confirm | Report missed | Explain | Flag issue] (note dialog)
└─ Student Growth (all with permission)  /student-growth.html
    ├─ Assess → class/area cards → grid (1-4/A per student×competency; competency info dialog; Set-all; Save)
    ├─ Overview (Management) → Class/Area filters [Apply]; tiles; 3 tables
    ├─ Support list (Management) → Passport dialog
    ├─ Assignments (Management) → Set assignment; table with [End]
    ├─ Annual reports (Management) → Class; [Preview first student] [Download class ZIP] [Class summary PDF]
    └─ Setup (Management) → schedule form [Save]; [Install starter library]; [Generate due assessment tasks]
```

### 7.3 Feature × status table
| Feature | Status |
|---|---|
| MI Overview, Academic, Attendance, Teachers, Fees, Teaching, Data quality tabs | Fully implemented; synthetic-QA verified; not live-authenticated |
| MI Growth tab | Implemented; empty (no SG data) |
| MI Actions (create, status, history) | Fully implemented; writes production on use |
| MI Reports + PDF/PPTX | Implemented; hosted-runtime rendering unverified; no schedule (cron off) |
| MI Settings | Implemented; low value |
| MI "explain formula" interaction | **Not implemented in UI** |
| Weekly Verification | Fully implemented; reviewed in QA only |
| SG Assess grid, bulk fill, save, correction history | Implemented (QA) |
| SG Overview / Support list / Passport | Implemented (QA); passport only via Support list |
| SG Assignments | Implemented; manual |
| SG Annual reports | Implemented; **Telugu/Hindi fail (D-011)**; attendance/exam sections not included |
| SG Setup, library install, task generation | Implemented; writes production |
| SG competency library browser/editor, teacher remarks UI | **API only / absent** |
| Cron automation | **Not enabled** |
| Everything in Part 4 beyond week-level attendance/marks/syllabus/fee counts | **Not built** |

### 7.4 Data-source & integration matrix
See §3.1 (per metric) and §3.3 (classification A–E).

### 7.5 Redundant / complicated / unnecessary
Settings tab; Reports runs table; Data-quality tab as separate page; Growth tab duplicate; four separate class tables; WV four-button flow; SG Setup & Assignments as everyday screens; second Spoken English concept; homework in MI (policy conflict); MI "Teachers" label; owner "user id" input; heavy explanatory text.

### 7.6 Gaps between implementation and intended requirements
1. Year-to-date missing attendance since June (A3) — not built.
2. Attendance punctuality — `marked_at` not validated; staff arrival data not established.
3. Marks-entry delay vs exam dates — data exist (`exam_plan`, `exam_schedule`, `exam_marks.entered_at`); join not built; bucket-name mapping needed.
4. Syllabus progress vs exam schedule — no planned timeline; update frequency over time not built.
5. Fee follow-up consistency/overdue by staff — data exist; not built.
6. Leave planning/advance notice — no data source.
7. Spoken English participation — no data source.
8. FLN progress — built but empty and labour-intensive.
9. Student report lacks attendance, exam performance, spoken, extracurricular (existing `holistic_*` ignored), Unicode names.
10. Homework still included.
11. Staff/teacher views not attached to named individuals except WV.

### 7.7 Teacher-facing workflow inventory
| Workflow | Where | Steps | Burden |
|---|---|---|---|
| Weekly verification | WV page | for each class/area (4 areas per in-charge): read system check, press one of 4 buttons (note for 2 of them) | up to ~4–8 decisions/week |
| Assessment entry | SG → Assess | pick class/area → tap level (or A) per student per competency → Save | ≈ 24 taps per student in baseline; monthly rotation lowers it; **no data entered yet** |
| Assessment history | SG passport | only via Management support list; **teachers cannot open a student passport from the UI** | n/a |
| Everything else | existing modules | attendance, marks, syllabus, fee follow-up — already entered elsewhere | none added |

### 7.8 Management-facing workflow inventory
| Workflow | Where | Notes |
|---|---|---|
| Weekly review | MI week picker + tabs | read-only |
| Meeting actions | MI → Actions | create/update (manual) |
| Reports | MI → Reports | view/download; generate on demand |
| SG programme control | SG → Setup, Assignments | install library, set schedule, assign assessors, generate tasks |
| SG monitoring | SG → Overview, Support list | counts, flagged students |
| Annual reports | SG → Annual reports | preview/ZIP/summary |

### 7.9 Student report workflow inventory
Management picks a class → **Preview first student** (opens one PDF) / **Download class ZIP** (one 4-page A4 per student; log row written to `sg_reports` via `sgLogReports`) / **Class summary PDF** (1 page, counts per area, flagged drops). Built entirely client-side with `pdf-lib`/`JSZip` from `sgReportData`; Latin-1 text only (non-Latin characters become `?`). **Not sent to parents.** Contains competency levels, trend and "Not assessed/Absent/Insufficient evidence" states. No attendance, exam marks, spoken participation or extracurricular sections.

### 7.10 Concise assessment — usability and complexity
**Usability [OBSERVATION]:** correctness-first but heavy: 18 views, text-dense, table-centric, minimal charts, 4-button teacher flow, ~24-tap-per-student assessments, no student list/search for passports, manual assignments. A principal cannot see "who is not doing what" on one screen, and ordinary teachers would likely find the assessment grid and WV flow burdensome.
**Architecture [FACT]:** 18 new tables, 2 Edge Functions (~1,450 lines), 3 pages (+ PDF generator), append-only immutability triggers, cron/Vault/GitHub-Actions fallback paths, 114 synthetic QA tests. **[OBSERVATION]** The engineering rigor is high relative to the product value delivered so far; the system is more complex than the questions it currently answers.

---

## Appendix — verification methods and limits
- **Code reading:** files named above. **Production:** SELECT-only queries for table row counts, column names, aggregates (no personal data).
- **Not verified:** authenticated live behaviour of any MI/SG endpoint; hosted-runtime PDF/PPTX rendering; actual semantics of `attendance_records.marked_at` (write path is in `attendance-api`, not present in this repo checkout); where staff punch data is stored; (nothing further: the PDF's section list was confirmed by reading `sg-annual-pdf.js`).
- **Not done (per instructions):** no functionality changed, no redesign, no new tables or migrations, no deployment, no production writes.
