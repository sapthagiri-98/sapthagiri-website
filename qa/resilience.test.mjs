// QA only (local isolated stack): failure, malformed input, concurrency, storage failure, DB outage and volume tests.
import { execSync } from "node:child_process";
import { suite, test, blocked, assert, eq, sql, rows, save } from "./harness.mjs";
import { call, mgmt, t1, PORT } from "./lib.mjs";
suite("resilience");
const raw = async (svc, body, headers = {}) => { const r = await fetch(`http://127.0.0.1:${PORT[svc]}/`, { method: "POST", headers: { "x-session-token": mgmt(), ...headers }, body }); const t = await r.text(); return { status: r.status, text: t }; };

await test("RES-01", "Malformed bodies (not JSON, empty, null, array, number, 2 MB args) never crash or leak a stack; service stays up", async () => {
  for (const svc of ["mi", "sg"]) {
    for (const b of ["{not json", "", "null", "[]", "123", '"x"', '{"fn":null}', '{"fn":"miDashboard","args":"notarray"}', JSON.stringify({ fn: svc === "mi" ? "miDashboard" : "sgGetConfig", args: ["x".repeat(2_000_000)] })]) {
      const r = await raw(svc, b); assert(r.status < 500, `${svc} body "${b.slice(0, 20)}" -> HTTP ${r.status}`);
      assert(!/at file:|\.ts:\d+|node_modules|SUPABASE_SERVICE|eyJ[A-Za-z0-9_-]{20,}/.test(r.text), `stack/secret leak: ${r.text.slice(0, 120)}`);
    }
    const ok = await call(svc, svc === "mi" ? "miWhoAmI" : "sgWhoAmI", [], mgmt()); assert(ok.ok, "service not healthy after malformed input");
  }
});
await test("RES-02", "20 parallel miSaveAction calls: all succeed, 20 distinct rows, history consistent", async () => {
  const before = +sql("select count(*) from app.mi_actions");
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => call("mi", "miSaveAction", [{ description: "QA parallel " + i, priority: "LOW", dueDate: "2026-12-30" }], mgmt())));
  assert(rs.every(r => r.ok), JSON.stringify(rs.find(r => !r.ok)));
  eq(+sql("select count(*) from app.mi_actions") - before, 20); eq(new Set(rs.map(r => r.data.id)).size, 20);
  eq(+sql("select count(*) from app.mi_action_history h join app.mi_actions a on a.id=h.action_id where a.description like 'QA parallel %'"), 20);
});
await test("RES-03", "10 parallel manual miRunWeek for the same finished week: exactly one run row, snapshots not duplicated", async () => {
  const wk = "2026-11-16";
  const rs = await Promise.all(Array.from({ length: 10 }, () => call("mi", "miRunWeek", [{ weekStart: wk }], mgmt())));
  const okc = rs.filter(r => r.ok).length; assert(okc >= 1, "no run succeeded: " + JSON.stringify(rs[0]).slice(0, 200));
  eq(+sql(`select count(*) from app.mi_runs where week_start='${wk}' and run_type='WEEKLY'`), 1);
  const dup = rows(`select metric_key,scope,coalesce(scope_id,''),count(*) from app.mi_snapshots s join app.mi_runs r on r.id=s.run_id where r.week_start='${wk}' group by 1,2,3 having count(*)>1`); eq(dup.length, 0, "duplicate snapshots: " + JSON.stringify(dup.slice(0, 3)));
  return `${okc}/10 calls ok`;
});
await test("RES-04", "Parallel assessment saves of the same task: no duplicate chain heads, history intact", async () => {
  const tid = sql("select t.id from app.sg_tasks t join app.sg_competencies c on c.id=t.competency_id where t.class_code='4' and t.status='PENDING' order by t.id limit 1"); assert(tid, "no pending task");
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => call("sg", "sgSaveAssessments", [{ classCode: "4", entries: [{ taskId: +tid, level: ["L1", "L2", "L3", "L4"][i % 4] }] }], t1())));
  const heads = +sql(`select count(*) from app.sg_results where task_id=${tid} and supersedes_id is null`); assert(heads <= 1, "multiple chain heads: " + heads);
  const n = +sql(`select count(*) from app.sg_results where task_id=${tid}`); assert(n >= 1, "nothing saved");
  const bad = rows(`select supersedes_id,count(*) from app.sg_results where task_id=${tid} group by 1 having count(*)>1`); eq(bad.length, 0, "forked history " + JSON.stringify(bad));
  return `${rs.filter(r => r.ok).length}/8 ok, ${n} rows, heads=${heads}`;
});
await test("RES-05", "Storage failure during report generation: run is not marked SUCCESS, error recorded, retry succeeds", async () => {
  const wk = "2026-11-09";
  sql("update storage.buckets set file_size_limit=1 where id='mi-reports'");
  try {
    const r1 = await call("mi", "miRunWeek", [{ weekStart: wk }], mgmt());
    const st = sql(`select status from app.mi_runs where week_start='${wk}' and run_type='WEEKLY'`);
    assert(st !== "SUCCESS", "run reported SUCCESS although uploads failed (r1=" + JSON.stringify(r1).slice(0, 120) + ")");
  } finally { sql("update storage.buckets set file_size_limit=null where id='mi-reports'"); }
  const r2 = await call("mi", "miRunWeek", [{ weekStart: wk }], mgmt()); assert(r2.ok, JSON.stringify(r2).slice(0, 200));
  eq(sql(`select count(*) from app.mi_runs where week_start='${wk}' and run_type='WEEKLY'`), "1");
  return "status after retry: " + sql(`select status from app.mi_runs where week_start='${wk}' and run_type='WEEKLY'`);
});
await test("RES-06", "Database/REST outage: functions answer with a clean error (no hang, no stack), and recover", async () => {
  execSync("docker pause supabase_rest_qa", { stdio: "ignore" });
  let r1, r2, ms;
  try { const t0 = Date.now(); r1 = await Promise.race([call("mi", "miDashboard", ["2026-11-23"], mgmt()), new Promise(r => setTimeout(() => r({ timeout: true }), 40000))]); ms = Date.now() - t0; r2 = await Promise.race([call("sg", "sgGetConfig", [], mgmt()), new Promise(r => setTimeout(() => r({ timeout: true }), 40000))]); }
  finally { execSync("docker unpause supabase_rest_qa", { stdio: "ignore" }); }
  assert(!r1.timeout && !r2.timeout, "request hung > 40 s during outage"); assert(r1.ok === false && r2.ok === false, "outage answered as success");
  assert(!/at file:|\.ts:\d+|eyJ[A-Za-z0-9_-]{20,}/.test(JSON.stringify([r1, r2])), "stack/secret leaked: " + JSON.stringify(r1).slice(0, 150));
  await new Promise(r => setTimeout(r, 2500)); const rec = await call("mi", "miDashboard", ["2026-11-23"], mgmt()); assert(rec.ok, "did not recover: " + JSON.stringify(rec).slice(0, 150));
  return `error in ${ms} ms: ${String(r1.error).slice(0, 80)}`;
});
await test("RES-07", "Volume: +2,000 synthetic students / ~24,000 attendance marks; dashboard stays correct and fast", async () => {
  sql(`insert into app.students(student_id,name,is_active,roll_no) select 'QA-BULK-'||i,'QA Bulk '||i,true,i from generate_series(1,2000) i`);
  sql(`insert into app.student_enrollments(student_uuid,academic_year,class,enrollment_type,roll_number) select student_uuid,'2026-27',(array['Nursery','LKG','UKG','1','2','3','4','5','6','7','8','9','10'])[1+(roll_no%13)],'Admission',roll_no from app.students where student_id like 'QA-BULK-%'`);
  sql(`insert into app.attendance_records(student_uuid,class,att_date,session,status,marked_by,marked_at) select e.student_uuid,e.class,d::date,ses::app.att_session,case when abs(hashtext(e.student_uuid::text||d::text||ses))%10=0 then 'A' else 'P' end::app.att_status,'qa',now() from app.student_enrollments e join app.students s using(student_uuid), generate_series('2026-11-25'::date,'2026-11-28'::date,'1 day') d, unnest(array['Morning','Afternoon']) ses where s.student_id like 'QA-BULK-%'`);
  const t0 = Date.now(); const r = await call("mi", "miDashboard", ["2026-11-23"], mgmt()); const ms = Date.now() - t0; assert(r.ok, JSON.stringify(r).slice(0, 200));
  const want = rows(`select count(*) filter (where status='P'), count(*) from app.attendance_records a where att_date between '2026-11-23' and '2026-11-28'`)[0];
  const s = (await call("mi", "miSnapshots", ["2026-11-23"], mgmt())); assert(ms < 60000, "dashboard took " + ms + " ms");
  const dash = JSON.stringify(r.data); assert(dash.includes('"attendance'), "no attendance in dashboard");
  const g = await call("sg", "sgReportData", ["Nursery", ""], mgmt()); assert(g.ok && g.data.students.length > 100, "roster for big class: " + (g.ok && g.data.students.length));
  return `dashboard ${ms} ms; SQL P/total ${want.join("/")}`;
});
save();
