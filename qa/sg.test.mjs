import { suite, test, blocked, assert, eq, sql, rows, save } from "./harness.mjs";
import { call, T, mgmt, t1, t2 } from "./lib.mjs";
suite("student-growth");
const CLASSES = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
const secret = process.env.MI_CRON_SECRET;
const ROSTER_SQL = (cls) => `with latest as (select distinct on (e.student_uuid) e.* from app.student_enrollments e where e.academic_year='2026-27' order by e.student_uuid, e.id desc)
  select l.roll_number, s.name, s.student_id from latest l join app.students s on s.student_uuid=l.student_uuid where l."class"='${cls}' and l.leaving_date is null and s.is_active order by coalesce(l.roll_number, s.roll_no, 9999999), s.name`;

// ---------- setup (through the real API as Management)
await test("SG-S00", "Setup via API: install library, set rollout, assign class 4 -> teacher1 (all areas) and class 7 TEL/MAT -> teacher2, generate baseline tasks", async () => {
  const seeded = await call("sg", "sgSeedLibrary", [], mgmt()); assert(seeded.ok && seeded.data.seeded === true, JSON.stringify(seeded).slice(0, 200));
  assert((await call("sg", "sgSaveConfig", [{ rolloutStart: "2026-12-01" }], mgmt())).ok);
  const uid = (n) => +sql(`select id from app.users where name='${n}'`);
  assert((await call("sg", "sgSetSingleAssessor", [{ classCode: "4", userId: uid("qa.teacher1") }], mgmt())).ok);
  for (const a of ["TEL", "MAT"]) assert((await call("sg", "sgSetAssignment", [{ classCode: "7", areaCode: a, userId: uid("qa.teacher2") }], mgmt())).ok);
  const g = await call("sg", "sgGenerateTasks", [], mgmt()); assert(g.ok && g.data.tasksCreated > 1000, JSON.stringify(g).slice(0, 200)); return "tasks=" + g.data.tasksCreated;
});
// ---------- library & configuration
await test("SG-C01", "Library installed once (idempotent): areas, competencies and grade mapping present; reseed is a no-op", async () => {
  const r = await call("sg", "sgSeedLibrary", [], mgmt()); assert(r.ok && r.data.seeded === false, JSON.stringify(r).slice(0, 160));
  const n = rows("select (select count(*) from app.sg_areas),(select count(*) from app.sg_competencies),(select count(*) from app.sg_competency_grades)")[0].map(Number); assert(n[0] === 5 && n[1] > 20 && n[2] > n[1], n.join(","));
  const g = rows("select class_code, count(*) from app.sg_competency_grades group by 1 order by 1").map(r => r[0]); eq(g.sort(), CLASSES.slice().sort(), "every one of the 13 classes has competencies");
});
await test("SG-C02", "Competency library per class returns objectives/instructions/criteria/level descriptors for Management", async () => {
  const l = await call("sg", "sgListCompetencies", ["4"], mgmt()); assert(l.ok && l.data.length > 5); const c = l.data[0]; for (const k of ["objective", "instructions", "criteria", "activity"]) assert(c[k], "missing " + k); for (const k of ["l1", "l2", "l3", "l4"]) assert(c.grade[k], "missing " + k);
  assert(!(await call("sg", "sgListCompetencies", ["4"], T["qa.class.UKG"])).ok, "unassigned teacher refused");
});
await test("SG-C03", "Config validation: bad dates / rotation groups / window days rejected; valid save audited", async () => {
  for (const bad of [{ rolloutStart: "01-12-2026" }, { rotationGroups: 0 }, { rotationGroups: 7 }, { windowDays: 2 }, { windowDays: 61 }, { termEnds: ["x"] }]) assert(!(await call("sg", "sgSaveConfig", [bad], mgmt())).ok, JSON.stringify(bad));
  assert((await call("sg", "sgSaveConfig", [{ rolloutStart: "2026-12-01" }], mgmt())).ok); assert(+sql("select count(*) from app.audit_logs where action='SAVE_CONFIG'") >= 1);
});
// ---------- roster / identity (all 13 classes, via the Management annual-report data API)
const reports = {};
await test("SG-R01", "All 13 classes load and each roster equals SQL (names, roll order, current-year active students only)", async () => {
  for (const c of CLASSES) { const r = await call("sg", "sgReportData", [c, ""], mgmt()); assert(r.ok, c + ": " + r.error); reports[c] = r.data; const want = rows(ROSTER_SQL(c)); const got = r.data.students.map(p => [p.student.roll, p.student.name, p.student.studentId]);
    eq(got.map(x => x[1]), want.map(x => x[1]), "names/order class " + c); eq(got.map(x => x[2]), want.map(x => x[2]), "ids class " + c); }
  return CLASSES.map(c => reports[c].students.length).join("/");
});
await test("SG-R02", "Previous-year-only, no-enrolment, left and inactive students never appear; promoted duplicate-enrolment student appears once in the LATEST class", async () => {
  const all = CLASSES.flatMap(c => reports[c].students.map(p => p.student.studentId)); for (const bad of ["QA-PREV-1", "QA-PREV-2", "QA-PREV-3", "QA-NOENR-1", "QA-LEFT-1", "QA-INACT-1"]) assert(!all.includes(bad), bad + " must be excluded");
  eq(all.filter(x => x === "QA-DUP-1").length, 1); assert(reports["6"].students.some(p => p.student.studentId === "QA-DUP-1") && !reports["5"].students.some(p => p.student.studentId === "QA-DUP-1"));
  eq(new Set(all).size, all.length, "no student in two classes");
});
await test("SG-R03", "Duplicate display names are distinct students (separate uuids); Unicode names intact", async () => {
  const c4 = reports["4"].students; const dup = c4.filter(p => p.student.name === "QA Student 4-1"); assert(dup.length >= 1); const u = new Set(c4.map(p => p.student.uuid)); eq(u.size, c4.length);
  assert(c4.some(p => p.student.name.includes("తెలుగు")) && reports["5"].students.some(p => p.student.name.includes("हिन्दी")) && reports["6"].students.some(p => p.student.name.includes("Zoë Ñandú")));
});
await test("SG-R04", "Class-incharge name resolved for every class", async () => { for (const c of CLASSES) assert(reports[c].students.length === 0 || reports[c].students[0].classIncharge, "no in-charge shown for " + c); });
// ---------- assignments
await test("SG-A01", "Assignments: Management sees all 13 in-charges, teachers, areas; single-assessor model set class 4 -> teacher1 for all 5 areas", async () => {
  const la = (await call("sg", "sgListAssignments", [""], mgmt())).data; eq(la.inCharges.length, 13); eq(la.areas.map(a => a.code), ["TEL", "ENG", "HIN", "MAT", "SPK"]); eq(la.assignments.filter(a => a.class_code === "4" && a.open).length, 5);
  assert(!la.teachers.some(t => t.name === "qa.inactive.user"), "inactive user must not be offered");
});
await test("SG-A02", "Assign: unknown class/area/inactive user/competency of another area rejected; same assignee is a no-op", async () => {
  const uid = +sql("select id from app.users where name='qa.teacher1'"), bad = +sql("select id from app.users where name='qa.inactive.user'");
  for (const p of [{ classCode: "11", areaCode: "TEL", userId: uid }, { classCode: "4", areaCode: "XXX", userId: uid }, { classCode: "4", areaCode: "TEL", userId: bad }, { classCode: "4", areaCode: "TEL", userId: 99999 }, { classCode: "4", areaCode: "TEL", userId: uid, validFrom: "12/05/2026" }, { classCode: "4", areaCode: "TEL", userId: uid, competencyId: +sql("select id from app.sg_competencies where area_code='MAT' limit 1") }]) assert(!(await call("sg", "sgSetAssignment", [p], mgmt())).ok, JSON.stringify(p));
  const same = await call("sg", "sgSetAssignment", [{ classCode: "4", areaCode: "TEL", userId: uid }], mgmt()); assert(same.ok && same.data.unchanged === true);
});
await test("SG-A03", "Competency-level assignment overrides area assignment for that competency only", async () => {
  const comp = +sql("select id from app.sg_competencies where area_code='ENG' order by id limit 1"), uid = +sql("select id from app.users where name='qa.class.5'");
  const r = await call("sg", "sgSetAssignment", [{ classCode: "4", areaCode: "ENG", userId: uid, competencyId: comp, validFrom: "2026-12-05" }], mgmt()); assert(r.ok, r.error);
  const w = await call("sg", "sgMyWork", [], t1()); assert(w.ok); const eng = w.data.find(x => x.areaCode === "ENG"); assert(eng, "teacher1 still has ENG work");   // override starts tomorrow
});
// ---------- tasks
const taskInfo = {};
await test("SG-T01", "Generation is idempotent; tasks exist only for current-year active roster students; count = students x competencies per class", async () => {
  const a = sql("select count(*) from app.sg_tasks"); const g1 = await call("sg", "sgGenerateTasks", [], mgmt()); assert(g1.ok && g1.data.tasksCreated === 0, JSON.stringify(g1).slice(0, 200)); eq(sql("select count(*) from app.sg_tasks"), a);
  for (const bad of ["QA-PREV-1", "QA-NOENR-1", "QA-LEFT-1", "QA-INACT-1"]) eq(sql(`select count(*) from app.sg_tasks t join app.students s using(student_uuid) where s.student_id='${bad}'`), "0", bad);
  for (const c of CLASSES) { const stu = reports[c].students.length, comps = +sql(`select count(distinct competency_id) from app.sg_tasks where class_code='${c}'`); const n = +sql(`select count(*) from app.sg_tasks where class_code='${c}'`); eq(n, stu * comps, "class " + c); }
  eq(sql("select count(*) from app.sg_tasks t where not exists (select 1 from app.student_enrollments e where e.student_uuid=t.student_uuid and e.academic_year=t.academic_year and e.class=t.class_code and e.leaving_date is null)"), "0");
});
await test("SG-T02", "Cron generation requires the secret; before rollout date no tasks are fabricated", async () => {
  assert(!(await call("sg", "sgCronGenerate", [], null, { "x-cron-secret": "bad" })).ok); const r = await call("sg", "sgCronGenerate", [], null, { "x-cron-secret": secret }); assert(r.ok && r.data.tasksCreated === 0, JSON.stringify(r).slice(0, 160));
  const c = await call("sg", "sgSaveConfig", [{ rolloutStart: "2027-06-01" }], mgmt()); assert(c.ok); const g = await call("sg", "sgGenerateTasks", [], mgmt()); assert(g.ok && /not|rollout/i.test(g.data.note + " ") && g.data.tasksCreated === 0, JSON.stringify(g.data).slice(0, 200));
  assert((await call("sg", "sgSaveConfig", [{ rolloutStart: "2026-12-01" }], mgmt())).ok);
});
let ct, comp, S_;
await test("SG-T03", "Teacher 1 sees only own work (class 4, 5 areas), tasks for its roster, with competency guidance", async () => {
  const w = await call("sg", "sgMyWork", [], t1()); assert(w.ok); eq([...new Set(w.data.map(x => x.classCode))], ["4"]); eq(w.data.length, 5);
  ct = (await call("sg", "sgClassTasks", ["4", "TEL", w.data[0].cycles[0].cycleId], t1())).data; assert(ct.students.length === reports["4"].students.length); comp = ct.competencies[0].id; for (const k of ["objective", "instructions", "levels"]) assert(ct.competencies[0][k], "missing " + k);
  S_ = Object.fromEntries(ct.students.map(s => [s.roll, s])); const w2 = await call("sg", "sgMyWork", [], t2()); eq([...new Set(w2.data.map(x => x.classCode))], ["7"]); eq(w2.data.map(x => x.areaCode).sort(), ["MAT", "TEL"]);
});
const save1 = (entries, tok = t1()) => call("sg", "sgSaveAssessments", [{ classCode: "4", entries }], tok);
const cell = (roll) => S_[roll].cells[comp].taskId;
await test("SG-E01", "Individual + bulk entry: L1..L4, observation (Unicode), Absent; results immutable rows; task statuses correct", async () => {
  const r = await save1([{ taskId: cell("1"), level: "L2", observation: "ఇది మంచి పఠనం" }, { taskId: cell("2"), level: "L3" }, { taskId: cell("3"), level: "L1", observation: "needs support" }, { taskId: cell("4"), absent: true }, { taskId: cell("6"), level: "L3" }, { taskId: cell("5") }]);
  assert(r.ok, r.error); eq([r.data.saved, r.data.absent, r.data.skipped.length], [4, 1, 0]);
  eq(sql(`select status from app.sg_tasks where id=${cell("4")}`), "ABSENT"); eq(sql(`select count(*) from app.sg_results where task_id=${cell("4")}`), "0", "absent has no level row"); eq(sql(`select status from app.sg_tasks where id=${cell("5")}`), "PENDING", "untouched row stays pending");
  eq(sql(`select level||'|'||observation||'|'||assessor_name||'|'||cycle_kind from app.sg_results where task_id=${cell("1")}`), "L2|ఇది మంచి పఠనం|qa.teacher1|BASELINE");
});
await test("SG-E02", "Duplicate submission and concurrent identical submissions create exactly one result per task", async () => {
  const before = sql("select count(*) from app.sg_results"); const again = await save1([{ taskId: cell("1"), level: "L2" }, { taskId: cell("2"), level: "L3" }]); assert(again.ok && again.data.saved === 0, JSON.stringify(again.data)); eq(sql("select count(*) from app.sg_results"), before);
  const res = await Promise.all(Array.from({ length: 6 }, () => save1([{ taskId: cell("7"), level: "L4" }]))); assert(res.every(r => r.ok)); const n = +sql(`select count(*) from app.sg_results where task_id=${cell("7")}`); assert(n === 1, "concurrent identical saves produced " + n + " rows");
});
await test("SG-E03", "Correction adds a NEW row that supersedes the old one; history intact; effective level is the latest", async () => {
  const r = await save1([{ taskId: cell("6"), level: "L4", observation: "re-assessed" }]); assert(r.ok && r.data.saved === 1); const q = rows(`select id, level, supersedes_id from app.sg_results where task_id=${cell("6")} order by id`); eq(q.map(x => x[1]), ["L3", "L4"]); eq(q[1][2], q[0][0]);
  const ct2 = (await call("sg", "sgClassTasks", ["4", "TEL", 1], t1())).data; eq(Object.values(ct2.students.find(s => s.roll === "6").cells).find(c => c.taskId === cell("6")).level, "L4");
});
await test("SG-E04", "Absent never overwrites a recorded level; a later real level after Absent is accepted", async () => {
  const r = await save1([{ taskId: cell("1"), absent: true }]); assert(r.ok); eq(sql(`select status from app.sg_tasks where id=${cell("1")}`), "DONE", "task with a level must not become ABSENT");
  const r2 = await save1([{ taskId: cell("4"), level: "L2" }]); assert(r2.ok && r2.data.saved === 1); eq(sql(`select status from app.sg_tasks where id=${cell("4")}`), "DONE");
});
await test("SG-E05", "Long remarks are clipped (no DB error), control/blank observations handled", async () => {
  const r = await save1([{ taskId: cell("7"), level: "L3", observation: "x".repeat(20000) }]); assert(r.ok && r.data.saved === 1, JSON.stringify(r).slice(0, 200)); const len = +sql(`select max(length(observation)) from app.sg_results where task_id=${cell("7")}`); assert(len > 0 && len <= 1000, "stored length " + len);
});
await test("SG-E06", "Teacher 1 cannot save another class's task or an unassigned area; window-closed cycles are refused for teachers", async () => {
  const other = +sql("select id from app.sg_tasks where class_code='7' limit 1"); const r = await save1([{ taskId: other, level: "L4" }]); assert(r.ok && r.data.saved === 0 && /Not assigned/i.test(r.data.skipped[0].reason), JSON.stringify(r.data));
  sql("update app.sg_cycles set closes_on='2026-12-02' where id=1"); const c = await save1([{ taskId: cell("5"), level: "L2" }]); assert(c.ok && c.data.saved === 0 && /closed/i.test(c.data.skipped[0].reason), JSON.stringify(c.data)); sql("update app.sg_cycles set closes_on='2026-12-29' where id=1");
});
await test("SG-E07", "Teacher 2 (class 7 TEL/MAT) saves own work; cannot see class 4; results carry teacher2 as assessor", async () => {
  const w = await call("sg", "sgMyWork", [], t2()); const x = w.data.find(a => a.areaCode === "TEL"); const c7 = (await call("sg", "sgClassTasks", ["7", "TEL", x.cycles[0].cycleId], t2())).data; const first = c7.students[0]; const tid = Object.values(first.cells)[0].taskId;
  const r = await call("sg", "sgSaveAssessments", [{ classCode: "7", entries: [{ taskId: tid, level: "L3" }] }], t2()); assert(r.ok && r.data.saved === 1); eq(sql(`select assessor_name from app.sg_results where task_id=${tid}`), "qa.teacher2");
  assert(!(await call("sg", "sgClassTasks", ["7", "ENG", x.cycles[0].cycleId], t2())).ok, "ENG not assigned to teacher 2");
});
// ---------- history, baseline, regression  (later cycles are inserted as fixtures: the live clock cannot advance months)
await test("SG-H01", "Fixture: later monthly results added for class 4 competency; baseline rows untouched", async () => {
  const baseBefore = sql(`select string_agg(id||':'||level, ',' order by id) from app.sg_results where cycle_kind='BASELINE' and class_code='4'`);
  sql(`insert into app.sg_cycles(academic_year,kind,period_key,label,opens_on,closes_on,rotation_index) values ('2026-27','MONTHLY','2027-01','QA Jan 2027','2027-01-01','2027-01-31',0),('2026-27','MONTHLY','2027-02','QA Feb 2027','2027-02-01','2027-02-28',1)`);
  const cyc = rows("select id,period_key from app.sg_cycles where period_key in ('2027-01','2027-02') order by period_key").map(r => +r[0]);
  const stu = (roll) => sql(`select s.student_uuid from app.students s join app.student_enrollments e using(student_uuid) where e.class='4' and e.academic_year='2026-27' and e.roll_number=${roll} limit 1`);
  const add = (roll, cycleIdx, lvl, date) => { const u = stu(roll), cy = cyc[cycleIdx]; sql(`insert into app.sg_tasks(cycle_id,academic_year,student_uuid,class_code,competency_id,status) values (${cy},'2026-27','${u}','4',${comp},'DONE') on conflict do nothing`);
    const tid = sql(`select id from app.sg_tasks where cycle_id=${cy} and student_uuid='${u}' and competency_id=${comp}`); sql(`insert into app.sg_results(task_id,academic_year,student_uuid,class_code,competency_id,cycle_id,cycle_kind,level,assessed_on,assessor_name) values (${tid},'2026-27','${u}','4',${comp},${cy},'MONTHLY','${lvl}','${date}','qa.teacher1')`); };
  add(1, 0, "L3", "2027-01-15"); add(1, 1, "L4", "2027-02-15");   // roll 1: L2 -> L3 -> L4 improved
  add(2, 0, "L2", "2027-01-15");                                  // roll 2: L3 -> L2 regressed
  add(3, 0, "L1", "2027-01-15");                                  // roll 3: L1 -> L1 no movement (core)
  eq(sql(`select string_agg(id||':'||level, ',' order by id) from app.sg_results where cycle_kind='BASELINE' and class_code='4'`), baseBefore, "baseline untouched");
});
const passport = async (roll) => (await call("sg", "sgStudentPassport", [sql(`select s.student_uuid from app.students s join app.student_enrollments e using(student_uuid) where e.class='4' and e.academic_year='2026-27' and e.roll_number=${roll} limit 1`), ""], mgmt())).data;
const pc = (p) => p.competencies.find(c => c.id === comp);
await test("SG-H02", "Progress: improvement, regression, no movement and insufficient history are classified correctly; baseline kept", async () => {
  const [p1, p2, p3, p7] = [await passport(1), await passport(2), await passport(3), await passport(7)];
  eq([pc(p1).baseline, pc(p1).current, pc(p1).trend], ["L2", "L4", "IMPROVED"]); eq([pc(p2).baseline, pc(p2).current, pc(p2).trend, pc(p2).regressed], ["L3", "L2", "REGRESSED", true]); eq([pc(p3).baseline, pc(p3).current, pc(p3).trend], ["L1", "L1", "SAME"]); eq([pc(p7).current, pc(p7).trend], ["L3", "INSUFFICIENT"]);
  eq(pc(p1).points.length, 3, "all three assessments listed in history");
});
await test("SG-H03", "Missing-data states: Absent != L1, Pending, untouched; no level invented", async () => {
  const p4 = await passport(4), p5 = await passport(5); assert(["ASSESSED", "ABSENT"].includes(pc(p4).taskStatus)); eq(pc(p5).taskStatus, "PENDING"); eq([pc(p5).baseline, pc(p5).current], [null, null]);
  const other = p5.competencies.find(c => c.id !== comp); eq(other.current, null); assert(["PENDING", "NOT_ASSESSED"].includes(other.taskStatus)); const pab = await (async () => { sql(`update app.sg_tasks set status='ABSENT' where id=${cell("5")}`); return await passport(5); })(); eq([pc(pab).taskStatus, pc(pab).current], ["ABSENT", null]); sql(`update app.sg_tasks set status='PENDING' where id=${cell("5")}`);
});
await test("SG-H04", "Support list flags regression (roll 2) and core L1 with no movement (roll 3); not improvers", async () => {
  const s = (await call("sg", "sgSupportList", [{ classCode: "4" }], mgmt())).data; const names = s.map(x => x.name); const n2 = reports["4"].students.find(p => p.student.roll === "2").student.name, n3 = reports["4"].students.find(p => p.student.roll === "3").student.name, n1 = reports["4"].students.find(p => p.student.roll === "1").student.name;
  assert(names.includes(n2) && names.includes(n3) && !names.includes(n1), names.join(","));
});
await test("SG-H05", "Overview figures reconcile with SQL (completion, progress counts, coverage)", async () => {
  const o = (await call("sg", "sgOverview", [{ classCode: "4" }], mgmt())).data; const tasks = +sql("select count(*) from app.sg_tasks t join app.sg_cycles c on c.id=t.cycle_id where t.class_code='4' and c.opens_on<=current_date"), done = +sql("select count(distinct r.task_id) from app.sg_results r join app.sg_cycles c on c.id=r.cycle_id where r.class_code='4' and c.opens_on<=current_date");
  eq(o.completionOverall.total, tasks); assert(o.completionOverall.done >= done - 0 && o.completionOverall.done <= done, `done ${o.completionOverall.done} vs ${done}`); assert(o.progress.improved >= 1 && o.progress.regressed >= 1, JSON.stringify(o.progress));
  eq(o.coverage.enrolledStudents, reports["4"].students.length); const dist = +sql("select count(distinct student_uuid) from app.sg_results where class_code='4'"); eq(o.coverage.studentsWithAnyAssessment, dist);
});
await test("SG-H06", "Annual report data reflects only recorded assessments (no invented progress for students without history)", async () => {
  const r = (await call("sg", "sgReportData", ["4", ""], mgmt())).data; const p5 = r.students.find(p => p.student.roll === "5"); assert(p5.competencies.every(c => c.current == null && c.baseline == null && (c.points || []).length === 0)); const p1 = r.students.find(p => p.student.roll === "1"); eq(pc(p1).current, "L4");
});
await test("SG-H07", "Teacher reassignment ends (not deletes) the old assignment; historical assessor on results unchanged", async () => {
  const t5 = +sql("select id from app.users where name='qa.class.5'"); const before = rows("select count(*) from app.sg_assignments")[0][0]; const r = await call("sg", "sgSetAssignment", [{ classCode: "4", areaCode: "TEL", userId: t5, validFrom: "2026-12-10" }], mgmt()); assert(r.ok, r.error);
  eq(rows("select count(*) from app.sg_assignments")[0][0], String(+before + 1)); const old = rows("select valid_to, ended_by from app.sg_assignments where class_code='4' and area_code='TEL' and competency_id is null and user_id=(select id from app.users where name='qa.teacher1')")[0]; eq(old, ["2026-12-09", "qa.management"]);
  eq(sql(`select count(*) from app.sg_results where class_code='4' and assessor_name='qa.teacher1'`) > "0", true); eq(sql(`select count(*) from app.sg_results where class_code='4' and assessor_name='qa.class.5'`), "0");
  assert(!(await call("sg", "sgSetAssignment", [{ classCode: "4", areaCode: "TEL", userId: +sql("select id from app.users where name='qa.teacher2'"), validFrom: "2026-12-10" }], mgmt())).ok, "newer assignment already starts on that date");
  const e = await call("sg", "sgEndAssignment", [+sql("select id from app.sg_assignments where class_code='4' and area_code='TEL' and user_id=" + t5), "2026-12-01"], mgmt()); assert(!e.ok && /Invalid end date/.test(e.error));
  const pp = await passport(1); eq(pc(pp).assessor, "qa.teacher1", "passport still names the historical assessor");
});
await test("SG-P01", "No-enrolment student passport is refused; previous-year student excluded; teacher cannot open other class student", async () => {
  const noenr = sql("select student_uuid from app.students where student_id='QA-NOENR-1'"); const r = await call("sg", "sgStudentPassport", [noenr, ""], mgmt()); assert(!r.ok && /no enrollment/i.test(r.error), JSON.stringify(r));
  const prev = sql("select student_uuid from app.students where student_id='QA-PREV-1'"); const pr = await call("sg", "sgStudentPassport", [prev, ""], mgmt()); assert(!pr.ok); const pr25 = await call("sg", "sgStudentPassport", [prev, "2025-26"], mgmt()); assert(pr25.ok && pr25.data.student.classCode === "4", "history for the previous year remains readable");
  const other = sql("select student_uuid from app.student_enrollments where class='7' and academic_year='2026-27' limit 1"); assert(!(await call("sg", "sgStudentPassport", [other, ""], t1())).ok);
  assert(!(await call("sg", "sgStudentPassport", ["not-a-uuid", ""], mgmt())).ok && !(await call("sg", "sgStudentPassport", [null, ""], mgmt())).ok);
});
await test("SG-X01", "Conflicting class in-charge (two active rows for one class) does not break passports/reports", async () => {
  sql("insert into app.class_incharge(class_code,user_id,user_name,is_primary,active,assigned_by) select '4', id, name, false, true, 'qa-conflict' from app.users where name='qa.class.5'");
  try { const r = await call("sg", "sgStudentPassport", [sql("select student_uuid from app.students where student_id='QA-4-1'"), ""], mgmt()); assert(r.ok, "passport failed with two in-charges: " + r.error); const rep = await call("sg", "sgReportData", ["4", ""], mgmt()); assert(rep.ok, "report data failed: " + rep.error); }
  finally { sql("delete from app.class_incharge where assigned_by='qa-conflict'"); }
});
await test("SG-X02", "Remarks: saved, clipped, unknown student refused; report log requires real students", async () => {
  const u = sql("select student_uuid from app.students where student_id='QA-4-2'"); const r = await call("sg", "sgSaveRemark", [{ studentUuid: u, teacherRemark: "ok ✓ " + "y".repeat(5000), principalRemark: "తెలుగు" }], mgmt()); assert(r.ok); assert(+sql(`select length(teacher_remark) from app.sg_remarks where student_uuid='${u}'`) <= 600);
  assert(!(await call("sg", "sgSaveRemark", [{ studentUuid: "00000000-0000-0000-0000-000000000000", teacherRemark: "x" }], mgmt())).ok); const lg = await call("sg", "sgLogReports", [{ classCode: "4", items: [{ studentUuid: "00000000-0000-0000-0000-000000000000" }] }], mgmt()); assert(!lg.ok, "log row for unknown student must not be silently accepted");
});
await test("SG-D01", "Append-only enforced with real rows: UPDATE/DELETE on sg_results is rejected even for service_role", async () => {
  for (const stmt of ["update app.sg_results set level='L4'", "delete from app.sg_results"]) { let msg = ""; try { sql(`set role service_role; ${stmt}`); } catch (e) { msg = String(e.stderr || e.message); } assert(/append-only|permission denied/.test(msg), stmt + " not rejected"); }
  assert(+sql("select count(*) from app.sg_results where level='L4'") >= 1);
});
save();
