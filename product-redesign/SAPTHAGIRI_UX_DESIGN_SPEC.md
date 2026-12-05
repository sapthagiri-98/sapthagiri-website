# Sapthagiri School ERP — UX Design Specification

Design only. Decisions are those of `SAPTHAGIRI_PRODUCT_BLUEPRINT.md`; metric IDs (A1, B2, …) refer to `SAPTHAGIRI_DATA_AND_METRICS_SPEC.md`; the visual reference is `SAPTHAGIRI_CLICKABLE_PROTOTYPE.html` (invented data; open it directly in a browser; no server needed).

## 1. Principles applied to every screen

Exceptions first · plain words · drill-down instead of tabs · defaults-then-exceptions for input · not-assessed ≠ poor · no rankings · works on a phone · Telugu/Hindi/English text renders correctly · nothing is sent to parents automatically.

## 2. Navigation

| Role | Left menu (new destinations) | Notes |
|---|---|---|
| Management | **Management Home** · **Student** | Home contains six area pages reached by cards or the area list; these are views of one destination, not sub-tabs. |
| Teacher / class in-charge | **My Work** · **Student** | My Work links to the existing attendance, marks, syllabus and Spoken English pages and hosts the assessment screen. |
| Spoken English teacher | **My Work** · **Student** | |
| PET / activity teacher | **Activity entry** · **Student** (read-only) | New permission limited to these two. |

Existing portal menu items (attendance, fees, payroll, etc.) are unchanged. The old MI, Weekly Verification and Student Growth menu entries are hidden (not deleted) at cut-over so nothing is lost and rollback is a menu flag.

## 3. Screen specifications

For each: purpose · user · information shown · actions · data source · automatic vs manual · clicks for the common workflow. Screen numbers match the prototype.

### 1. Management Home
- **Purpose:** tell the principal in 10 seconds what needs a decision today.
- **User:** Management.
- **Information:** six exception cards (attendance not saved today; marks overdue; subjects behind before the next exam; fee cases for management; staff repeated gaps; foundational learners needing support), one monthly chart of missed attendance sessions, one "this week" list. Homework not shown.
- **Actions:** click a card → the area page, filtered to the exceptions.
- **Data:** A2, B2/B3, C3, D5, E5, G4 (all existing data except where the Metrics Spec marks NEW).
- **Automatic/manual:** 100% automatic.
- **Clicks:** 0 to see; 1 to open evidence.

### 2. Attendance — exceptions and year audit
- **Purpose:** find sessions with no attendance, who is responsible, and the pattern over the year.
- **User:** Management; class in-charges see own class.
- **Information:** today's exceptions table (class, session, responsible, issue); year audit by class from 15 Jun (expected, missing, genuine late, bulk/correction, coverage bar); repeated omissions; a plain list of what is *not* counted (Sundays, holidays, half days, days before a class existed).
- **Actions:** filter "only classes with issues"; click a row → supporting records (recent sessions, teacher presence from biometric, holiday check, date list).
- **Data:** A1–A7; staff presence E1 as context only.
- **Automatic/manual:** automatic. Late-entry split needs the `first_marked_at` column; before it exists, late entries show "unclassified".
- **Clicks:** 1 (Attendance) + 1 (row).

### 3. Exams and marks entry
- **Purpose:** how fast marks reach the system after each exam; who is repeatedly late.
- **User:** Management; teachers see own subjects.
- **Information:** KPIs (completeness, median turnaround, missing entirely, mapping confirmation); table class × subject × teacher with exam end, first marks, turnaround, % entered, slowest first; repeat delays as evidence; turnaround by exam.
- **Actions:** open a row → students without marks, earlier buckets' turnaround.
- **Data:** B1–B5. Mapping confirmed once on this page.
- **Automatic/manual:** automatic after the one-time mapping (~10 rows).
- **Clicks:** 1 + 1.

### 4. Syllabus against exams
- **Purpose:** is each subject where it should be before the next exam.
- **User:** Management; teachers own subjects.
- **Information:** per class × subject: expected %, actual %, gap, status (on track / slightly behind / behind), next exam; "finished before exam" and update frequency.
- **Actions:** row → expected vs actual bars, last update, lesson list.
- **Data:** C1–C5.
- **Automatic/manual:** automatic; exam scope confirmed once per term (pre-filled).
- **Clicks:** 1 + 1.

### 5. Fee follow-up
- **Purpose:** see effort and results of fee follow-up and cases needing the principal.
- **User:** Management; class in-charges own class.
- **Information:** contacts this week, overdue promises, never contacted, needs-management; case table; contacts by staff.
- **Actions:** filter; row → contact history and suggested next step.
- **Data:** D1–D5 (existing `fu_contacts`, `fee_*`). No new reporting by staff.
- **Clicks:** 1 + 1.

### 6. Teachers — responsibilities and evidence
- **Purpose:** one place for each teacher's responsibilities; punctuality and leave without ranking.
- **User:** Management only.
- **Information:** punctuality/leave table (late arrivals with minutes, unplanned absences, planned leave, notice, repeated pattern); responsibility overview mixing A4, B4, C3, F/G status as independent facts.
- **Actions:** row → explanation of how each number is derived. No export of rankings; none exist.
- **Data:** E1–E5, A4, B4, C3.
- **Rules:** late is shown only where a biometric punch exists; student-attendance timestamps are never used; "no punch" is shown as "no data", never "late".
- **Clicks:** 1 + 1.

### 7. Spoken English and FLN
- **Purpose:** is each programme running and are children moving up.
- **User:** Management; Spoken English teacher and class in-charges for own classes.
- **Information:** Spoken English sessions taught, students speaking, movement; FLN assessment status per class, at grade level, need support, progress; "who remains foundational" summary.
- **Actions:** row → list of students not speaking / below level.
- **Data:** F1–F3, G1–G4 (**NEW** data for F2 and all FLN).
- **Clicks:** 1 + 1.

### 8. Student profile and annual growth report
- **Purpose:** the whole child on one page; the basis of the annual report.
- **User:** Management (all), class teachers (own class), PET (read-only).
- **Information:** header with Telugu/Hindi/English name; Academic (monthly attendance, FA/SA by subject with trend, Spoken English level); Foundational ladder levels with date; Creative/sports/school life from events; report preview. Missing = "not assessed"/"no record".
- **Actions:** search; "Open annual report" → printable page (browser print to PDF); class in-charge adds a remark; release is a deliberate action — never automatic.
- **Data:** A7, marks, F2, G2, S1–S3.
- **Clicks:** Student → search → 1; report +1.

### 9. PET bulk activity entry
- **Purpose:** record a group event once.
- **User:** PET / activity teachers.
- **Information:** form: activity, date, class, optional result/level; student chips (whole class or tick).
- **Actions:** select whole class → untick exceptions → Save once; the confirmation lists which profiles were updated.
- **Data:** writes `student_activities` (NEW). Assembly = participation role, not attendance.
- **Clicks:** open (1) + whole class (1) + save (1) = 3.

### 10. Teacher assessment workflow
- **Purpose:** fast periodic FLN/Spoken English assessment for a class.
- **User:** class in-charge / subject / Spoken English teacher.
- **Information:** class list with a 4-step level control per child.
- **Actions:** "Set everyone to at level" → tap only the exceptions → Save. Save is blocked until every child has a level, so nothing silently counts as assessed.
- **Data:** writes existing append-only SG result rows (ladder form).
- **Clicks:** 1 + 1 + exceptions + 1 save.

## 4. Mobile behaviour

Sidebar becomes a top strip; tables scroll horizontally or collapse to stacked rows; KPI cards wrap to one column; PET chips and assessment buttons are tap-sized (≥40 px). The prototype's narrow layout (<820 px) demonstrates the strip and wrapping.

## 5. Language and content

Short sentences, school terms (class in-charge, FA, SA, period, session), no jargon like "coverage ratio" on screen. All names are stored as Unicode; on-screen text uses the browser's fonts (Telugu and Devanagari shape correctly in the prototype). Printed reports are web pages printed from the browser to PDF, which resolves defect D-011 (client-side PDF printed "?") without a new font library or cost.

## 6. Empty, error and trust states

- No data yet: "No assessment yet — start with the baseline" (never a zero).
- Source unavailable (e.g., biometric service): "Staff data unavailable right now", never "present" or "late".
- Unclassified history: a small grey label "unclassified — not counted against a teacher".
- Every number has a "how is this calculated" line that names the source table or system.

## 7. Accessibility and safety

Colour is never the only signal (labels accompany pills); contrast checked for the palette; keyboard-focusable cards and rows are a build requirement; parent-facing output is only ever produced by a person pressing print and sending it themselves.

## 8. Teacher workload (summary; full table in the Blueprint §10)

New recurring work is under 10 minutes a month per class teacher; PET about 2–3 minutes per event; management once-a-term set-up ~1 hour. These are design targets to be timed in the pilot.
