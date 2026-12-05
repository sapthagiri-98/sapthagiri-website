# Sapthagiri School ERP — Implementation Roadmap

**Not started and not approved.** Nothing below may begin until the owner explicitly approves the blueprint. Each production change (migration, deploy, permission) additionally needs its own approval, as in earlier work. Decisions: `SAPTHAGIRI_PRODUCT_BLUEPRINT.md`; metrics: `SAPTHAGIRI_DATA_AND_METRICS_SPEC.md`; screens: `SAPTHAGIRI_UX_DESIGN_SPEC.md`.

## 1. Retain / simplify / hide / reuse / add

| Action | Items |
|---|---|
| **Retain** | All existing portal modules and data; homework page (optional); holistic data; `mi_*`/`sg_*` tables (0 rows) and the append-only result engine. |
| **Simplify** | MI computation (drop homework, keep engine); SG (ladders instead of 42-competency library; printable web report instead of client PDF); WV (one-tap confirmation inside My Work). |
| **Hide from menu (not delete)** | Management Intelligence, Weekly Verification, Student Growth pages at cut-over; reversible by a menu flag. |
| **Reuse** | attendance, holidays, class in-charge, exam plan/schedule/marks, syllabus, fee follow-up, `staff-attendance-api` logic, payroll, Spoken English checklist, holistic data. |
| **Add (minimum)** | `first_marked_at` + `entry_source`; `exam_bucket_map`; `exam_syllabus_scope`; `student_activities`; `se_checks`; FLN ladders; optional `leave_notices`; a PET permission. |

## 2. Phases and dependencies

```
P0 Verify ──► P1 Integrity ──► P2 Attendance+Exams+Fees ──► P3 Syllabus+Teachers
                    │                                                │
                    └──────────► P4 Student profile + PET ──► P5 Spoken English + FLN ──► P6 Cut-over
```

| Phase | Scope | Depends on | Exit criteria |
|---|---|---|---|
| **P0 Verification gates** (read-only, ~2 days) | G1 `exam_marks.entered_at` semantics; G2 owner confirms plan→bucket mapping; G3 `target_month` coverage; G4 promised-date field in `fu_contacts`; G5 attendance cut-off times; G6 sample `staff-attendance-api` late-minute output reviewed by owner against known days; G7 teaching-assignment accuracy from `hw_timetable` vs reality | Approval of blueprint | Each gate has a written yes/no; a "no" changes the affected metric to "not available" rather than guessing |
| **P1 Integrity** | I-1 `first_marked_at`/`entry_source` migration + trigger + API tagging of source (bulk/import/correction); I-2 `exam_bucket_map`; I-3 first-entry marks column if G1 fails; I-4 keep `hw_timetable` as assignment source, plan to populate `app.timetable`; **P1-S1 rotate the TeamOffice credential and remove hard-coded fallbacks (separate approval)**; remove homework from MI engine | P0 | Triggers verified on an isolated database with synthetic data; no historical row rewritten |
| **P2 Management: attendance, exams, fees** | Management Home shell; attendance exceptions + year audit; exams & marks; fee follow-up | P1 | Numbers reconcile with independent SQL for sampled weeks; owner reviews on real data read-only |
| **P3 Management: syllabus, teachers** | expected-vs-actual using `target_month`/scope; teacher responsibility table; staff punctuality from the staff API; leave volume from payroll/adjustments | P0 G3/G6/G7, P2 | Staff late minutes match the existing staff-attendance page for sampled staff; "no punch" never shows as late |
| **P4 Student profile + PET** | Student page (reads existing data + holistic); `student_activities`; PET bulk entry; printable annual report | P1 | Telugu/Hindi/English names verified in print; report shows "not assessed" for gaps |
| **P5 Spoken English + FLN** | `se_checks`; FLN ladders on the SG engine; assessment screen; monitoring on Management | P4 | Pilot in 2 classes; time-per-class measured vs the estimate |
| **P6 Cut-over** | Role-based landing and menus; hide old MI/WV/SG; export PDF/PPTX optional; cron stays **off** unless separately approved | P2–P5 | Rollback = restore menu flag; no data removed |

P2 and P4 can run in parallel after P1; P3 and P5 follow their predecessors.

## 3. Work by layer

**Schema (all new, additive, reversible):** columns on `attendance_records`; tables `exam_bucket_map`, `exam_syllabus_scope`, `student_activities`, `activity_types`, `se_checks`, optional `leave_notices`; FLN ladders as rows in existing SG library tables. RLS enabled and forced with no policies and service-role-only grants, plus sequence grants (lesson from D-007). No destructive DDL; no backfill of historical `marked_at` beyond the stated rule.

**API (Edge Functions):** extend `mi-api` (new read endpoints per area; remove homework), `student-growth-api` (ladders, events, spoken checks, report data), add a read-only wrapper around the staff-attendance calendar logic for MI. All endpoints behind `app.whoami` with a per-role check; every fetch with the 30 s timeout adopted in D-012. Marks write path tagging `entry_source` is a change to the existing attendance function — separate approval.

**Frontend:** one Management Home page with area views (one JS module, no sub-tabs); My Work assessment and PET screens; Student page; printable report; menu role flags. Reuse the portal shell and `rpc()` routing.

**Security & permissions:** new PET permission limited to activity entry + read-only profile; teachers see only own class/subject; Management sees all; no new external services; credentials only via the environment secret store (P1-S1).

**Privacy:** no CCTV scoring; no automatic parent communication; minimal student data in exports; Telugu/Hindi names handled as Unicode end to end.

## 4. Testing plan

1. Unit tests per metric with synthetic fixtures covering holidays, half days, new sections, bulk entries, and the "not assessed" case.
2. Isolated QA database (the existing `qa/` harness pattern) before any production change; synthetic data only.
3. Reconciliation: for sampled weeks/classes compare each metric with independent SQL on production **read-only**.
4. Role tests: management/teacher/PET/anonymous access refusals for every endpoint.
5. Resilience: biometric service down, empty tables, timeout.
6. UI: Playwright on desktop and a 390 px viewport for all ten screens; print rendering of Telugu/Hindi/English names.
7. Pilot timing of teacher workload against the estimates.
8. Existing test suite must stay green (known pre-existing Windows-path failure excepted).

## 5. Rollout

Feature-flag by role. Management first, read-only, in shadow beside the existing pages for 2 weeks; compare and fix. Teacher screens piloted in 2 classes. Cut-over only with owner sign-off; hide not delete; rollback = flag. Every production migration/deploy has its own approval, report and verification, as before. No cron, no parent messages unless separately approved.

## 6. Risks

| Risk | Mitigation |
|---|---|
| A gate fails (e.g., `target_month` mostly blank) | the metric degrades to "not available"; never a default value |
| Biometric service outage | explicit "unavailable" state |
| Teacher resistance to evidence tables | no scores/rankings; each number explains itself |
| Under-estimated workload | pilot timing; reduce frequency before adding screens |
| Ladder content mismatched to curriculum | align with the state curriculum documents before launch; owner/teacher review |
| Existing history unclassifiable | shown as unclassified, never attributed |

## 7. Unresolved items for the owner (do not block approval)

Cut-off times (G5); confirmation of plan→bucket mapping (G2); whether to add the optional leave notice; who is the first PET user; whether the owner wants TeamOffice credential rotation done in P1.

## 8. Implementation status (branch `claude/redesign-implementation`; nothing deployed to production)

### Completed — built and verified locally on synthetic data (evidence: `IMPLEMENTATION_TEST_REPORT.md`)
- **P1 Integrity:** `20261206_redesign_foundation.sql` + rollback: `first_marked_at`/`entry_source` (INSERT-only trigger; history never back-filled), `first_entered_at` for marks, `exam_bucket_map`, `exam_syllabus_scope`, activity types/activities, `se_checks` (append-only, unique supersession chain), `student_report_releases`, FLN five-step ladder with per-class expected step (`sg_competency_grades.l5`, `expected_level`; result level check widened to L1–L5). Automated assertions on a disposable Postgres 16 (apply, re-apply, triggers, constraints, RLS/grants, append-only, rollback).
- **P2/P3 Management Home** (seven views) including the **exam syllabus scope** configuration (exam → class → "covers lessons up to", clearable, audited) and the **FLN ladder / expected-step** editor.
- **P4 Student + PET:** profile (three strands), A4 report (Telugu/Hindi/English verified in print), remark, deliberate release (nothing sent), PET whole-class activity entry with exceptions and duplicate protection.
- **P5 Spoken English + FLN:** class check screens (baseline defaults-then-exceptions; monthly below-level only; five steps).
- **P6 Navigation:** role-based menus; legacy MI / Weekly Verification / Student Growth hidden via `REDESIGN_HIDE_LEGACY_MENUS` (reversible). Legacy Student Growth is isolated from FLN cycles and results (regression-tested).
- **Metrics:** independent SQL reconciliation (449 comparisons: attendance, marks, syllabus, fees) — one real discrepancy found and fixed (inactive students were counted in rosters but not in fee follow-up; now excluded everywhere).
- **Security (repository side):** `supabase/functions/staff-attendance-api/index.ts` added with the hard-coded TeamOffice fallbacks removed (fails closed, a missing secret can no longer look like "no punches"); secret-scan test.
- **Tests:** unit 396 pass / 1 pre-existing failure; browser E2E 85/85; SQL reconciliation 449/449; migration assertions pass; Deno type-check passes for the three functions.

### Pending — needs production access or owner action (not done by design)
- Apply the migration, deploy `mi-api`, `student-growth-api` and `staff-attendance-api`, publish the frontend (see `DEPLOYMENT_INSTRUCTIONS_AND_VERIFICATION.md`).
- Rotate the TeamOffice credential (owner approval); confirm the three secrets exist before deploying the patched function.
- Grant the PET the "Activity Entry" permission; confirm the exam-name → marks-bucket mapping on screen once.
- Tag attendance `entry_source` at write time (a one-line `set_config` in the student attendance writer, which is not in this repository). Until then new rows are "unclassified", never mis-attributed.

### Limitations that remain (documented, not hidden)
- **FLN ladder content:** step wording and the expected step per class (1→2, 2→3, 3→4, 4→5, 5→5) are the project's own proposal, **not verified against SCERT/NIPUN or textbook documents**; the screens say so and Management can change the expected step. Class-teacher review is required before the first baseline.
- G1 (marks `entered_at` semantics: falls back to last-save, labelled approximate), G5 (cut-offs 11:00 / 15:30 IST), G6 (staff late minutes vs the existing page) and G7 (teaching assignments from `hw_timetable`) are assumptions that can only be confirmed on production data.
- Leave notices are deferred (not justified by the Blueprint's data gates); no planned/unplanned leave split is shown.
- The legacy `qa/*.test.mjs` suites need the local Supabase stack (Docker), which is unavailable in this environment; they were not re-run (the redesign has its own suites).

### Document conflicts and how they were resolved (Blueprint wins)
- FLN ladder: Blueprint "5 steps" → implemented as five steps (earlier four-level draft replaced).
- Metric spec G2 "align with SCERT/NIPUN descriptors before launch" → cannot be done without those documents; recorded as a limitation above rather than claimed.
- Spoken English adherence uses lesson progress as in the Blueprint; level scale SILENT/WORDS/SENTENCES/FLUENT.
- Fee follow-up: no new due-date field; uses existing `fu_contacts` promised dates. Staff window: 3 months.
