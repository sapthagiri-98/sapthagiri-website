# Development, version control and preview workflow

## Branches
| Branch | Purpose |
|---|---|
| `main` | Production. Changed only on explicit "Release this version" approval. |
| `development` | Latest integrated version. Default target of the local preview. |
| `feature/*` | One branch per task. Pushed after every completed task. |
History is never rewritten and nothing is force-pushed or deleted. Approved production versions get a release tag (`release-YYYY-MM-DD-<hash>`).

## Commands (say them in chat)
| You say | What happens |
|---|---|
| Update my local website | Preview checkout fetches and moves to the selected GitHub version; the version (hash and subject) is reported. |
| Show me the latest website / administrator view / teacher view | Double-click the desktop shortcut: opens the full portal login on port 8790. |
| Go back to the previous version | A new revert commit on the working branch (history kept), or preview an older commit/tag: launcher `-Ref <commit>`. |
| Save this version | Commit and push the task's `feature/*` branch, report the hash. |
| Release this version | Only after explicit approval: merge to `main` and deploy. Never automatic. |

## Local preview (one shortcut: "Sapthagiri - Website Preview")
The shortcut runs `Launch-Preview.ps1`, which uses a private checkout in `%LOCALAPPDATA%\SapthagiriPreview\site`
(a Git worktree of `E:\School Files\sapthagiri-website-main`, or its own clone). Your working folder and uncommitted work are never touched.
Steps: fetch, switch the private checkout to `origin/development`, install dependencies only if `package-lock.json` changed, start
`scripts/portal-preview-server.ts` on port 8790, wait for `/__health`, open Chrome at `http://localhost:8790/login.html`.
A server already showing the same commit is reused; one showing an older commit is restarted.

## Synthetic accounts (shown on the preview login page)
- Admin tab: password `admin-test`
- Staff tab: any teacher (e.g. Class Ten Teacher, Class 4 Teacher), password `teacher-test`
These exist only inside the local preview process.

## What the preview reproduces
Real `Portal/*.html` pages, real login screen, logout, role-based menu, Fee Follow-up (admin and teacher, real `followup-api` service code on 194 synthetic students).
Not reproduced: every other module's backend (attendance, homework, fees ledger, exams, payroll, timetable...). Those pages open, but their data calls return
"not available in the synthetic preview", because the preview has no synthetic data for them yet. They can be added one at a time.
## Production isolation
`config.js` is rewritten in memory so every backend URL points to the local process; no Supabase or Google Apps Script request leaves the machine
(only Google Fonts are fetched for typography). The server holds data in memory only; `/__health` reports its write count.

## Student / Parent portal

- Pages: `Portal/student.html`, `student.js`, `student.css`, `student-session.js`. Service: `supabase/functions/student-portal-api/`.
- Sign-in: the registered mobile number (`students.phone1`), one login for all active children with exactly that number (`app.parent_logins`). A missing login gets a 6-digit password by itself; Management can show, change and send it on `Portal/parent-logins.html`. School passwords are stored encrypted, a parent's own password only as a hash. Choosing an own password is optional (`FORCE_OWN_PASSWORD` in `student-service.ts` makes it compulsory). Staff and student sessions cannot be used in place of each other.
- School records are only read. Parents' messages are saved in `app.parent_feedback` and shown on `Portal/parent-feedback.html`: Management login plus the payroll password, checked on the server on every call.
- Preview: IDs and passwords are in the yellow box on the preview login page. Data: `scripts/student-synthetic.ts`. `STUDENT_NOW=2026-12-23T05:00:00Z` shows the pages as on another day.
