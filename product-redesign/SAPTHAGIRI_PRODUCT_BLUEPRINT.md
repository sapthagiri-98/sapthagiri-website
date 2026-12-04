# Sapthagiri School ERP — Product Blueprint

Status: **DESIGN ONLY. Nothing in this folder has been implemented, deployed or applied.** No application file, migration, Edge Function, permission or production row was changed to produce it.
Companion documents (all five must be read as one set; this file is the master for decisions):
`SAPTHAGIRI_DATA_AND_METRICS_SPEC.md` · `SAPTHAGIRI_UX_DESIGN_SPEC.md` · `SAPTHAGIRI_CLICKABLE_PROTOTYPE.html` · `SAPTHAGIRI_IMPLEMENTATION_ROADMAP.md`
Evidence base: `MI_SG_COMPLETE_PRODUCT_AUDIT.md` (commit `592d10b`), re-verified where this document says so, plus read-only production queries on 2026-12-04 and the deployed source of `attendance-api` v38 and `staff-attendance-api` v40.

Labels used throughout: **[FACT]** verified in code or in a read-only query · **[ASSUMPTION]** reasonable but unverified, with a verification gate in the roadmap · **[DECISION]** a recommendation made here · **[NEW DATA]** something the system does not collect today.

---

## 1. Executive summary

[FACT] The Management Intelligence (MI), Weekly Verification (WV) and Student Growth Passport (SG) modules are three separate pages that mostly re-present data the portal already holds, and SG holds no data at all (0 rows) because it needs every assessment to be typed in. The portal's real strengths are its existing day-to-day modules (attendance, marks, syllabus, fee follow-up, biometric staff attendance, payroll). The weakness is that management cannot see *exceptions across them* in one place, and that several MI numbers (notably "marked late") are not trustworthy because of how the data is written.

[DECISION] Replace the three-page MI/WV/SG structure with **three destinations**, shown by role:

1. **Management Home** — an exceptions-first page with seven areas (Attendance, Exams & marks, Syllabus vs exams, Fee follow-up, Teachers, Spoken English & FLN, plus the home summary). Everything is computed from data that already exists or is a by-product of normal work. Click an exception → supporting records.
2. **My Work (Teacher Workspace)** — the existing teacher pages (attendance, marks, syllabus, Spoken English) stay where teachers already work, plus one quick *assessment* screen and, for the PET/activity teacher, one *bulk activity entry* screen.
3. **Student** — one profile per child combining academics, foundational skills, and creative/sports/school life, with a printable annual report.

The owner's initial order (Management Dashboard → Teacher Workspace → Student Profile) is **kept**, because it matches who needs what first; but it is not a build order — see the roadmap. The build order is *data integrity first*, because the dashboard is only as honest as its inputs.

Three things must be fixed before any new screen is trusted (details in §6): the attendance entry timestamp (`marked_at` is overwritten on every save, so "late entry" cannot be established), the exam-name ↔ marks-bucket mapping (no link exists), and the teacher ↔ class/subject source (the master timetable is empty; MI borrows the *homework* timetable).

**Homework** stays available as a portal page for teachers who want it. It is removed from every MI score, alert, report, verification item and evaluation.

## 2. What the audit claimed — and what was re-verified

| Audit claim | Re-verification result |
|---|---|
| `marked_at` is not a reliable "time entered" | [FACT] Confirmed from the deployed `attendance-api`: every save upserts on `(student_uuid, att_date, session)` and rewrites `marked_at` and `marked_by`. It is *last-save* time. Any later correction hides the first entry. |
| 554 "late" slots cluster on a few days | [FACT] 316 slots on 2026-11-16, 86 on 08-17, 80 on 10-24, 72 on 08-22 — consistent with bulk/office entry, not 554 independent late teachers. |
| `app.staff_attendance` is empty | [FACT] Confirmed. Staff punches come live from the external TeamOffice biometric cloud through `staff-attendance-api`; manual corrections live in `attendance_adjustments` (123 PUNCH, 1 LEAVE, 3 STATUS). |
| Staff late arrival cannot be measured | [FACT — corrected] It **can**, from the biometric source: `staff-attendance-api` already computes per-day `late`, `lateByMinutes`, `lateSession`, half-days and gaps from shift start + `grace_minutes`, with history-safe biometric assignments. The audit marked this "cannot currently be measured"; the correct statement is "measurable via the staff attendance API, not yet integrated into MI". |
| Fee follow-up is integrated | [FACT] `fu_contacts` (38 rows, 6 staff) with outcomes REACHED/PROMISED/NO_ANSWER/REFERRED/REFUSED. Whether a *promised date* is stored is [ASSUMPTION] → gate G4. |
| FLN programme exists | [FACT — negative] No FLN table, page or function exists in the repository or production database (only the Spoken English checklist inside the syllabus module). FLN assessment is entirely **new data**. |
| 816 holistic records for Classes 6–10 | [FACT] `holistic_marks` 816 rows, `holistic_parameters` 110 rows, `holistic_assignments` 0 rows. These are score rows per parameter, not event records. |

[FACT — security finding found during this work] The deployed `staff-attendance-api` source contains **hard-coded fallback values for the TeamOffice corporate id, username and password** (used when the environment secrets are absent). The values were displayed in this session's tool output. They are not reproduced here. This is outside the scope of this design task and was **not changed**; it is recorded as roadmap item P1-S1 (rotate the credential, remove the defaults) and needs a separate owner approval.

## 3. Product philosophy → design rules

1. **Exceptions first.** A screen opens on what needs a decision today, not on totals. A calm school shows an almost empty home page.
2. **No score, no ranking.** No teacher scores, no league tables, no composite "health index". Show counts, dates, trends and the underlying records.
3. **Never infer one thing from another.** Staff arrival is never inferred from student-attendance timestamps. Missing data is shown as *not assessed / no record*, never as a low result.
4. **Collect by exception, in bulk, once.** Defaults first ("whole class at level"), then change only the exceptions. Event-based entry (one save for a group) instead of per-child daily entry.
5. **Reuse before adding.** New tables only where no existing source can answer (§5.2). No new module: new capability appears inside the three destinations.
6. **Plain language.** "Attendance not saved" not "session coverage ratio". Telugu/Hindi/English names render correctly everywhere, including printed reports.
7. **Drill-down is the only navigation inside Management Home.** Home → area → row → supporting records. No sub-tabs.
8. **Desktop and mobile.** Same pages; tables collapse to cards; the PET and teacher screens are designed for a phone first.

## 4. Information architecture

| Destination | Users | Replaces (hidden from menu, nothing deleted) |
|---|---|---|
| **Management Home** (`/home` for Management) with area pages Attendance · Exams & marks · Syllabus · Fees · Teachers · Spoken English & FLN | Principal / management | Management Intelligence page, Weekly Verification review side, the MI "actions" tab |
| **My Work** | Teachers, class in-charges, Spoken English teacher, PET | Weekly Verification (teacher side), SG *Assess* tab; existing attendance/marks/syllabus/Spoken English pages are *linked*, not rebuilt |
| **Student** | Teachers (own class), management (all), PET (read-only) | Student Growth page (profile, annual report) |

Navigation per role: Management sees 2 items (Management Home with its areas, Student). Teachers see 2 (My Work, Student). PET sees 2 (Activity entry, Student). The existing portal menu (attendance, fees, payroll, etc.) is unchanged and remains the place for the *action* modules.

Click budgets (common workflows):

| Workflow | Clicks from login |
|---|---|
| Principal sees which classes have no attendance today | 0 (it is the home page) → 1 to see supporting records |
| Principal checks a late-marks teacher's history | 2 (card → row) |
| Teacher completes a class assessment (all at level, 2 exceptions) | 1 (open assessment) + 1 (all at level) + 2 (exceptions) + 1 (save) = 5 |
| PET records a sports-day group | 1 (open) + 1 (whole class or tick) + 1 (save) = 3–4 |
| Class in-charge reviews a student's annual report | 2 (Student → child) → 1 (open report) |

Details per screen (purpose, user, information, actions, data source, automatic vs manual) are in the UX spec §3 and in the prototype.

## 5. Capability map: retain / simplify / hide / reuse / add

### 5.1 Existing data and modules

| Area | Existing asset | Decision |
|---|---|---|
| Student attendance | `attendance_records`, `holidays`, `class_incharge`, attendance pages | **Retain** pages. **Reuse** data. **Add** `first_marked_at`, `entry_source` columns (§6 I-1). |
| Staff attendance | TeamOffice via `staff-attendance-api`, `biometric_assignments`, `attendance_adjustments`, `users` shift fields, `payroll_monthly` | **Reuse** (read-only) through the existing API's logic. |
| Exams & marks | `exam_plan` (759), `exam_schedule` (95), `exam_locks`, `exam_marks` (7,284) | **Reuse**; **add** `exam_bucket_map` (§6 I-2). |
| Syllabus | `syllabus_lessons` (target_month), `syllabus_lesson_progress`, Spoken English lessons | **Reuse**; **add** `exam_syllabus_scope` (small). |
| Fee follow-up | `fu_contacts`, `fee_*` | **Reuse**. Possibly one optional "promised date" field on the existing follow-up form (gate G4). |
| Holistic | `holistic_marks` 816, `holistic_parameters` 110 | **Retain read-only**; shown on the profile for Classes 6–10; extension to other classes via events (not scores). |
| Student Growth Passport | 42-competency library, tasks/results engine, annual PDF | **Simplify**: keep the append-only task/result engine; replace the 42-competency library with ladders for FLN and Spoken English; replace client-side PDF with a printable web report. |
| Management Intelligence | weekly runs, snapshots, findings, actions, reports | **Simplify**: keep the computation, remove homework, replace "weekly report" as the *primary* artefact with the live page; PDF/PPTX remain an optional export. Cron remains **off**. |
| Weekly Verification | per-teacher confirmation of MI findings | **Hide from menu**; fold the useful part (teacher confirms a flagged item with one tap) into My Work. |
| Homework | `homework_entries`, `hw_timetable` | **Retain as optional page**; **exclude** from all MI/SG logic. |

### 5.2 New data (the full list, deliberately short)

| New item | Why no existing source works | Who enters it | Effort |
|---|---|---|---|
| `attendance_records.first_marked_at`, `entry_source` | `marked_at` is last-save | Automatic (database trigger) | none |
| `exam_bucket_map` | No link between plan names and marks buckets | Management, once (~10 rows) | 10 min / year |
| `exam_syllabus_scope` | No statement of which lessons an exam covers except free text | HOD/management, once per term, pre-filled | ~1 h / term |
| `student_activities` (+ `activity_types`) | No event record for sports, arts, assembly | PET / activity teacher, bulk | ~3 min per event |
| Spoken English monthly class check | Only checklist ticks exist; no student participation | Spoken English teacher, 1 rating/child/month | ~3 min / class / month |
| FLN ladder assessment | No FLN data of any kind | Class teachers, defaults-then-exceptions | see UX spec workload |
| Leave notice (optional, late phase) | No request/approval record exists | Staff, one tap | seconds |

## 6. Integrity issues that come first

| # | Issue | Evidence | Resolution in the design |
|---|---|---|---|
| I-1 | **Attendance "entered at" is last-save time.** `marked_at` and `marked_by` are overwritten on each upsert; Nursery–5 are saved by one shared "Attendance Entry" account that closes at 17:00 | [FACT] `attendance-api` v38; the 316-slot cluster on 2026-11-16 | Add `first_marked_at` (set once by trigger on insert), `entry_source` (`TEACHER`, `OFFICE_BULK`, `IMPORT`, `CORRECTION`), and use the **class in-charge** as the responsible person for Nursery–5 rather than `marked_by`. Until it exists the audit reports *missing sessions* (reliable) and shows existing late entries as **"unclassified — not attributed to a teacher"**. |
| I-2 | **Exam names ≠ marks buckets** | [FACT] plan names "Formative Assessment 1…4", "Summative Assessment 1…2", "Class Test 1–6", "Revision", "JEE-NEET"; marks buckets FA-1, FA-2, FA-3, SA-1 | `exam_bucket_map`, filled once by management. [ASSUMPTION] Initial proposal: Formative Assessment *n* → FA-*n*; Summative Assessment 1 → SA-1; class tests/revision/JEE-NEET → not monitored for turnaround. Gate G2 confirms. |
| I-3 | **`exam_marks.entered_at` semantics unknown** | Same trap as I-1 is possible | Gate G1: read the marks write path before computing turnaround. If last-save, add the same first-entry column. |
| I-4 | **Teacher ↔ class/subject uses the homework timetable** (`app.timetable` is empty) | [FACT] `teacherScopes` reads `hw_timetable` names and aliases | Keep reading `hw_timetable` *as a teaching-assignment source only* until `app.timetable` is populated (roadmap P1-T1). Deactivating homework must not delete or hide this table. |
| I-5 | **Expected attendance sessions are guessed** (≥3 days of a session in the prior 35 days) | [FACT] `inferSessions` | Replace with the class calendar: session expected = class has students on roll **and** not a holiday/Sunday/closed session. Half-day holidays expect only the open session. |
| I-6 | **Telugu/Hindi print as "?" in PDFs** (D-011) | [FACT] pdf-lib standard fonts; Telugu needs shaping that the library lacks | Printable web report rendered by the browser (correct shaping, no cost). |
| I-7 | **Hard-coded TeamOffice defaults** in `staff-attendance-api` | [FACT] | Roadmap P1-S1, separate approval. |
| I-8 | **Syllabus `updated_at` exists only from 2026-08-10**; 62 progress rows have no `completed_on` | [FACT] | Metrics start at 2026-08-10; earlier progress shown as "no update history". |

## 7. Management area summaries (full formulas in the Data & Metrics Spec)

**A. Attendance.** Expected = class × session × working day. Missing = expected with no rows. Two views: *Today's exceptions* and *Academic-year audit* (15 Jun 2026 → today) by class, with repeated omissions and late entries split into genuine / bulk / unclassified once I-1 lands. Holidays, Sundays, half days and closures excluded. Responsible person = class in-charge.

**B. Exams & marks.** For each exam with a mapped bucket: turnaround = first marks entry − exam end date; completion % = students with marks ÷ students on roll, by class × subject; repeat delayers = teachers late in ≥2 of the last 3 buckets (evidence, not rank).

**C. Syllabus.** Expected % by today (from lesson `target_month` and the exam scope) vs actual % (completed lessons), per class × subject × teacher; "behind" = more than 10 points under expected; "finished before exam" = done ≥7 days before the exam. Not a flat percentage.

**D. Fee follow-up.** Contacts, by staff, promised dates, overdue promises, pending-never-contacted, and the "needs management" rule (never contacted after 14 days past due, or NO_ANSWER ×3, or REFUSED, or REFERRED).

**E. Teachers.** One responsibility table: attendance omissions, marks delays, syllabus gap, plus punctuality/leave from the biometric/payroll sources: present/absent, late arrival (only where a punch timestamp exists), planned vs unplanned leave, notice, repeated gaps. No arrival inference from student data.

**F. Spoken English.** Programme adherence (sessions taught per checklist) and participation: a monthly 4-level class speaking check (Silent · Words · Sentences · Fluent). Videos are not used.

**G. FLN.** Ladder of 5 steps per domain (reading, writing, number recognition, arithmetic, sentence formation). Baseline once for Classes 1–5; monthly check **only for children below grade level**; the rest twice a year. Avoids assessing every competency for every child.

**H. Homework.** Optional page only; excluded everywhere else.

## 8. Student Growth and Development

Three strands on one profile: **Academic** (attendance, FA/SA marks and change, Telugu/English/Hindi/Maths, Spoken English level), **Foundational** (FLN ladder levels), **Creative, sports and school life** (events from `student_activities`: drawing, painting, music, dance, martial arts, sports, assembly, others). Existing holistic records (Classes 6–10) are displayed read-only; for Classes Nursery–5 only events and FLN are used — no new daily scoring.

- **PET bulk entry:** activity · date · class · participants (whole class or ticks) · optional result/level · save once. Each participant's profile updates immediately.
- **Assembly** records actual participation roles (prayer, speech, news) only. It is not daily attendance.
- **No daily behaviour scoring.** Behaviour appears only as events (award, concern raised by a teacher) not as a number.
- **No CCTV scoring.** Reasons: children are minors; continuous scoring is intrusive and difficult to justify as necessary; consent, retention, access and accuracy issues; likely to be unreliable and disliked by staff and parents. Less intrusive alternatives that serve the same purpose: teacher-recorded events, the monthly speaking check, attendance and marks already held. If the school nevertheless wants video, take legal advice first (India's data-protection law treats children's data specially and expects verifiable parental consent) and keep it out of student scoring entirely.
- **Annual report:** built only from reliable data; anything not assessed prints "not assessed"; names print correctly in Telugu/Hindi/English; generated on screen as a printable page; **never auto-sent to parents** — the class in-charge reviews it and adds a remark.

## 9. Responsibility matrix

| Duty | Class in-charge | Subject teacher | Spoken English teacher | PET / activity teacher | Management |
|---|---|---|---|---|---|
| Daily attendance saved | **Responsible** | — | — | — | Sees exceptions |
| Marks entered after each exam | — | **Responsible** | — | — | Sees delays |
| Syllabus progress updated | — | **Responsible** | — | — | Sees gap vs expected |
| Fee follow-up contacts | Contacts own class parents | — | — | — | Handles flagged cases |
| FLN baseline / checks | **Responsible** (Classes 1–5) | Maths/Telugu teachers advise | — | — | Sees support list |
| Spoken English sessions + monthly check | — | — | **Responsible** | — | Sees adherence |
| Activity events | — | — | — | **Responsible** | — |
| Annual report review & remark | **Responsible** | — | — | — | Approves release |
| Exam bucket map / syllabus scope | — | — | — | — | **Responsible** (once per term) |
| Staff leave notice | Own | Own | Own | Own | Sees pattern |

## 10. Teacher workload estimate (new work only; existing duties unchanged)

[ASSUMPTION] Class of about 35 children; estimates are for design comparison and must be timed in a pilot.

| Task | Frequency | Time | Notes |
|---|---|---|---|
| Existing daily attendance | daily | unchanged | no change |
| FLN baseline (Classes 1–5 in-charge) | once a year | ~10 min per class (defaults then exceptions) | 5 classes |
| FLN monthly check (only below-level children, ~10–15 per class) | monthly | ~4 min per class | grade-level children twice a year, ~3 min |
| Spoken English monthly class check | monthly | ~3 min per class | SE teacher only |
| PET activity entry | per event | ~2–3 min | ~2–4 events a month |
| Leave notice | per leave | seconds | optional |
| Remark for annual report | once a year | ~1 min per child | class in-charge; can be skipped for children with no concerns |
| Marks bucket map / syllabus scope | once a term | management ~1 h | |

Total new recurring burden per class teacher: **under 10 minutes a month** plus a one-off annual report review. This is a design target to confirm in the pilot, not a measured result.

## 11. Security, privacy and permissions (design)

- Only Management sees all-class and teacher-level evidence; teachers see their own class/subject; PET sees the activity entry and read-only profiles.
- Student personal data stays in the existing database; no new external service and no recurring cost.
- Reports are not sent automatically anywhere. Release is a deliberate human action.
- Append-only histories (assessment results, activity events) keep corrections traceable.
- New tables follow the existing MI/SG pattern: RLS enabled with no policies, service-role-only, access through Edge Functions behind `app.whoami`.

## 12. What this blueprint does not claim

No metric is claimed measurable unless §6 or the Metrics Spec shows a source. The prototype uses invented data and demonstrates layout and flow only; it is not evidence that any production functionality works. Nothing here has been run against production data by an authenticated user.
