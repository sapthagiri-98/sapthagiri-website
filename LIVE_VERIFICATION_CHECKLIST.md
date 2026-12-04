# Live Verification Checklist — Management Intelligence (MI) & Student Growth Passport (SG)

For the owner to run through the real portal. Nothing here requires sharing a password or token in chat.
Expected values were computed from production with read-only SQL on 2026-12-04 (no student names appear here).
Companion SQL: `supabase/ops/mi_sg_live_diagnostics.sql` (SELECT only; paste into the Supabase SQL editor).

## Ground rules (do not break these)
- **Safe to click (read-only):** opening any page, switching tabs, the *Week of / Load* control, *Preview first student*, *Class summary PDF*, opening a student's passport.
- **Do NOT click** (each writes production data):
  | Control | What it writes |
  |---|---|
  | MI → Reports "Generate…" (Run week) | `mi_runs`, snapshots, findings (and reports) |
  | MI → Settings "Save" | `mi_settings` |
  | MI → Actions "New action" / status change | `mi_actions`, `mi_action_history` |
  | Weekly Verification → Confirm / Missed / Explain / Issue | `mi_verifications` |
  | SG → Setup "Install library", "Generate tasks", "Save" | library, tasks, config |
  | SG → Assignments "Assign" / "End" | `sg_assignments` |
  | SG → Reports "Download class ZIP" | `sg_reports` log rows |
  | SG → Assess "Save" | `sg_results` (**permanent**, results are append-only) |
- Cron jobs are **off** (verified: 0 `mi-weekly-*` / `sg-daily-generate` jobs). Leave it so.
- If a page shows "Unable to load school data. Please check the connection or contact the administrator." that is a **connection** failure (function unreachable). Anything else is a server answer — record the exact message.
- The red `?devapi=1` banner must **never** appear on the live site.

## Accounts needed
- **A. Management** user (role `Management`; 2 exist).
- **B. Class-incharge teacher** (role `Teacher`; 13 exist, one per class).
- **C. A Teacher who is not a class in-charge** (9 exist) — optional but useful.
Permissions: none of the 26 active users has an explicit `Management Intelligence`, `Weekly Verification` or `Student Growth` permission entry, so **role defaults** apply: Management sees MI and Student Growth; teachers see Weekly Verification and Student Growth; MI is hidden from teachers (menu only — the server is the real gate, see M-5).

---
## PART 1 — Management account (A)

### M-1 Sign-in and menu
1. Sign in to the portal as Management.
2. **Expect:** menu shows *Management Intelligence* and *Student Growth*; **no** *Weekly Verification* (teacher-only). No red dev banner.

### M-2 Management Intelligence · week 23–28 Nov 2026 (independent validation)
Open *Management Intelligence*; set **Week of = 2026-11-23**, click **Load**. Header must read "Week 2026-11-23 – 2026-11-28 (Mon–Sat, IST)".

| # | Where | Expected (computed from source tables) | Diagnostic |
|---|---|---|---|
| M-2a | Overview / Attendance: school attendance | **83.5%** (1,612 P of 1,930 marks; 318 A). Previous week shown as **84.1%** (16–21 Nov: 1,957 P / 369 A). 24 Nov is a holiday: it must not count as a day with missing marks | D2 |
| M-2b | Attendance by class (P / A / %) | 1: 136/24/85.0 · 2: 74/36/67.3 · 3: 140/10/93.3 · 4: 194/16/92.4 · 5: 108/12/90.0 · 6: 90/10/90.0 · 7: 119/21/85.0 · 8: 161/19/89.4 · 9: 121/29/80.7 · 10: 144/16/90.0 · Nursery: 101/49/67.3 · LKG: 98/42/70.0 · UKG: 126/34/78.8 | D2 |
| M-2c | Attendance bands (thresholds 90 / 85 / 75) | Classes below 75% (2, Nursery, LKG) → CRITICAL; 75–85 (UKG, 9) → HIGH; below 90 but ≥ 85 (1, 7, 8) → ATTENTION; class 3, 4, 5, 6, 10 OK. (5, 6, 10 sit exactly at 90.0 — confirm they are not flagged) | D2 |
| M-2d | Fees tab: collected this week | **₹1,22,300** from 14 receipts; void receipts excluded. Only school totals, no student rows | D3 |
| M-2e | Fees tab: year to date | Collected **₹36,99,818** vs charges **₹1,09,55,447** (2026-27) | — |
| M-2f | Data quality tab | **20** mark rows with no score and not absent, listed as warnings (never as zero). 39 genuine zeros are *not* warnings | D6 |
| M-2g | Teaching tab: homework | Coverage computed from `hw_timetable` (654 rows). 344 homework entries exist in the week | D7 |
| M-2h | Growth tab | Shows "no data yet"/zero tasks — SG has no tasks (tables are empty) | D1 |
| M-2i | Every number | Click a metric row: formula, numerator/denominator and source table are shown | — |

Then load **Week of = 2026-11-30** (current, partial week). **Expect:** school attendance **87.3%** (1,685 P / 245 A, 5 days Mon–Fri), fees **₹45,700** (7 receipts). Saturday 5 Dec has no marks yet — that must show as pending/missing for the open week, not as a failure.

### M-3 Management Intelligence · read-only tabs
- **Actions:** empty list (0 actions). **Reports:** empty (and do not click the Generate button there) (no PDF/PPTX generated; bucket `mi-reports` exists, private). **Settings:** thresholds 90/85/75 shown (do not Save).
- **Teachers tab:** each class lists its in-charge. Expect 13 classes with 13 distinct in-charges. A teacher name that cannot be matched appears under "unmatched teachers" instead of being guessed.
- Run **D8** and compare class → in-charge initial.

### M-4 Student Growth as Management (read-only)
Student Growth tabs: Assess · Overview · Support list · Assignments · Annual reports · Setup.
| # | Action | Expected |
|---|---|---|
| M-4a | Setup tab | Library not installed yet, rollout date shown. **Do not click Install/Generate** |
| M-4b | Overview | All zeros / "no assessments" — nothing assessed (D1: 0 tasks, 0 results) |
| M-4c | Support list | Empty |
| M-4d | Assignments | No assignments (0); the 13 class in-charges are *not* auto-assigned |
| M-4e | Assess tab | "No assessment window is open right now" / no cycles |
| M-4f | Annual reports → pick each class → **Preview first student** or **Class summary PDF** | The student names and class sizes below; no levels (nothing assessed): an absent competency must read "Not assessed", never L1 |

### M-5 All 13 classes and real student identities (Annual reports → Class summary PDF, or Preview)
Class sizes (open 2026-27 enrolments, active students; D4). The class summary must list exactly this many students, in **roll-number order**, using real names:

| Class | Nursery | LKG | UKG | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | **Total** |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Students | 15 | 14 | 16 | 16 | 11 | 15 | 21 | 12 | 10 | 14 | 18 | 15 | 16 | **193** |

- Run **D5** in the SQL editor (it contains names — keep it private) and compare line by line.
- Known data points: Nursery has **2** and Class 7 has **1** student without an enrolment roll number (the page falls back to the student record's roll, then sorts by name). Expect these to appear last in their class if no fallback exists.
- Excluded on purpose (left/inactive in 2026-27): LKG 1, UKG 1, 1: 1, 3: 1, 4: 1, 7: 1. **None of them may appear.**
- No fake/synthetic names and no `?devapi=1` banner. If any name is unfamiliar, stop and report which class.

---
## PART 2 — Teacher accounts (B and C)

### T-1 Menu
Sign in as teacher B. **Expect:** *Weekly Verification* and *Student Growth* visible; *Management Intelligence* hidden.

### T-2 Management-only data is refused by the server (the important one)
While signed in as teacher B (or C), type the address directly: `…/management-intelligence.html`.
- **Expect:** no data. The page shows the server's refusal, whose exact text is **"Management only."**, **not** weekly metrics, fees or teacher lists. Record the exact wording.
- The same applies to every Management tab. Fees, teachers' performance and settings must never load.
- Student Growth as a teacher: the tabs *Overview, Support list, Assignments, Annual reports, Setup* must not be shown; only *Assess* (via `sgWhoAmI` `isAdmin=false`).
- Direct database access is already refused (verified live, see report §A-4): anon key on the REST API returns `42501 permission denied` for all 18 tables.

### T-3 Weekly Verification (view only)
- Teacher B (class in-charge): the page lists only **their own** class/areas (attendance, homework, marks, syllabus) for the week — never other classes. Each line shows a "System check" (e.g. data present / missing) from the same source data as M-2.
- Teacher C (no class): shows "No class or subject responsibilities are linked to your account." (if no timetable match) — must not fall back to showing everyone.
- **Do not press Confirm / Missed / Explain / Issue.** (Verification uses a Saturday window; whether it is "Open" or "Closed" depends on today's date, and both are correct.)

### T-4 Student Growth as teacher
- Teacher B and C: **"You have no open assessments right now…"** (no assignments, no cycles, no tasks exist).
- Opening a student's passport directly (not available from the UI without tasks) must be refused for classes the teacher does not assess.

---
## PART 3 — Not testable live without writing production data
These cannot be proven against live data without creating permanent student records (task rows are per student; assessment results are append-only and cannot be deleted). They stay **VERIFIED LOCALLY ONLY** until you explicitly approve a controlled run:

| Requirement | Why it is untestable now | What covers it today |
|---|---|---|
| Assessment history, corrections (`supersedes_id`) | `sg_results` is empty; entering one writes a permanent row | `sg-service.test.ts` "correcting a level adds a NEW row … history is preserved", `sg-engine.test.ts` supersede test |
| Baseline preservation | needs a BASELINE task + a later result | `sg-engine` monthly rotation/baseline test; D10 SQL for after any real run |
| Missing / absent / not-assessed handling | needs tasks | `sg-service.test.ts` "absent … never L1"; "passport distinguishes Assessed / Pending / Not assessed"; `sg-annual-pdf.test.ts` |
| Teacher can only assess own class | needs assignment + task rows | `sg-service.test.ts` scope tests |
| MI weekly run, snapshots, PDF/PPTX in storage | needs `miRunWeek` (writes) and MI_CRON_SECRET | local tests only |

**Option if you want live proof later** (needs your explicit approval first): (1) install the library, (2) assign one test class, (3) generate tasks once rollout date is reached (creates PENDING rows for that class's students), (4) save one baseline assessment and one correction, (5) run D10. These rows are permanent; do it only for a class you accept recording.

## Reporting back
For each ID return: PASS / FAIL, the number or message you saw, and a screenshot **with student names covered**. Do not send passwords, tokens or the D5 name list.
