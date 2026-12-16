# Fee Follow-up simplification — Stage 1 audit and Stage 2 design (for approval)

Status: **nothing implemented yet.** Frontend-only plan. No backend, database, Edge Function, push or deploy has been touched.

## 0. What was and was not inspected

| Item | Done? |
|---|---|
| Source of the Fee Follow-up page (`Portal/class-followup.js/.html`), `portal.js` menu, `config.js` function list | Yes |
| Edge Function source (`followup-api`: engine + service) and the deployed copy (v4) | Yes (read only) |
| Database: read-only aggregate counts (no names, remarks or amounts) | Yes |
| **Live application in a browser (admin desktop/mobile, teacher Santosh mobile)** | **No — blocked, see below** |
| Before screenshots of the live app | **No** (same reason) |

**Live inspection blocker.** The live site (`https://sapthagirischool.in/Portal/login.html`) answers HTTP 200 from this cloud container, and Playwright/Chromium is installed here. What is missing is a signed-in session: I have no access to your browser or its session, and no computer is attached to this session (the `E:\` folder and your browser are not reachable). I will not type or store any password. To get real live screenshots I need one of: (a) you sign in inside a browser I can drive (not possible from this container), (b) you send me screenshots of the admin desktop, admin mobile and Santosh's mobile screens, or (c) you attach your computer to this session so I can drive your signed-in browser. Until then, "before" evidence is source code plus the screenshots you already sent (Overview cards, class table).

The module is **Fee Follow-up** (`class-followup.*`), not `fee-management.*` / `fees.*` — those are the ledger/receipts screens and are out of scope and untouched.

## 1. How the system works today (audited)

**Stored data (read-only counts)**
- `fu_contacts` (teacher actions, append-only): 107 rows — outcomes REACHED 35, PROMISED 32, REFERRED 22, NO_ANSWER 17, REFUSED 1. 22 have `referred = true`. 42 carry a `promised_on` date; none is more than 60 days ahead.
- `fu_holds`: 7 active. `fu_overrides`: 2 active (both FOLLOW_UP). `class_incharge`: 13 active (one per class). `fu_restrictions`: none.
- There is no "status" column. **A student's status is recomputed on every load** by the server from the fee ledger + latest contact + hold + override + policy.

**Server output per student (two independent fields)**
- `requirement`: MET / NOT_MET / HOLD / VERIFY (is the monthly minimum paid / is it on hold / does the payment data need checking).
- `action`: NONE / FOLLOW_UP / PRIORITY_FOLLOW_UP / REVIEW_LATER / REFER_ADMIN / VERIFY.
- Plus `referred`, `lastContactOn`, `lastContactOutcome`, `promisedOn`, `holdUntil`, `reason`, and (admin only) amounts, `reasonCode`, hold/override/restriction details.

**Teacher actions** (`fuLogContact`): five choices — Spoke to parent (REACHED), Payment promised (PROMISED, date required), No answer (NO_ANSWER, auto retry in 2 days), Parent refused (REFUSED, optional "also send to administration"), Refer to administration (REFERRED). Optional note (remark). Each is a new row; nothing is overwritten.

**Follow-up dates**: `promised_on` on the latest contact. Future date ⇒ waiting; today/past with payment not received ⇒ call. The server accepts a date with *any* outcome, so "waiting until a date" is already expressible.

**Where the six dashboard groups come from today** (`bucketOf`, frontend, one function)
| Today's group | Derived from |
|---|---|
| Awaiting verification | `requirement = VERIFY` |
| On hold / no action | `requirement = HOLD`, or `action = NONE` that is not fully paid, or admin override "pause" |
| Payment requirement met | `requirement = MET` and `action = NONE` |
| Sent to administration | latest contact `referred`, action REVIEW_LATER/REFER_ADMIN, no admin override |
| Follow-up scheduled | `action = REVIEW_LATER` with a future promise, recent contact, or retry date |
| Need a call | FOLLOW_UP / PRIORITY_FOLLOW_UP / REFER_ADMIN, or a promise that is due/overdue, or no-answer retry due |

The teacher page and Class detail already use the same function, so counts agree between Overview and Class detail.

**Detail panel**: admin-only, built from the class response plus `fuContactHistory` and `fuAdminActivity`. It prints `badge`, a one-line reason, "Payment requirement", "Next action" and, inside "Detailed calculation", the raw `reasonCode` (e.g. RECENTLY_CONTACTED). That is the confusing combination you described.

**Shared vs separate**: one page/file for both roles. The server decides the role from the session: teachers get `teacherView` rows (no amounts, no phone shown), Management gets the same rows plus an `admin` object with amounts. The frontend never computes fees.

## 2. Findings that affect the design

1. **"Requirement met" cannot be recorded by a teacher without a backend change.** Payment-met is computed from the ledger, not entered. The teacher's three choices therefore have to map to *existing* contact outcomes (below). "Requirement met" will record the teacher's note ("parent says paid / paid at office") as a contact with a remark; the student only *moves* to Completed when the ledger shows the payment. I will say that in the UI rather than pretend otherwise. **Decision needed** (§6, Q1).
2. **"Completed / Processing" mixes three different things** (paid; payment data being checked; handed to administration). Merging them is fine for counts but the detail panel must keep the real state visible — planned.
3. **A "Waiting/On hold" group can hide overdue work** if an admin hold or a referral has expired in meaning. Current rules already return expired holds to a call; the new group will show the date next to every row so nothing is invisible.
4. **Possible discrepancy source for reconciliation**: students with `is_active = false` are excluded server-side (already fixed earlier for the Overview). No other discrepancy is known; I will report any found after the live check, not correct data.
5. Unmappable/unknown combinations (e.g. a future `action` value) will be shown under **"Needs review"**, flagged, not guessed.

## 3. Proposed presentation mapping (frontend only, one isolated module)

A new small file `Portal/followup-presentation.js` (pure functions, no network) wraps the existing `bucketOf` output. Stored/server values are never changed and stay visible in the detail panel.

| Group (what staff see) | Includes (existing derived key → stored meaning) |
|---|---|
| **A. Call needed** | `call` — action FOLLOW_UP/PRIORITY/REFER_ADMIN; promise date due or passed; no-answer retry due |
| **B. Waiting / On hold** | `wait` + `hold` — future promise/follow-up date; recent contact; admin hold (with "until" date); no follow-up needed yet |
| **C. Completed / Processing** | `done` (requirement met) + `verify` (awaiting verification) + `referred` (sent to administration) — shown with a sub-label so the exact state is never lost |
| Needs review (only if it ever occurs) | anything the mapper does not recognise |

Rules: a follow-up date more than a few days ahead is always **B**, never A. Group totals always equal the class total (A+B+C = students); the table shows a reconciliation check and flags any mismatch.

## 4. Proposed screens

**Admin desktop — Overview** (replaces the 6-column table)

```
Fee Follow-up                                       Updated 10:42   [Refresh]
┌──────────────┬──────────────┬──────────────┬─────────────────────┐
│ 212 Students │ 81 Call needed│ 61 Waiting/  │ 70 Completed /      │
│              │  ▲ 1 due today│    On hold    │    Processing       │
└──────────────┴──────────────┴──────────────┴─────────────────────┘
 Class     In-charge   Students  Call needed   Waiting/On hold  Completed/Processing
 Nursery   Padmaja       16      ●10 (red bar)       0               6
 LKG       Neelima       14      ●11                 1               2
 ...
 School total            212      81                 61              70   ✓ adds up
```
- Rows sorted by Call needed (highest first) with a small red bar so problem classes stand out; toggle "Class order".
- Every number is a link: click → that class's student list pre-filtered to the group (opens in the Class detail tab). Clicking a school-total number lists that group school-wide.
- Mobile: same table becomes stacked class cards (Class · In-charge, then three big tappable numbers).

**Admin student list**: three tabs A/B/C with counts; each row shows name, ID, one line "why" and the relevant date (next follow-up / last contacted / on hold until).

**Teacher (mobile first)**: header shows three numbers (Call needed / Waiting / Completed). List defaults to "Call needed". Each card: name, ID, a one-line reason, next date, two large buttons (**Log call**, **History**). Log sheet — a bottom sheet with three big choices:
1. **Call needed** — *I called / still needs a call* (optional note, optional next call date).
2. **Waiting / On hold** — pick a date (default +3 days; quick buttons "3 days / 1 week / date") + optional note.
3. **Requirement met** — note only ("Parent says paid").
No amounts, no administrator terms. "Send to administration" stays as a small checkbox under choice 1/2 so that existing referral workflow is preserved.

**Student details panel** (admin; teacher gets the same top section without sections D/E)
```
Ravi K · ID 1234 · Class 4
[ WAITING ]  Parent contacted on 1 Dec. A follow-up is planned for 20 Dec.
             No call is needed until then.
A. Current situation   Waiting / On hold   (stored state: follow-up scheduled)
B. Why                 sentence built only from recorded facts; missing = "Not recorded"
C. Contact & next step Last contacted · Remarks (latest, full history link) · Next follow-up date
                       Call needed now: No · Sent to administration: No · Verification pending: No
D. Payment summary     existing figures (admin only); "Detailed calculation" collapsed
E. Admin actions       Hold / Override / Restriction (unchanged)
F. History timeline    unchanged
```
`RECENTLY_CONTACTED` and other rule codes move to a collapsed "Technical detail (admin)" line and are never used as the explanation.

## 5. Scope, safety and tests I will do after approval

- Changes limited to `Portal/class-followup.js`, `class-followup.html` (CSS), the new `followup-presentation.js`, and tests. No change to `followup-api`, tables, `config.js` function list or permissions.
- The teacher choices call the *existing* `fuLogContact` with existing outcomes: Call needed → REACHED/NO_ANSWER (+ optional date), Waiting → REACHED with a future `promisedOn`, Requirement met → OTHER with remark, Refer → REFERRED. **No new stored values.**
- Tests: unit tests for the mapper (every combination of requirement × action × dates, incl. future-dated months ahead, overdue, verify, referred), reconciliation test (A+B+C = total per class and school), role-visibility test (teacher payload and DOM contain no amounts), Playwright mobile/desktop screenshots against a local test harness, and, once access exists, a read-only comparison of live API output before/after.
- No pushing or deploying without your explicit approval.

## 6. Questions I need answered before building

1. **"Requirement met" for teachers.** Without a backend change it can only be a note; the student stays in "Call needed/Waiting" until the ledger shows payment. Is that acceptable, or do you want a backend change later (separate approval)?
2. **Overdue-by-promise wording**: show these inside "Call needed" with a red "Overdue" tag (my recommendation), or as a separate highlighted count?
3. **Live access** for the before/after screenshots: screenshots from you, or attach your computer to the session?
