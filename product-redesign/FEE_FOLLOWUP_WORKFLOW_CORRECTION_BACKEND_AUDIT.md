# Fee follow-up workflow correction — backend audit (no implementation yet)

Inspected: `supabase/functions/followup-api/followup-engine.ts` (`evaluate`), `followup-service.ts`, migration `20261125_class_incharge_fee_followup.sql`, `Portal/class-followup.js` (`bucketOf`).
Nothing was changed. Findings below are what the current backend can and cannot do for the requested workflow.

## Requested model
Categories: **Need a call**, **On hold**, **Payment requirement met** (ledger only) + separate **Action pending by administration** queue (not a "resolved" state).
Teacher outcomes: **No answer**, **Payment commitment** (one date, optional amount), **Refer to administration**.
Administrator decisions: **Specify amount to be paid** (returns to Need a call) or **On hold** (review date).
Dates expiring return the student automatically; the ledger decides "met".

## Requirement by requirement
| # | Requirement | Backend today | Verdict |
|---|---|---|---|
| 1 | Three categories + admin queue | `requirement` (MET/NOT_MET/HOLD/VERIFY) and `action` are computed on every load from the ledger. A "sent to administration" queue is derivable (`lastContact.referred`). | Frontend only, but see D1/D2 below |
| 2 | No answer stays in Need a call, existing retry | `NO_ANSWER` supported; retry delay is a frontend constant `RETRY_DAYS`. | Frontend only |
| 3 | Payment commitment: ONE date | `PROMISED` requires `promised_on`; that single date already drives the wait. | Frontend only |
| 3b | Optional committed amount | **`fu_contacts` has no amount column.** Only free-text `remark`. | **Backend change** (column + service) — otherwise the amount would only be typed into the remark (unstructured, not reportable). That is a simulation, so I will not do it silently. |
| 4 | Refer to administration, with reason (wants principal / stop calling / claims paid) | `REFERRED` + `referred=true` exist. The unused text column `response` can hold a reason code. | Works without migration (reason stored in `response`) |
| 5 | Remove "Spoke to parent", "Parent refused" | Server still accepts REACHED/REFUSED/OTHER; the form just stops offering them. 35 REACHED and 1 REFUSED rows already exist and stay readable. | Frontend only; see D2 for how old rows display |
| 6 | Verbal "payment made" never marks met | True in the backend: MET comes only from ledger. (My earlier "Requirement met" teacher choice must be removed.) | Frontend only |
| 7 | Admin decision: **specify amount** → back to Need a call | Closest existing tool is an override (FOLLOW_UP + free-text `teacher_note`). **No amount field, and the ledger cannot check "amount cleared".** An override also keeps showing Call needed even if the ledger later says MET. | **Backend change** |
| 8 | Admin decision: **on hold with review date** | `fuSetHold` (date + reason) works. | Works, but see 9 |
| 9 | Admin queue must clear once admin acts and must not reappear after the hold ends | The queue is `lastContact.referred`, and **nothing records that administration has decided**. After a hold expires the old referral is still the latest contact, so the case can fall back into the admin queue instead of Need a call. | **Backend change** (decision record) |
| 10 | Promise date arrives/passes unpaid → Need a call | Engine waits through the promised day (`promised >= today`). The frontend already returns it on the date (`pr <= t`) unless the ledger says met. | Works on the date in the UI |
| 11 | Hold/review date arrives → back automatically | Engine keeps HOLD while `hold_until >= today`, i.e. returns the day AFTER the date. | **Rule decision** (D3) — one-line backend change if you want "on the date" |
| 12 | Ledger decides met | `met` = minimum paid within the review window (policy), or fully paid. | Works (but D1) |

## Proposed backend change (needs your approval; nothing is applied)
1. Migration: add `app.fu_contacts.committed_amount numeric null` (teacher's optional amount, informational only).
2. Migration: new table `app.fu_admin_decisions` (`id`, `student_uuid`, `contact_id` of the referral, `decision` = `REQUIRE_AMOUNT` | `HOLD`, `amount` null, `review_on` date null, `decided_by`, `decided_at`).
3. Service: `fuAdminDecide` (management only, audited like the other writes) and `fuLogContact` accepting `committedAmount`; `evaluate` reads the latest decision: a referral with a later decision is no longer "referred"; `REQUIRE_AMOUNT` returns Need a call with the amount shown to the teacher as an instruction and becomes MET only when allocated payments dated after the decision total at least that amount (read from the existing ledger, no payment logic changed); `HOLD` returns on the review date.
4. No change to fee calculations, allocations, receipts, authentication or permissions. Existing rows are untouched; the new columns/table start empty.

## Decisions needed
- **D1 – Met vs pending reminders.** Today a student whose minimum is met but who still owes study material/miscellaneous fees (or is in the final collection month) is shown as Need a call. A pure "Payment requirement met" category would move them out. Keep them in Need a call (current behaviour) or follow the three-category rule strictly?
- **D2 – Old contact rows** (REACHED "spoke to parent" 35, REFUSED 1, and "contacted within 30 days" states). With only three categories I propose: dated waits → On hold until the date; everything else unpaid → Need a call. This raises the Need a call count for students contacted recently without a date.
- **D3 – Return day.** Should a promise/hold date mean "back on that date" (your wording; promises already behave this way in the UI) or "back the day after"? Holds currently return the day after; switching to "on the date" is a small engine change.
- **Approval** for the backend change above (migration + Edge Function). Without it I can only build the frontend part (items 1–6, 8, 10) and the amount/decision parts would not exist.

---
## Implementation status (approved: backend additions; D1 keep pending fees in Need a call, D2 dated commitments On hold, D3 return ON the date)
Implemented on `feature/followup-workflow-correction`. **Nothing has been applied to production** (no migration, no Edge Function deploy, no frontend release).

- Migration `supabase/migrations/20261216_followup_workflow_correction.sql` (additive): `fu_contacts.committed_amount`, new `fu_admin_decisions` (RLS forced, no anon/authenticated access, sequence grant to service_role only).
- Engine `followup-engine.ts`: `classify()` returns `workflow` (CALL / HOLD / MET / ADMIN) from the ledger, the contact log and the latest administrator decision. Promise and hold dates now return the case ON the date (`>` instead of `>=`). `evaluate()` otherwise unchanged; no fee, allocation or receipt logic touched.
- Service `followup-service.ts`: `fuLogContact` accepts `committedAmount` and structured notes/reasons (stored in the existing `response` column); new management-only `fuAdminDecide` (two decisions); `fuContactHistory` also returns decisions; every row carries `workflow`; summaries add `call/hold/metLedger/adminQueue`.
- Frontend: new three-category UI + separate administration queue, teacher form (No answer / Payment commitment / Refer to administration), administrator decision dialogs. `config.js` only gains `fuAdminDecide` in the function routing list.
- Tests: `followup-workflow.test.ts` (27) + rewritten `followup-ui.test.ts` (26) + existing engine/service suites (all pass). Full suite: 524 pass, 1 pre-existing unrelated failure (`progress-report-marks`, Windows path).

### Deploy order when approved (NOT done)
1. Apply the migration. 2. Deploy `followup-api`. 3. Release the frontend. Deploying the function before the migration would break the dashboard (it reads `fu_admin_decisions`).

### Behaviour notes
- **Met** = the ledger: fully paid, or the monthly minimum paid in the review window with no priority fees (study material/miscellaneous) pending and not in the year-end collection month. Otherwise unpaid students stay in Need a call (D1).
- A student whose payment data needs checking (undated payment etc.) shows under On hold (no call yet) with the reason; there is no extra category.
- An administration "specify amount" becomes Met when allocated, non-void payments dated on/after the decision date total at least that amount (existing ledger only).
- Existing active administrator holds (7 live) show as On hold; existing overrides (2 live) keep their meaning (call, or pause). Historical contacts are unchanged: undated REACHED/REFUSED rows count as Need a call, dated ones as On hold until their date.
- Teachers see the administrator's specified amount and note (it is an instruction to relay); they still never see fee balances.

---
## Round 2 (administrator options, fee detail, overview layout) — branch `feature/followup-admin-options`
Still NOT applied/deployed. The unapplied migration was amended (nothing in production to alter): `fu_admin_decisions` gains `reason_code`, and a REQUIRE_AMOUNT decision may now carry an optional follow-up date.

- **Specify amount**: optional follow-up date (quick 1 week / 2 weeks / 1 month). With a date the case is On hold until that date, then returns to Need a call ON it; without a date the teacher is asked to call immediately. Becomes Met as soon as the ledger shows the amount paid.
- **On hold**: short reasons (Recent substantial payment, Parent will meet the principal, Family hardship or emergency, Concession or fee adjustment under review, Other) + review date (quick 1 week / 1 / 2 / 3 months) + optional note. The teacher sees "no call for now (reason). Review on D."
- **Fee detail for administrators**: new read-only `fuAdminFeeDetail` (management only): total assigned / paid / outstanding, by fee type, last payment (date, amount, category, mode), full payment history (cancelled payments shown but never counted). The old "Detailed calculation" and "Technical detail" blocks are removed. "Open in Fee Management" links to `fee-ledger-view.html?student=<id>&from=followup`; that page now opens the student directly and shows "← Back to Fee Follow-up" (read-only deep link, no fee logic changed).
- **Overview**: vertical column lines, green bar for Payment requirement met (red and green bars both show the class share), no horizontal scroll or inner scroll area (checked at 1100/1280/1440/1920 px widths).
- The local preview does not reproduce the Fee Management backend, so the "Open in Fee Management" page itself cannot load there (it needs the real fee API).
