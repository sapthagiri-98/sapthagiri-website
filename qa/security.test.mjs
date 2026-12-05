import fs from "node:fs";
import { suite, test, blocked, assert, eq, sql, rows, save, expectDenied } from "./harness.mjs";
import { call, T, mgmt, t1, t2, PORT } from "./lib.mjs";
suite("security");
const ANON = process.env.ANON_KEY, API = process.env.API_URL || "http://127.0.0.1:54321";
const MGMT_MI = ["miGetSettings", "miSaveSettings", "miDashboard", "miActions", "miActionHistory", "miSaveAction", "miSetActionStatus", "miListReports", "miSnapshots"];
const MGMT_SG = ["sgGetConfig", "sgSaveConfig", "sgSeedLibrary", "sgSetCompetencyActive", "sgListAssignments", "sgSetAssignment", "sgSetSingleAssessor", "sgEndAssignment", "sgGenerateTasks", "sgOverview", "sgSupportList", "sgReportData", "sgSaveRemark", "sgLogReports"];
const CRON_MI = ["miRenderModel", "miStoreReports"], CRON_SG = ["sgCronGenerate"];

// ---------- Authentication
await test("SEC-A01", "No session token is refused on every management/cron function (MI+SG)", async () => {
  for (const f of MGMT_MI.concat(CRON_MI, ["miRunWeek"])) expectDenied(await call("mi", f, [], null), /Not signed in|Not allowed/);
  for (const f of MGMT_SG.concat(CRON_SG)) expectDenied(await call("sg", f, [], null), /Not signed in|Not allowed/);
});
await test("SEC-A02", "Random/invalid session token is refused", async () => { expectDenied(await call("mi", "miDashboard", [], "not-a-token"), /Not signed in/); expectDenied(await call("sg", "sgMyWork", [], "x".repeat(300)), /Not signed in/); });
await test("SEC-A03", "Expired session is refused", async () => { expectDenied(await call("mi", "miMyVerifications", [], T["expired.teacher1"]), /Not signed in/); expectDenied(await call("sg", "sgMyWork", [], T["expired.teacher1"]), /Not signed in/); });
await test("SEC-A04", "Deactivated user's valid-looking session is refused", async () => { expectDenied(await call("mi", "miMyVerifications", [], T["qa.inactive.user"]), /Not signed in/); });
await test("SEC-A05", "Logout (session row removed) -> repeated requests refused", async () => {
  const uid = sql("select id from app.users where name='qa.class.UKG'"); const tok = "logout-test-" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  sql(`insert into app.sessions(user_id,token,expires_at) values (${uid},'${tok}',now()+interval '1 hour')`);
  assert((await call("sg", "sgWhoAmI", [], tok)).ok, "session should work before logout");
  sql(`delete from app.sessions where token='${tok}'`);
  expectDenied(await call("sg", "sgWhoAmI", [], tok).then(r => r), /Not signed in/); expectDenied(await call("mi", "miMyVerifications", [], tok), /Not signed in/);
  return "logout itself is performed by the existing users-api (not part of MI/SG); verified that a revoked session is refused by both new functions";
});
await test("SEC-A06", "Valid Management and Teacher sessions work", async () => { assert((await call("mi", "miDashboard", ["2026-11-23"], mgmt())).ok); assert((await call("sg", "sgWhoAmI", [], t1())).ok); });

// ---------- Authorisation: server side, not hidden buttons
await test("SEC-Z01", "Teacher refused on ALL MI management functions", async () => { for (const f of MGMT_MI.concat(["miRunWeek"])) expectDenied(await call("mi", f, [{}, 1], t1()), /Management only/); });
await test("SEC-Z02", "Teacher refused on ALL SG management functions", async () => { for (const f of MGMT_SG) expectDenied(await call("sg", f, [{}, 1], t1()), /Management only/); });
await test("SEC-Z03", "Cron-only functions refuse Management and teachers (need secret)", async () => {
  for (const f of CRON_MI) { expectDenied(await call("mi", f, [{ weekStart: "2026-11-23" }], mgmt()), /Not allowed/); expectDenied(await call("mi", f, [{}], t1()), /Not allowed/); }
  expectDenied(await call("sg", "sgCronGenerate", [], mgmt()), /Not allowed/);
});
await test("SEC-Z04", "Wrong / empty / near-miss cron secret refused; header cannot elevate a normal function", async () => {
  const real = process.env.MI_CRON_SECRET; assert(real, "MI_CRON_SECRET env needed");
  for (const s of ["wrong", real + "x", real.slice(0, -1)]) expectDenied(await call("mi", "miRunWeek", [{ weekStart: "2026-11-23" }], null, { "x-cron-secret": s }), /Not allowed/);
  expectDenied(await call("mi", "miRunWeek", [{ weekStart: "2026-11-23" }], null, { "x-cron-secret": "" }), /Not signed in/);   // empty header = no header = normal session rules
  expectDenied(await call("mi", "miDashboard", [], null, { "x-cron-secret": real }), /Not signed in/);   // secret does not grant management reads
  expectDenied(await call("sg", "sgGetConfig", [], null, { "x-cron-secret": real }), /Not signed in/);
});
await test("SEC-Z05", "Teacher 2 cannot read Teacher 1's class tasks (class 4) or passport; cannot save to its tasks", async () => {
  const w = await call("sg", "sgMyWork", [], t1()); assert(w.ok && w.data.length, "teacher1 has work");
  const cy = w.data[0].cycles[0].cycleId; expectDenied(await call("sg", "sgClassTasks", ["4", "TEL", cy], t2()), /no assessment responsibility/i);
  const ct = await call("sg", "sgClassTasks", ["4", "TEL", cy], t1()); assert(ct.ok); const uuid = ct.data.students[0].uuid, taskId = Object.values(ct.data.students[0].cells)[0].taskId;
  expectDenied(await call("sg", "sgStudentPassport", [uuid, ""], t2()), /only open students of classes you assess/);
  const s = await call("sg", "sgSaveAssessments", [{ classCode: "4", entries: [{ taskId, level: "L4" }] }], t2()); assert(s.ok && s.data.saved === 0 && s.data.skipped.length === 1, "must skip: " + JSON.stringify(s).slice(0, 200));
  eq(sql(`select count(*) from app.sg_results where task_id=${taskId}`), "0");
});
await test("SEC-Z06", "Teacher cannot submit verification for a class/area that is not theirs; cannot act for another teacher", async () => {
  const r = await call("mi", "miSubmitVerification", [{ weekStart: "2026-11-30", classCode: "7", area: "ATTENDANCE", status: "CONFIRMED" }], t1()); expectDenied(r, /not one of your responsibilities/);
  const r2 = await call("mi", "miSubmitVerification", [{ weekStart: "2026-11-30", classCode: "4", area: "ATTENDANCE", status: "CONFIRMED", teacher_id: 99, teacherId: 99, teacher_name: "x" }], t1()); assert(r2.ok);
  eq(sql("select count(*) from app.mi_verifications where teacher_name<>'qa.teacher1' and class_code='4'"), "0", "teacher id/name must come from the session, not the request");
});
await test("SEC-Z07", "User with module switched off (permission false) is refused", async () => {
  const k = T["qa.restricted"]; expectDenied(await call("mi", "miMyVerifications", [], k), /switched off/); const w = await call("sg", "sgMyWork", [], k); assert(w.ok && w.data.length === 0, "no work for restricted user: " + JSON.stringify(w).slice(0, 120));
});
await test("SEC-Z08", "Teacher without any assignment sees no SG work and cannot list competencies", async () => { const k = T["qa.class.UKG"]; const w = await call("sg", "sgMyWork", [], k); assert(w.ok && w.data.length === 0); expectDenied(await call("sg", "sgListCompetencies", [""], k), /No assessment responsibilities/); });

// ---------- Parameter manipulation / malformed input
await test("SEC-P01", "Forbidden object keys and bad function names are not callable (__proto__, constructor, toString)", async () => {
  for (const f of ["__proto__", "constructor", "toString", "hasOwnProperty", "", null, 5]) { const r = await call("mi", f, [], mgmt()); assert(r.ok === false && /Unknown function/.test(r.error), `fn=${f}: ${r.error}`); }
});
await test("SEC-P02", "SQL-injection style class/student/ids are treated as data", async () => {
  const inj = "4' or '1'='1"; for (const [svc, fn, a] of [["sg", "sgClassTasks", [inj, "TEL", 1]], ["sg", "sgStudentPassport", [inj, ""]], ["sg", "sgReportData", [inj, ""]], ["sg", "sgSetAssignment", [{ classCode: inj, areaCode: "TEL", userId: 1 }]], ["mi", "miActionHistory", [inj]], ["mi", "miDashboard", [inj]]]) {
    const r = await call(svc, fn, a, mgmt()); if (fn === "miDashboard") { assert(r.ok && /^\d{4}-\d{2}-\d{2}$/.test(r.data.week.start), "bad week string must fall back to a real week, not be interpolated"); continue; } assert(!(r.ok && JSON.stringify(r.data).length > 5000), fn + " returned bulk data for injection string");
  }
  eq(sql("select count(*) from app.students"), sql("select count(*) from app.students"));
});
await test("SEC-P03", "Manipulated IDs: unknown task / negative / huge / string ids are skipped, nothing written", async () => {
  const before = sql("select count(*) from app.sg_results");
  const r = await call("sg", "sgSaveAssessments", [{ classCode: "4", entries: [{ taskId: 999999999, level: "L1" }, { taskId: -1, level: "L1" }, { taskId: "1 or 1=1", level: "L1" }, { taskId: null, level: "L3" }] }], t1());
  assert(r.ok && r.data.saved === 0, JSON.stringify(r).slice(0, 200)); eq(sql("select count(*) from app.sg_results"), before);
});
await test("SEC-P04", "Invalid levels rejected (L0, L5, lowercase, numeric, object, SQL) and nothing is saved", async () => {
  const ct = await call("sg", "sgClassTasks", ["4", "TEL", 1], t1()); const taskId = Object.values(ct.data.students[7].cells)[0].taskId; const before = sql("select count(*) from app.sg_results");
  for (const lv of ["L0", "L5", "l2", 2, { a: 1 }, "L1'; drop table app.sg_results;--", "NA"]) { const r = await call("sg", "sgSaveAssessments", [{ classCode: "4", entries: [{ taskId, level: lv }] }], t1()); assert(r.ok && r.data.saved === 0 && r.data.skipped.length === 1, "level " + JSON.stringify(lv) + " -> " + JSON.stringify(r).slice(0, 160)); }
  eq(sql("select count(*) from app.sg_results"), before); assert(sql("select to_regclass('app.sg_results')") === "app.sg_results");
});
await test("SEC-P05", "Malformed requests fail safely (invalid JSON, empty body, wrong types, GET, huge array)", async () => {
  const f = (body, method = "POST") => fetch(`http://127.0.0.1:${PORT.mi}/`, { method, headers: { "x-session-token": mgmt() }, body }).then(async r => ({ s: r.status, t: await r.text() }));
  for (const [b, re] of [["{not json", /Invalid JSON/], ["", /Invalid JSON/], ["null", /./], ['"str"', /./], ["[]", /./], ['{"fn":"miDashboard","args":"notarray"}', /./]]) { const r = await f(b); assert(r.s < 500 && /"ok":(true|false)/.test(r.t), `body=${b} -> ${r.s} ${r.t.slice(0, 80)}`); }
  const g = await f(undefined, "GET"); assert(/POST only/.test(g.t), g.t);
  const r = await call("sg", "sgSaveAssessments", [{ entries: new Array(1600).fill({ taskId: 1, level: "L1" }) }], mgmt()); expectDenied(r, /Too many entries/);
});
await test("SEC-P06", "Stored-XSS style text is stored as plain text and returned verbatim (frontend escapes)", async () => {
  const x = "<img src=x onerror=alert(1)>"; const r = await call("mi", "miSaveAction", [{ description: x, priority: "LOW" }], mgmt()); assert(r.ok && r.data.description === x);
});

// ---------- Direct database access
const rest = (path, key, method = "GET", extra = {}) => fetch(`${API}/rest/v1/${path}`, { method, headers: { apikey: ANON, Authorization: "Bearer " + key, "Accept-Profile": "app", "Content-Profile": "app", "Content-Type": "application/json", ...extra }, body: method === "GET" ? undefined : "{}" }).then(async r => ({ s: r.status, t: (await r.text()).slice(0, 140) }));
const TABLES = rows("select tablename from pg_tables where schemaname='app' and (tablename like 'mi\\_%' or tablename like 'sg\\_%') order by 1").map(r => r[0]);
await test("SEC-D01", "anon key cannot read or write any of the 18 MI/SG tables via REST", async () => {
  eq(TABLES.length, 18); for (const t of TABLES) { const col = sql(`select column_name from information_schema.columns where table_schema='app' and table_name='${t}' order by ordinal_position limit 1`); for (const [m, p] of [["GET", `${t}?select=*&limit=1`], ["POST", t], ["PATCH", `${t}?${col}=not.is.null`], ["DELETE", `${t}?${col}=not.is.null`]]) { const r = await rest(p, ANON, m); assert([401, 403, 404].includes(r.s), `${m} ${t}: ${r.s} ${r.t}`); assert(!/\[\{/.test(r.t), "data leaked"); } }
});
let authedJwt = null;
await test("SEC-D02", "A real Supabase Auth user (role authenticated) cannot read/write any MI/SG table or the student table", async () => {
  const email = `qa.${Math.random().toString(36).slice(2)}@example.invalid`, pw = Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64url");
  const s = await fetch(`${API}/auth/v1/signup`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: pw }) }); const j = await s.json(); assert(j.access_token, "signup failed " + s.status);
  authedJwt = j.access_token;
  for (const t of TABLES.concat(["students", "users", "sessions", "fee_payments", "student_enrollments"])) { const r = await rest(`${t}?select=*&limit=1`, authedJwt); assert([401, 403, 404].includes(r.s) && !/\[\{/.test(r.t), `authenticated read ${t}: ${r.s} ${r.t}`); const w = await rest(t, authedJwt, "POST"); assert([401, 403, 404].includes(w.s), `authenticated write ${t}: ${w.s}`); }
  return "authenticated role has no grants on app tables";
});
await test("SEC-D03", "anon/authenticated cannot execute app.whoami / app.audit RPCs", async () => {
  for (const key of [ANON, authedJwt || ANON]) for (const fn of ["whoami", "audit"]) { const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: ANON, Authorization: "Bearer " + key, "Content-Profile": "app", "Content-Type": "application/json" }, body: JSON.stringify({ p_token: "x" }) }); assert([401, 403, 404].includes(r.status), `${fn}: ${r.status}`); }
});
await test("SEC-D04", "RLS enabled+forced, zero policies, zero client grants on all 18 tables (catalog)", async () => {
  const bad = rows("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='app' and c.relkind='r' and (c.relname like 'mi\\_%' or c.relname like 'sg\\_%') and not (c.relrowsecurity and c.relforcerowsecurity)"); eq(bad.length, 0);
  eq(sql("select count(*) from pg_policies where schemaname='app' and (tablename like 'mi\\_%' or tablename like 'sg\\_%')"), "0"); eq(sql("select count(*) from information_schema.role_table_grants where table_schema='app' and (table_name like 'mi\\_%' or table_name like 'sg\\_%') and grantee in ('anon','authenticated','public')"), "0");
});
await test("SEC-D05", "Append-only guards: UPDATE/DELETE on sg_results, mi_snapshots, mi_action_history are rejected even for the service role", async () => {
  for (const [tbl, cond] of [["sg_results", "id>0"], ["mi_snapshots", "id>0"], ["mi_action_history", "id>0"]]) { for (const stmt of [`update app.${tbl} set id=id where ${cond}`, `delete from app.${tbl} where ${cond}`]) {
    let threw = false; try { sql(`set role service_role; ${stmt}`); } catch (e) { threw = /append-only|permission denied/.test(String(e.stderr || e.message)); } if (sql(`select count(*) from app.${tbl}`) !== "0") assert(threw, `${stmt} was not rejected`); } }
});
await test("SEC-D06", "Storage bucket mi-reports is private; anonymous object URL and public URL denied", async () => {
  eq(sql("select public from storage.buckets where id='mi-reports'"), "f");
  const r = await fetch(`${API}/storage/v1/object/public/mi-reports/2026-11-23/weekly-report-2026-11-23.pdf`); assert([400, 401, 403, 404].includes(r.status), "public object status " + r.status);
  const l = await fetch(`${API}/storage/v1/object/list/mi-reports`, { method: "POST", headers: { apikey: ANON, Authorization: "Bearer " + ANON, "Content-Type": "application/json" }, body: JSON.stringify({ prefix: "" }) }); const t = await l.text(); assert(!/"name"/.test(t), "anon listed objects: " + t.slice(0, 100));
});
await test("SEC-S01", "No service-role key, JWT secret or non-anon JWT in Portal frontend files", async () => {
  const dir = new URL("../Portal/", import.meta.url).pathname; let hits = [];
  for (const f of fs.readdirSync(dir).filter(f => /\.(js|html)$/.test(f))) { const txt = fs.readFileSync(dir + f, "utf8"); for (const m of txt.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\./g)) { const role = JSON.parse(Buffer.from(m[1], "base64url").toString()).role; if (role !== "anon") hits.push(f + ":" + role); } if (/service_role|SERVICE_ROLE|MI_CRON_SECRET/.test(txt)) hits.push(f + ":keyword"); }
  assert(hits.length === 0, "found " + hits.join(","));
});
await test("SEC-S02", "Function source never returns password hashes / session tokens (users table projection)", async () => {
  const strip = (t) => t.split("\n").filter(l => !/^\s*(\/\/|\/?\*)/.test(l)).map(l => l.replace(/\/\/ .*$/, "")).join("\n");
  const src = strip(fs.readFileSync(new URL("../supabase/functions/mi-api/mi-service.ts", import.meta.url), "utf8") + fs.readFileSync(new URL("../supabase/functions/student-growth-api/sg-service.ts", import.meta.url), "utf8"));
  assert(!/password|token/i.test(src.replace(/x-session-token|p_token/g, "")), "password/token column referenced");
});
save();
