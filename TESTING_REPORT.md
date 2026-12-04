# Testing report

Run: `cd Portal && npx vitest run` (vitest + jsdom, free). Result on the final tree: **400 passed, 2 failed (402)** in 24 files.

## The 2 failures are pre-existing
Both are in `tests/followup-checkbox-ui.test.ts` (Fee Follow-up checkbox visibility / User Management list) - an untracked test of the earlier Fee Follow-up work, unrelated to this change; not touched.

## New tests
| File | Tests | Covers |
|---|---|---|
| `sg-engine.test.ts` | 18 | levels, absent vs L1, drop flags, assignment resolution |
| `sg-service.test.ts` | 26 | authorisation matrix, tasks, history, append-only results, reports log |
| `mi-service.test.ts` | 25 | IST week/windows, thresholds, verification rules and window, action lifecycle and history, idempotent/resumable run, no duplicate reports, 13-class fixtures, unauthorised access, fee privacy |
| `mi-render.test.ts` | 9 | PDF reopens (pdf-lib), sanitising, empty data; PPTX 12-15 slides, native charts, logo, maroon, sparse skips, no empty chart; Actions-fallback handlers (analyse -> model -> render -> store, idempotent, non-System rejected, invalid payload rejected) |
| `sg-annual-pdf.test.ts` | 5 | 4-page A4, state labels, non-Latin safety, class ZIP, no send function |

Fixtures cover all 13 classes (Nursery-10) and contain **no production data**.

## Not tested (be aware)
- No real Supabase project: SQL migrations, RLS, triggers, pg_cron/pg_net, Vault and storage were **not executed**; only the in-memory double.
- No Deno run (Deno not installed): `npm:` loading in the Edge Function unverified. Node fallback tested.
- Browser pages (`management-intelligence.js`, `weekly-verification.js`, `student-growth.js`) were not exercised in a browser against a live backend.
- Generated PDFs/PPTX were validated structurally, not by eye or in PowerPoint.
- `scripts/mi-render.mjs` only syntax-checked (needs live endpoint).

## Incident note
While adding the test double, `tests/helpers/memdb.ts` was briefly overwritten, which broke `spoken-service.test.ts` (`makeDb`). Fixed: the original `makeDb` is restored byte-for-byte from git and `makeMemDb` is appended; the full suite confirms.
