# Testing report

Run: `cd Portal && npx vitest run` (vitest + jsdom, free). Result on the final tree: **402 passed, 2 failed (404)** in 24 files.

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

## Live QA pass against the local dev API (2026-12-04)
Environment: `scripts/dev-api.ts` (in-memory, port 8787) + `python -m http.server 8080`. Production Supabase was not touched.

Defects found and fixed:
1. SG "Generate tasks" toast showed raw JSON - now a readable sentence.
2. SG save toast omitted absent entries - now "Saved N assessment(s), M marked absent."
3. Annual PDF printed "[object Object]" for completion and support note - fixed, uses real `completion.pct` / `support.reason`.
4. Annual PDF looked up areas by name but data carries codes - fixed.
5. Competencies beyond page capacity were silently dropped - compact rows plus an explicit overflow notice.
6. Passport `assessor` was null - now the latest effective result's assessor.
7. Weekly Verification endpoints checked the wrong permission - now "Weekly Verification" (test added).
8. MI fee section reported as available when fee tables were empty - fixed.

Verified OK: MI metrics vs hand-computed fixtures, all 11 MI tabs render, Weekly Verification (note required unless CONFIRMED, scope and window enforced, upsert), teacher authorisation matrix, SG generate/save/absent/trend/regression/support list.

Residual risks: functions/migrations not deployed to real Supabase; Deno `npm:` rendering unverified; PDFs are Latin-1 only; PDF visual layout not rasterised (text verified via content streams).
