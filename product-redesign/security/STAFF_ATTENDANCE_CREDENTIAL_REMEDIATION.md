# Security finding — hard-coded fallback credentials in `staff-attendance-api`

**Status: code change prepared, NOT deployed. Credential rotation NOT done (needs owner approval).**
No credential values appear in this document, in the repository, or in any frontend file.

## Finding
The deployed Edge Function `staff-attendance-api` reads its TeamOffice account (corp id, username, password) from
`TEAMOFFICE_CORP_ID`, `TEAMOFFICE_USERNAME`, `TEAMOFFICE_PASSWORD`, but each read has a **literal fallback value in the
source** (`const X = Deno.env.get("…") || "<literal>"`, lines 29–31 of the deployed source). Anyone who can read the
function source (Supabase dashboard users, CLI `functions download`, any copy of the code) can read a working login to the
school's biometric/attendance vendor account. Severity: **High** (live third-party credential in source). Not downgraded.

The function is **not stored in this repository** (it was fetched read-only from the project for review), so the fix is a
patch to apply to the deployed source, below.

## Prepared change (apply to the function source)
Replace the three fallback reads with required secrets that fail closed:

```ts
function need(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Missing required secret ${name}`);   // never echo values
  return v;
}
const CORP = need("TEAMOFFICE_CORP_ID");
const TUSR = need("TEAMOFFICE_USERNAME");
const TPWD = need("TEAMOFFICE_PASSWORD");
```
Optional, same deploy (needed for the new attendance-source reports): in the function's attendance upsert, run
`select set_config('app.entry_source', '<TEACHER|OFFICE_BULK|CORRECTION>', true)` in the same transaction/RPC as the write.
Until then new rows are recorded as `UNCLASSIFIED` (never mis-attributed).

## Safe order of operations (owner approval needed for steps 2–5)
1. **Confirm** the three secrets are set on the project (`supabase secrets list` shows names only). If any is missing, set them first — otherwise the patched function will refuse to run and staff attendance will stop.
2. Deploy the patched function; verify a staff-attendance page load and one biometric month fetch.
3. **Rotate** the TeamOffice password with the vendor (the old value must be treated as exposed, including in git/Supabase history), update `TEAMOFFICE_PASSWORD`, re-verify.
4. Review vendor-side login history for the exposure window.
5. Do not paste any value into tickets, chat or commits.

## Why not done here
Instruction scope: no production deploys and no credential changes without owner approval. The mi-api path is unaffected
(it only calls this function with the caller's own session token).
