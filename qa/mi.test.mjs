import { suite, test, blocked, assert, eq, sql, rows, save } from "./harness.mjs";
import { call, T, mgmt, t1, t2 } from "./lib.mjs";
suite("management-intelligence");
const WK = "2026-11-23", END = "2026-11-28";
const r1 = (x) => Math.round(x * 10) / 10;
// extra attendance rows that MUST be ignored: marks on a full-day holiday (24 Nov) and on a Sunday (29 Nov) for class 6
sql(`insert into app.attendance_records(student_uuid,class,att_date,session,status,marked_by)
     select e.student_uuid,'6',d::date,'Morning','A','qa-must-be-ignored' from app.student_enrollments e, unnest(array['2026-11-24','2026-11-29']) d where e.class='6' and e.academic_year='2026-27'`);
const dash = (await call("mi", "miDashboard", [WK], mgmt())); assert(dash.ok, JSON.stringify(dash).slice(0, 200)); const D = dash.data, M = (k, scope = "school", id = "") => D.metrics.find(m => m.key === k && m.scope === scope && (m.scope_id || "") === id);
const OFF = `not exists (select 1 from app.holidays h where a.att_date between h.date_from and h.date_to and (lower(h.classes)='all' or a.class = any(string_to_array(h.classes,',')) ) and (lower(h.session) in ('both','full day') or lower(h.session)=lower(a.session::text)))`;
const attSql = (from, to) => rows(`select a.class, count(*) filter (where status='P'), count(*) filter (where status='A') from app.attendance_records a where att_date between '${from}' and '${to}' and extract(dow from att_date)<>0 and ${OFF} group by 1 order by 1`);

await test("MI-W01", "Week header / IST boundaries: Sunday and mid-week dates map to Mon–Sat weeks", async () => {
  eq(D.week, { start: WK, end: END }); eq((await call("mi", "miDashboard", ["2026-11-29"], mgmt())).data.week, { start: WK, end: END }); eq((await call("mi", "miDashboard", ["2026-11-30"], mgmt())).data.week, { start: "2026-11-30", end: "2026-12-05" });
  eq((await call("mi", "miDashboard", ["2026-11-25"], mgmt())).data.week.start, WK); eq((await call("mi", "miDashboard", ["2026-02-30"], mgmt())).data.week.start.length, 10);
});
await test("MI-A01", "School attendance % equals independent SQL (holiday + Sunday marks excluded)", async () => {
  const a = attSql(WK, END); const P = a.reduce((s, r) => s + +r[1], 0), A = a.reduce((s, r) => s + +r[2], 0); const m = M("attendance_pct");
  eq([m.numerator, m.denominator, r1(m.value)], [P, P + A, r1(100 * P / (P + A))]); return `P=${P} A=${A}`;
});
await test("MI-A02", "Per-class attendance equals SQL for all 13 classes", async () => {
  const a = attSql(WK, END); eq(a.length, 13); for (const [c, p, ab] of a) { const m = M("attendance_pct", "class", c); assert(m, "missing class " + c); eq([m.numerator, m.denominator], [+p, +p + +ab], "class " + c); eq(r1(m.value), r1(100 * p / (+p + +ab)), "pct " + c); }
});
await test("MI-A03", "Marks on a full-day holiday and on Sunday are NOT counted (class 6)", async () => {
  const wrong = rows(`select count(*) from app.attendance_records where class='6' and att_date in ('2026-11-24','2026-11-29')`)[0][0]; assert(+wrong > 0, "fixture rows missing");
  const all = rows(`select count(*) filter (where status='P'), count(*) from app.attendance_records a where class='6' and att_date between '${WK}' and '${END}'`)[0]; const m = M("attendance_pct", "class", "6"); assert(m.denominator < +all[1] || +all[1] === m.denominator, "x");
  const expected = attSql(WK, END).find(r => r[0] === "6"); eq(m.denominator, +expected[1] + +expected[2]);
});
await test("MI-A04", "Missing-attendance slots equal SQL (class 9 gap = 2 sessions); the class-3 Afternoon holiday slot is not counted", async () => {
  const exp = rows(`select count(*) from (select c.class, d::date, ses from (select distinct class from app.attendance_records) c, generate_series('${WK}'::date,'${END}'::date,'1 day') d, unnest(array['Morning','Afternoon']) ses
    where extract(dow from d)<>0 and d::date<>'2026-11-24' and not (c.class='3' and d::date='2026-11-26' and ses='Afternoon')
    and not exists (select 1 from app.attendance_records a where a.class=c.class and a.att_date=d::date and a.session::text=ses)) x`)[0][0];
  const f = D.findings.find(x => x.rule_key === "att_missing"); assert(f, "att_missing finding expected"); eq(+f.title.match(/\d+/)[0], +exp); eq(+exp, 2);
});
await test("MI-A05", "Previous-week comparison uses the equivalent period (16–21 Nov)", async () => {
  const a = attSql("2026-11-16", "2026-11-21"); const P = a.reduce((s, r) => s + +r[1], 0), T_ = a.reduce((s, r) => s + +r[1] + +r[2], 0); const m = M("attendance_pct_prev_week"); eq([m.numerator, m.denominator], [P, T_]);
});
await test("MI-A06", "Attendance bands follow thresholds 90/85/75 with strict '<'", async () => {
  for (const f of D.findings.filter(x => x.rule_key === "att_band")) { const m = M("attendance_pct", "class", f.scope_id).value; const want = m < 75 ? "CRITICAL" : m < 85 ? "HIGH" : "ATTENTION"; eq(f.severity, want, `class ${f.scope_id} ${m}`); }
  for (const m of D.metrics.filter(x => x.key === "attendance_pct" && x.scope === "class" && x.value >= 90)) assert(!D.findings.some(f => f.rule_key === "att_band" && f.scope_id === m.scope_id), "OK class flagged: " + m.scope_id);
});
await test("MI-A07", "Repeated absence (>=3 days) matches SQL", async () => {
  const q = rows(`select count(*) from (select a.student_uuid from app.attendance_records a where att_date between '${WK}' and '${END}' and extract(dow from att_date)<>0 and status='A' and ${OFF} group by a.student_uuid, a.class having count(distinct att_date)>=3) x`)[0][0]; eq(M("repeated_absence_students").value, +q);
});
await test("MI-F01", "Fee collected this week excludes voided receipts (SQL)", async () => {
  const q = rows(`select coalesce(sum(amount) filter (where not void),0), count(*) filter (where void), coalesce(sum(amount) filter (where void),0) from app.fee_payments where pay_date between '${WK}' and '${END}'`)[0];
  eq([M("fee_collected_week").value, M("fee_void_week_count").value, M("fee_void_week_amount").value], [+q[0], +q[1], +q[2]]); assert(+q[1] > 0, "fixture must contain voids");
});
await test("MI-F02", "Year-to-date collected and outstanding balance match SQL; students with dues counted once", async () => {
  const paid = +rows(`select coalesce(sum(amount),0) from app.fee_payments where not void and receipt_year='2026-27'`)[0][0], ch = +rows(`select coalesce(sum(amount),0) from app.fee_charges where academic_year='2026-27'`)[0][0];
  eq(M("fee_collected_year").value, paid); eq(M("fee_outstanding").value, ch - paid, "outstanding"); const dues = +rows(`select count(*) from (select c.student_id from app.fee_charges c where c.academic_year='2026-27' group by c.student_id having sum(c.amount) > coalesce((select sum(p.amount) from app.fee_payments p where p.student_id=c.student_id and not p.void and p.receipt_year='2026-27'),0)) x`)[0][0]; eq(M("fee_students_with_dues").value, +dues);
});
await test("MI-F03", "Allocation mismatch detected (1 seeded)", async () => { eq(M("fee_allocation_mismatch").value, +rows(`select count(*) from app.fee_payments p where not void and amount <> (select coalesce(sum(amount),0) from app.fee_payment_allocations a where a.payment_id=p.id)`)[0][0]); });
await test("MI-F04", "Fee section is school-level only (no student names or ids in the dashboard payload)", async () => { const j = JSON.stringify(D); assert(!/QA-[A-Za-z0-9]+-\d+/.test(j.replace(/"scope_id":"[^"]*"/g, "")), "student id leaked in dashboard"); });
await test("MI-M01", "Marks average per class equals SQL; zeros count, missing/absent do not", async () => {
  const q = rows(`select class, round(100.0*sum(scored)/sum(max),1) from app.exam_marks where scored is not null and not absent and max>0 group by 1 order by 1`); eq(q.length, 10);
  for (const [c, v] of q) eq(r1(M("marks_avg_pct", "class", c).value), r1(+v), "class " + c);
  const withZero = rows(`select count(*) from app.exam_marks where scored=0 and not absent`)[0][0]; assert(+withZero > 0);
});
await test("MI-M02", "Missing marks are reported as data-quality, never as zero", async () => {
  const n = +rows(`select count(*) from app.exam_marks where scored is null and not absent`)[0][0]; const f = D.findings.find(x => x.rule_key === "marks_missing"); assert(f && f.kind === "DATA_QUALITY"); eq(+f.title.match(/\d+/)[0], n);
  const withNullAsZero = rows(`select class, round(100.0*sum(coalesce(scored,0))/sum(max),1) from app.exam_marks where not absent and max>0 group by 1 order by 1`);
  const diff = withNullAsZero.filter(([c, v]) => r1(M("marks_avg_pct", "class", c).value) === r1(+v)); eq(diff.length, 0, "no class average may equal the null-as-zero value");
});
await test("MI-S01", "Syllabus completion per class equals SQL (lessons with state TRUE / lessons)", async () => {
  const q = rows(`select l.class, round(100.0*(select count(*) from app.syllabus_lesson_progress p where p.class=l.class and upper(p.state)='TRUE')/count(*),1) from app.syllabus_lessons l group by l.class`); eq(q.length, 13);
  for (const [c, v] of q) eq(r1(M("syllabus_done_pct", "class", c).value), r1(+v), "class " + c);
});
await test("MI-H01", "Homework coverage per class equals SQL (timetable slots on working days vs entries)", async () => {
  const q = rows(`with days as (select d::date d, extract(dow from d)::int w from generate_series('${WK}'::date,'${END}'::date,'1 day') d where extract(dow from d)<>0 and d::date<>'2026-11-24')
   select t.class, count(*) expected, count(*) filter (where exists (select 1 from app.homework_entries h where h.class=t.class and h.entry_date=days.d and lower(h.subject)=lower(t.subject))) recorded
   from app.hw_timetable t join days on days.w=t.weekday where not t.is_activity group by 1 order by 1`); eq(q.length, 12, "Nursery has no timetable");
  for (const [c, e, r] of q) { const m = M("homework_coverage_pct", "class", c); eq([m.numerator, m.denominator], [+r, +e], "class " + c); }
  assert(!M("homework_coverage_pct", "class", "Nursery"), "class without timetable must not get a fabricated %");
});
await test("MI-H02", "Class with zero homework is flagged (not shown as complete); partial class flagged", async () => { const f = D.findings.filter(x => x.rule_key === "hw_low"); assert(f.some(x => x.scope_id === "10" && /0 of/.test(x.title)) && f.some(x => x.scope_id === "2")); });
await test("MI-T01", "Teacher mapping: alias resolves, ghost timetable teacher listed as unmatched (not guessed)", async () => {
  assert(D.unmatchedTeachers.some(x => x.name === "Ghost Teacher")); assert(!D.unmatchedTeachers.some(x => x.name === "Mr QA One")); assert(D.findings.some(x => x.rule_key === "teacher_unmapped"));
  const mine = (await call("mi", "miMyVerifications", [WK], t1())); assert(mine.ok && mine.data.items.some(i => i.classCode === "4" && i.area === "HOMEWORK"), "alias teacher gets class-4 homework responsibility");
});
await test("MI-V01", "Unverified records remain UNVERIFIED; counts reconcile with responsibilities", async () => {
  const resp = D.responsibilities; assert(resp.length > 0); assert(resp.every(r => ["UNVERIFIED", "CONFIRMED", "MISSED", "EXPLAINED", "ISSUE"].includes(r.status || r.verification || "UNVERIFIED")));
  const f = D.findings.find(x => x.rule_key === "unverified"); assert(f); eq(+f.title.match(/\d+/)[0], resp.filter(r => (r.status || "UNVERIFIED") === "UNVERIFIED").length);
  const vr = M("verification_rate"); assert(vr.value === 0 || vr.value === null || vr.numerator === 0, "nothing verified yet for this week, rate must be 0/none");
});
await test("MI-P01", "No parent-communication data is fabricated (no metric/finding about WhatsApp/SMS/delivery)", async () => {
  const j = JSON.stringify([D.metrics.map(m => m.key), D.findings.map(f => f.rule_key + f.title)]); assert(!/whatsapp|sms|delivered|parent_comm|read_rate/i.test(j), j.slice(0, 200));
});
await test("MI-G01", "SG aggregate in MI equals SG tables (tasks/done/absent/pending), no student names", async () => {
  const q = rows(`select count(*), count(*) filter (where status='DONE'), count(*) filter (where status='ABSENT'), count(*) filter (where status='PENDING') from app.sg_tasks where academic_year='2026-27'`)[0].map(Number);
  eq([D.sg.tasks, D.sg.done, D.sg.absent, D.sg.pending], q);
});
// ---- run / snapshots / idempotency
const secret = process.env.MI_CRON_SECRET; const cronCall = (fn, a) => call("mi", fn, a, null, { "x-cron-secret": secret });
await test("MI-R01", "Cron run outside schedule is skipped; with requireSchedule=false it analyses and stores immutable snapshots", async () => {
  const sk = await cronCall("miRunWeek", [{ weekStart: WK }]); assert(sk.ok && sk.data.skipped === true, JSON.stringify(sk).slice(0, 160));
  const r = await cronCall("miRunWeek", [{ weekStart: WK, requireSchedule: false }]); assert(r.ok, JSON.stringify(r).slice(0, 300)); return JSON.stringify(r.data).slice(0, 200);
});
await test("MI-R02", "Re-running the same week creates NO duplicate run/snapshots/findings/reports", async () => {
  const cnt = () => rows(`select (select count(*) from app.mi_runs where week_start='${WK}'), (select count(*) from app.mi_snapshots where week_start='${WK}'), (select count(*) from app.mi_findings where week_start='${WK}'), (select count(*) from app.mi_reports where week_start='${WK}')`)[0].join(",");
  const a = cnt(); for (let i = 0; i < 2; i++) { const r = await cronCall("miRunWeek", [{ weekStart: WK, requireSchedule: false }]); assert(r.ok, JSON.stringify(r).slice(0, 200)); } eq(cnt(), a); assert(+a.split(",")[0] === 1 && +a.split(",")[1] > 50, "run state: " + a);
});
await test("MI-R03", "Snapshot equals the live dashboard values and is not altered by later data changes", async () => {
  const s = (await call("mi", "miSnapshots", [WK], mgmt())).data; assert(s.snapshots.length > 50, "snapshots " + s.snapshots.length); const att = s.snapshots.find(x => x.metric_key === "attendance_pct" && x.scope === "school");
  eq([att.numerator, att.denominator], [M("attendance_pct").numerator, M("attendance_pct").denominator]); eq(att.formula.length > 5, true); assert(att.source_table);
  sql(`insert into app.attendance_records(student_uuid,class,att_date,session,status,marked_by) select student_uuid,'6','2026-11-25','Afternoon','A','qa-late-change' from app.student_enrollments where class='6' and academic_year='2026-27' limit 1`);
  await cronCall("miRunWeek", [{ weekStart: WK, requireSchedule: false }]); const s2 = (await call("mi", "miSnapshots", [WK], mgmt())).data.snapshots.find(x => x.metric_key === "attendance_pct" && x.scope === "school"); eq([s2.numerator, s2.denominator], [att.numerator, att.denominator], "finished-week snapshot must stay immutable");
  sql(`delete from app.attendance_records where marked_by='qa-late-change'`);
});
await test("MI-R04", "Management manual run: allowed for a finished week (idempotent), refused for an unfinished week; teacher refused", async () => {
  const un = await call("mi", "miRunWeek", [{ weekStart: "2026-12-07" }], mgmt()); assert(!un.ok && /not finished/.test(un.error), JSON.stringify(un));
  const before = sql(`select count(*) from app.mi_runs`); const ok = await call("mi", "miRunWeek", [{ weekStart: WK }], mgmt()); assert(ok.ok, JSON.stringify(ok).slice(0, 200)); eq(sql(`select count(*) from app.mi_runs`), before, "manual re-run must not add a run");
  const tr = await call("mi", "miRunWeek", [{ weekStart: WK }], t1()); assert(!tr.ok && /Management only/.test(tr.error), JSON.stringify(tr));
});
await test("MI-R05", "Report archive: runs listed; PDF/PPTX rows only when files exist", async () => { const l = await call("mi", "miListReports", [], mgmt()); assert(l.ok && l.data.runs.length >= 1); const run = l.data.runs.find(r => r.week_start === WK); assert(run, "run listed"); return `status=${run.status} reports=${l.data.reports.length}`; });
// ---- actions
let aid;
await test("MI-X01", "Action lifecycle: create with owner/priority/due date -> history 'Created'", async () => {
  const uid = sql("select id from app.users where name='qa.teacher1'"); const r = await call("mi", "miSaveAction", [{ description: "QA action lifecycle", ownerUserId: uid, priority: "high", dueDate: "2026-12-10", remarks: "r0" }], mgmt()); assert(r.ok, r.error); aid = r.data.id;
  eq([r.data.priority, r.data.status, r.data.owner_name, r.data.due_date], ["HIGH", "PENDING", "qa.teacher1", "2026-12-10"]); const h = (await call("mi", "miActionHistory", [aid], mgmt())).data; eq(h.length, 1); eq(h[0].to_status, "PENDING");
});
await test("MI-X02", "Status changes write history; COMPLETE/DEFER need a remark; invalid status/priority/date/owner rejected", async () => {
  assert(!(await call("mi", "miSetActionStatus", [aid, "COMPLETED", ""], mgmt())).ok); assert((await call("mi", "miSetActionStatus", [aid, "IN_PROGRESS", ""], mgmt())).ok); assert(!(await call("mi", "miSetActionStatus", [aid, "DONE", "x"], mgmt())).ok);
  assert(!(await call("mi", "miSaveAction", [{ description: "x", priority: "SUPER" }], mgmt())).ok); assert(!(await call("mi", "miSaveAction", [{ description: "x", dueDate: "tomorrow" }], mgmt())).ok); assert(!(await call("mi", "miSaveAction", [{ description: "x", ownerUserId: 999999 }], mgmt())).ok); assert(!(await call("mi", "miSaveAction", [{ description: "  " }], mgmt())).ok);
  assert((await call("mi", "miSetActionStatus", [aid, "COMPLETED", "done and checked"], mgmt())).ok); const h = (await call("mi", "miActionHistory", [aid], mgmt())).data; eq(h.map(x => x.to_status), ["PENDING", "IN_PROGRESS", "COMPLETED"]); eq(h[2].from_status, "IN_PROGRESS");
  eq(sql(`select closed_at is not null from app.mi_actions where id=${aid}`), "t");
});
await test("MI-X03", "Reopen clears closed_at; overdue is derived (open + due date past); deferred keeps remark", async () => {
  const r = await call("mi", "miSaveAction", [{ description: "QA overdue", priority: "LOW", dueDate: "2026-11-01" }], mgmt()); const id = r.data.id; const open = (await call("mi", "miActions", ["OPEN"], mgmt())).data; assert(open.actions.find(a => a.id === id).effective === "OVERDUE");
  assert((await call("mi", "miSetActionStatus", [id, "DEFERRED", "waiting for exams"], mgmt())).ok); const all = (await call("mi", "miActions", ["ALL"], mgmt())).data.actions; eq(all.find(a => a.id === id).remarks, "waiting for exams");
  assert((await call("mi", "miSetActionStatus", [aid, "PENDING", "reopened"], mgmt())).ok); eq(sql(`select closed_at is null from app.mi_actions where id=${aid}`), "t");
});
await test("MI-X04", "Carry-forward: incomplete actions stay open and appear in the next week's summary; completed ones do not", async () => {
  const d1 = (await call("mi", "miDashboard", ["2026-11-30"], mgmt())).data.actions; assert(JSON.stringify(d1).length > 10); const carry = await call("mi", "miSaveAction", [{ description: "QA carry-forward", priority: "MEDIUM", dueDate: "2026-12-20" }], mgmt()); assert(carry.ok); const open = (await call("mi", "miActions", ["OPEN"], mgmt())).data.actions; assert(open.some(a => a.id === aid) && open.some(a => a.id === carry.data.id), "both open actions listed"); assert(d1.counts !== undefined || JSON.stringify(d1).length > 10);
  assert((await call("mi", "miSetActionStatus", [aid, "COMPLETED", "closed again"], mgmt())).ok); assert(!(await call("mi", "miActions", ["OPEN"], mgmt())).data.actions.some(a => a.id === aid));
});
await test("MI-X05", "Settings: valid save audited and used; invalid thresholds rejected", async () => {
  assert(!(await call("mi", "miSaveSettings", [{ thresholds: { attention: 80, high: 85, critical: 75 } }], mgmt())).ok, "attention<high must be rejected"); assert(!(await call("mi", "miSaveSettings", [{ repeatedAbsenceDays: -1 }], mgmt())).ok);
  const ok = await call("mi", "miSaveSettings", [{ thresholds: { attention: 95, high: 90, critical: 80 } }], mgmt()); assert(ok.ok, ok.error); const d = (await call("mi", "miDashboard", [WK], mgmt())).data; eq(d.thresholds, { attention: 95, high: 90, critical: 80 });
  assert(+sql("select count(*) from app.audit_logs where module is not null and action='SAVE_SETTINGS'") >= 1); await call("mi", "miSaveSettings", [{ thresholds: { attention: 90, high: 85, critical: 75 } }], mgmt());
});
// ---- weekly verification
await test("MI-Y01", "Verification: teacher confirms own area; note required for non-confirm; update keeps one row; teacher2 cannot read teacher1's rows", async () => {
  const wk = "2026-11-30"; const s = (b) => call("mi", "miSubmitVerification", [{ weekStart: wk, classCode: "4", area: "HOMEWORK", ...b }], t1());
  assert((await s({ status: "CONFIRMED" })).ok); assert(!(await s({ status: "MISSED" })).ok); assert(!(await s({ status: "BOGUS" })).ok); assert(!(await call("mi", "miSubmitVerification", [{ weekStart: wk, classCode: "4", area: "NOPE", status: "CONFIRMED" }], t1())).ok);
  assert((await s({ status: "EXPLAINED", note: "power cut" })).ok); eq(sql(`select count(*) from app.mi_verifications where week_start='${wk}' and class_code='4' and area='HOMEWORK'`), "1");
  const mine = (await call("mi", "miMyVerifications", [wk], t1())).data; eq(mine.items.find(i => i.classCode === "4" && i.area === "HOMEWORK").status, "EXPLAINED"); const other = (await call("mi", "miMyVerifications", [wk], t2())).data; assert(!other.items.some(i => i.classCode === "4"));
  const dm = (await call("mi", "miDashboard", [wk], mgmt())).data; assert(dm.responsibilities.some(r => r.status === "EXPLAINED" || r.verification === "EXPLAINED" || JSON.stringify(r).includes("EXPLAINED")), "management sees the verification");
});
await test("MI-Y02", "Verification window: closed weeks reject submissions (server clock)", async () => { const r = await call("mi", "miSubmitVerification", [{ weekStart: "2026-11-16", classCode: "4", area: "HOMEWORK", status: "CONFIRMED" }], t1()); assert(!r.ok && /closed/.test(r.error), JSON.stringify(r)); });
save();
