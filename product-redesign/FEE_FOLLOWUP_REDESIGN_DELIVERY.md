# Fee follow-up redesign — delivery notes (frontend only, not pushed, not deployed)

## Scope
Frontend only. No change under `supabase/`, `qa/`, `portal.js` (permissions) or `config.js`
(`git diff --stat origin/main -- supabase qa Portal/portal.js Portal/config.js` is empty).
No stored records, payment logic, auth, or notifications touched.

## Files
- `Portal/followup-presentation.js` (new, pure): maps the existing server fields to three groups.
- `Portal/class-followup.js`, `Portal/class-followup.html`: dashboard, lists, teacher log dialog, student details.
- `Portal/tests/followup-ui.test.ts`: 38 tests.
- `scripts/followup-dev-server.ts`: local harness on synthetic data (never contacts production).
- `product-redesign/screenshots/after/`: synthetic-data screenshots only. The live "before" screenshots contain student names and are NOT committed.

## Three groups
| Group | Contains | Notes |
|---|---|---|
| Call needed | action requires a call | red OVERDUE label when a promised date has passed; admin override wins over a future promise (shows "Administration has asked for a call" + promised date) |
| Waiting / On hold | future promise, planned follow-up, hold | |
| Resolved / Administrative review | requirement met, sent to administration, awaiting verification | |
Unknown combinations map to "Needs review" (shown only if >0). Groups always sum to the total.

## Teacher outcomes
Only existing outcomes are saved (REACHED, PROMISED, NO_ANSWER, REFUSED, REFERRED). "Requirement met" saves REACHED with the remark
"Parent says payment has been made." — a note only; real completion still comes from the fee ledger. No OTHER / new status.

## Tests
- `followup-ui.test.ts`: 38/38 pass (mapping matrix, future/overdue dates, override priority, holds, referrals, outcome mapping, read-only browsing, class/school totals).
- Full suite: 509 pass, 1 fail — `progress-report-marks.test.ts` (hard-coded Windows path, pre-existing, unrelated).
- Synthetic harness: 194 students, groups reconcile per class and school-wide.

## Population note (194 vs 212)
Live Overview (16 Dec) summed to 194 students; that is the baseline. The "212" figure could not be tied to any source
(likely a design placeholder or an inclusive enrolment count); a read-only attempt to explain it via SQL was not completed
(enrolment tables are not in the `public` schema). No records were changed. Live 194 was reconciled via the Overview totals, not
re-run through the new mapping against production rows.

## For a future security review (not changed here)
The teacher API payload includes parent `phone`. Left as is per instructions.
