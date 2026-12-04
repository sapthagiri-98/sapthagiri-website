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

### Completed (built and tested locally on synthetic data)
- **P1 Integrity (code + migration):** `20261206_redesign_foundation.sql` with rollback — `first_marked_at`/`entry_source` (INSERT-only trigger; history never back-filled), `first_entered_at` for marks, `exam_bucket_map`, `exam_syllabus_scope` (table only), activity types/activities, `se_checks` (append-only, unique supersession chain), `student_report_releases`, FLN seed in existing `sg_*` tables. Verified on a disposable Postgres 16: apply, re-apply, rollback, re-apply; triggers, constraint, RLS/grants, append-only and duplicate-head rejection checked.
- **P2/P3 Management Home** (`management-home.*`, `rdHome/rdAttendance/rdMarks/rdSyllabus/rdFees/rdTeachers/rdSpokenFln/rdExamMap*`): all seven views render in a real browser; homework excluded; unavailable gates show "Not available".
- **P4 Student + PET:** `student-profile.*` (search, three-strand profile, A4 report with remark, deliberate release; verified A4 print, 1 page, Telugu names, no horizontal overflow at 390 px), PET bulk activity entry.
- **P5 Spoken English + FLN:** `my-work.*` (baseline / monthly-exceptions, Spoken English checks).
- **P6 Navigation:** role-based menu; legacy MI/WV/SG hidden via `REDESIGN_HIDE_LEGACY_MENUS` (reversible).
- Tests: 62 new unit tests; full suite 386 pass / 1 known pre-existing failure.

### Pending
- Production migration, function deploys, frontend publish, permission grant (all need owner approval) — see `DEPLOYMENT_INSTRUCTIONS_AND_VERIFICATION.md`.
- Gates still assumptions: G1 marks `entered_at` semantics (Medium reliability fallback), G5 cut-offs (11:00 / 15:30 IST), G6 staff late minutes vs existing page, G7 teaching-assignment accuracy.
- Not built: `exam_syllabus_scope` editing UI; leave notices (deferred, not justified yet); automated Playwright E2E suite (browser checks were manual via dev server); independent SQL cross-check of metrics against live-shaped data; Deno type-check.

### Blocked on owner
- Confirm plan→bucket mapping (on screen); grant PET "Activity Entry"; review FLN ladder wording; TeamOffice credential rotation and patch deploy (`security/STAFF_ATTENDANCE_CREDENTIAL_REMEDIATION.md`).

### Document conflicts and how they were resolved (Blueprint wins)
- FLN ladder: Blueprint says 5 steps, implementation uses the 4-level ladder already in the SG engine (Not yet / Learning / At grade level / Beyond); flagged for owner review.
- Spoken English adherence uses lesson progress as in the Blueprint; level scale SILENT/WORDS/SENTENCES/FLUENT.
- Fee follow-up due-date rule: no new due-date field; uses existing `fu_contacts` promised dates.
- Staff window: 3 months. Leave notices: deferred.
