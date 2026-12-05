// =============================================================================
// student-service.ts — Student profile, annual report, activity entry (PET), Spoken English monthly check, FLN assessment.
// SECURITY (all enforced HERE, not in the browser): identity = `who` (session token -> whoami).
//   Management : everything.
//   Class in-charge : their class(es) — profile, report remark/release, FLN assessment, Spoken English check.
//   Subject teacher : read-only profile of classes they teach (via teaching assignments).
//   Spoken English teacher : monthly check for the classes they teach Spoken English in.
//   PET / activity teacher : explicit permission "Activity Entry" = true → activity entry + READ-ONLY profile of any class.
// Writes: student_activities (idempotent), se_checks and sg_results (append-only with supersession), sg_tasks/sg_cycles (FLN only),
// sg_remarks, student_report_releases, audit log. Nothing is ever sent to parents.
// Homework is never read.
// =============================================================================
import { normClass, CLASSES } from "./sg-library.ts";

const S = (v: any) => (v == null ? "" : String(v)).trim();
const isIso = (s: any) => /^\d{4}-\d{2}-\d{2}$/.test(S(s)) && !isNaN(Date.parse(S(s)));
const INACTIVE = new Set(["left", "inactive", "passed", "passed out", "transferred", "withdrawn", "tc", "tc issued"]);
export const FLN_CLASSES = ["1", "2", "3", "4", "5"];
export const FLN_DOMAINS = [{ code: "FLN-READ", name: "Reading" }, { code: "FLN-WRITE", name: "Writing" }, { code: "FLN-SENT", name: "Sentence formation" }, { code: "FLN-NUM", name: "Number recognition" }, { code: "FLN-ARITH", name: "Arithmetic" }];
export const SE_LEVELS = ["SILENT", "WORDS", "SENTENCES", "FLUENT"];
export const SE_LABEL: Record<string, string> = { SILENT: "Silent", WORDS: "Words", SENTENCES: "Sentences", FLUENT: "Fluent" };
export const FLN_LEVEL_LABEL: Record<string, string> = { L1: "Step 1", L2: "Step 2", L3: "Step 3", L4: "Step 4", L5: "Step 5" }
export const FLN_EXPECTED_DEFAULT: Record<string, number> = { "1": 2, "2": 3, "3": 4, "4": 5, "5": 5 }   // proposed; Management can change it per class and domain;
const RESULT_OK = /^[\p{L}\p{N} .,'’\-/()]{1,40}$/u;
const lvN = (l: string) => ["L1", "L2", "L3", "L4", "L5"].indexOf(l) + 1;
const expectedFor = (g: any, cls: string) => Number(g?.expected_level) || FLN_EXPECTED_DEFAULT[cls] || 3;

export function createStudentService(db: any, opts: { today?: () => string } = {}) {
  const today = opts.today || (() => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10));
  const must = (r: any, what: string) => { if (r?.error) throw new Error(`${what}: ${r.error.message}`); return r?.data; };
  async function fetchAll(table: string, cols: string, f: (q: any) => any = (q) => q): Promise<any[]> {
    const out: any[] = [];
    for (let from = 0; ; from += 1000) { const r = must(await f(db.from(table).select(cols)).order("id", { ascending: true }).range(from, from + 999), table) || []; out.push(...r); if (r.length < 1000) break; }
    return out;
  }
  async function chunked<T>(ids: any[], size: number, fn: (p: any[]) => Promise<T[]>): Promise<T[]> { const o: T[] = []; for (let i = 0; i < ids.length; i += size) o.push(...(await fn(ids.slice(i, i + size)))); return o; }
  const audit = async (who: any, action: string, entity: string, id: any, next: any) => {
    const { error } = await db.rpc("audit", { p_module: "StudentProfile", p_user: S(who?.name), p_action: action, p_entity: entity, p_entity_id: S(id), p_prev: null, p_new: next ?? null });
    if (error) throw new Error("Audit log failed, action not completed: " + error.message);
  };
  async function currentYear() { const r = await db.from("fee_settings").select("value").eq("key", "CurrentYear").maybeSingle(); return S(r?.data?.value) || "2026-27"; }
  async function yearBounds() { const r = await db.from("sg_settings").select("value").eq("key", "config").maybeSingle(); const v = r?.data?.value || {}; return { start: S(v.yearStart) || "2026-06-15", end: S(v.yearEnd) || "2027-03-31" }; }

  // ---------------- who is this ----------------
  async function scope(who: any) {
    if (!who) throw new Error("Not signed in.");
    const isAdmin = who.role === "Management";
    const off = !!(who?.permissions && who.permissions["Student Growth"] === false);
    const r = who.id ? await db.from("users").select("id,name,role,is_active").eq("id", who.id).maybeSingle() : await db.from("users").select("id,name,role,is_active").eq("name", S(who.name)).maybeSingle();
    const u = r?.data; if (!u || u.is_active === false) throw new Error("Not allowed.");
    const canActivity = isAdmin || (who?.permissions && who.permissions["Activity Entry"] === true);
    if (isAdmin) return { isAdmin, u, inCharge: [] as string[], teaches: [] as string[], seClasses: [] as string[], canActivity: true, readAll: true, off: false };
    if (off && !canActivity) throw new Error("Module switched off for this user.");
    const inch = await fetchAll("class_incharge", "class_code,user_id", (q) => q.eq("active", true)), inCharge = inch.filter((i: any) => i.user_id === u.id).map((i: any) => normClass(i.class_code));
    const slots = await fetchAll("hw_timetable", "class,subject,teacher_name,is_activity");        // read only as a teaching-assignment source
    const aliases = (await fetchAll("teacher_aliases", "alias_name,user_id")).filter((a: any) => a.user_id === u.id).map((a: any) => S(a.alias_name).toLowerCase());
    const mine = (n: any) => { const x = S(n).toLowerCase(); return !!x && (x === S(u.name).toLowerCase() || aliases.includes(x)); };
    const mineSlots = slots.filter((s: any) => !s.is_activity && mine(s.teacher_name));
    const teaches = [...new Set(mineSlots.map((s: any) => normClass(s.class)))] as string[];
    const seClasses = [...new Set(mineSlots.filter((s: any) => /spoken/i.test(S(s.subject))).map((s: any) => normClass(s.class)))] as string[];
    return { isAdmin, u, inCharge, teaches, seClasses, canActivity: !!canActivity, readAll: !!canActivity, off };
  }
  const canView = (sc: any, cls: string) => sc.isAdmin || sc.readAll || sc.inCharge.includes(cls) || sc.teaches.includes(cls);
  const canWriteClass = (sc: any, cls: string) => sc.isAdmin || sc.inCharge.includes(cls);

  // ---------------- roster ----------------
  async function enrolments(year: string) {
    const enr = await fetchAll("student_enrollments", "id,student_uuid,class,enrollment_type,leaving_date,roll_number", (q) => q.eq("academic_year", year));
    const latest: Record<string, any> = {};
    for (const e of [...enr].sort((a: any, b: any) => b.id - a.id)) { const u = S(e.student_uuid); if (u && !latest[u]) latest[u] = e; }   // latest enrolment decides the class (QA D-006)
    return latest;
  }
  async function roster(cls: string, year: string) {
    const latest = await enrolments(year), uuids = Object.keys(latest).filter((u) => normClass(latest[u].class) === cls && !latest[u].leaving_date && !INACTIVE.has(S(latest[u].enrollment_type).toLowerCase()));
    if (!uuids.length) return [];
    const studs = await chunked<any>(uuids, 150, async (p) => must(await db.from("students").select("student_uuid,student_id,name,is_active,roll_no").in("student_uuid", p), "students") || []);
    return studs.filter((s: any) => s.is_active !== false).map((s: any) => ({ uuid: S(s.student_uuid), name: S(s.name), roll: S(latest[S(s.student_uuid)]?.roll_number || s.roll_no), studentId: S(s.student_id) }))
      .sort((a: any, b: any) => (Number(a.roll) || 9e9) - (Number(b.roll) || 9e9) || a.name.localeCompare(b.name));
  }
  async function studentById(uuid: string, year: string) {
    const r = await db.from("students").select("student_uuid,student_id,name,is_active,roll_no,dob").eq("student_uuid", uuid).maybeSingle(), s = r?.data;
    if (!s) return null;
    const e = (await enrolments(year))[uuid]; if (!e) return null;
    return { uuid: S(s.student_uuid), studentId: S(s.student_id), name: S(s.name), classCode: normClass(e.class), roll: S(e.roll_number || s.roll_no), active: s.is_active !== false && !e.leaving_date };
  }
  const clsOk = (c: any) => (CLASSES as readonly string[]).includes(normClass(c));

  const handlers: Record<string, (args: any[], who: any) => Promise<any>> = {};

  handlers.stuWhoAmI = async (_a, who) => {
    const sc = await scope(who), year = await currentYear();
    return { isAdmin: sc.isAdmin, name: S(sc.u.name), year, today: today(), canActivity: sc.canActivity, inCharge: sc.inCharge, flnClasses: sc.isAdmin ? FLN_CLASSES : sc.inCharge.filter((c) => FLN_CLASSES.includes(c)),
      seClasses: sc.isAdmin ? [...CLASSES] : [...new Set([...sc.seClasses, ...sc.inCharge])], readOnly: !sc.isAdmin && sc.canActivity && !sc.inCharge.length && !sc.teaches.length,
      canSeeAnyStudent: sc.isAdmin || sc.readAll || sc.inCharge.length > 0 || sc.teaches.length > 0,
      classes: sc.isAdmin || sc.readAll ? [...CLASSES] : [...new Set([...sc.inCharge, ...sc.teaches])] };
  };

  // ---------------- search / profile ----------------
  handlers.stuSearch = async ([p], who) => {
    const sc = await scope(who), year = await currentYear(), q = S(p?.q).toLowerCase(), cls = p?.classCode ? normClass(p.classCode) : "";
    if (!cls && q.length < 2) return { students: [], note: "Type at least 2 letters or pick a class." };
    const latest = await enrolments(year);
    const classes = cls ? [cls] : [...new Set(Object.values(latest).map((e: any) => normClass(e.class)))];
    const out: any[] = [];
    for (const c of classes) { if (!canView(sc, c)) continue; for (const s of await roster(c, year)) if (!q || s.name.toLowerCase().includes(q) || s.studentId.toLowerCase().includes(q)) out.push({ uuid: s.uuid, name: s.name, classCode: c, roll: s.roll }); if (out.length >= 80) break; }
    return { students: out.slice(0, 80), classes: sc.isAdmin || sc.readAll ? [...CLASSES] : [...new Set([...sc.inCharge, ...sc.teaches])] };
  };

  async function buildProfile(uuid: string, year: string) {
    const st = await studentById(uuid, year); if (!st) throw new Error("Student not found.");
    const b = await yearBounds();
    const [att, marks, holistic, acts, checks, comps, grades, resRaw, remark, rel] = await Promise.all([
      fetchAll("attendance_records", "student_uuid,att_date,status", (q) => q.eq("student_uuid", uuid).gte("att_date", b.start)),
      fetchAll("exam_marks", "id,student_id,bucket,subject,scored,max,absent,entered_at", (q) => q.eq("student_id", st.studentId)),
      Number(st.classCode) >= 6 ? fetchAll("holistic_marks", "id,student_id,bucket,parameter,scored,max", (q) => q.eq("student_id", st.studentId)) : Promise.resolve([]),
      fetchAll("student_activities", "id,activity_code,event_name,activity_date,result,voided_at", (q) => q.eq("student_uuid", uuid).eq("academic_year", year)),
      fetchAll("se_checks", "id,check_month,level,supersedes_id", (q) => q.eq("student_uuid", uuid).eq("academic_year", year)),
      fetchAll("sg_competencies", "id,code,name", (q) => q.in("code", FLN_DOMAINS.map((d) => d.code))),
      fetchAll("sg_competency_grades", "competency_id,class_code,l1,l2,l3,l4,l5,expected_level"),
      fetchAll("sg_results", "id,competency_id,level,assessed_on,cycle_kind,supersedes_id", (q) => q.eq("student_uuid", uuid).eq("academic_year", year)),
      db.from("sg_remarks").select("teacher_remark,principal_remark,updated_by,updated_at").eq("academic_year", year).eq("student_uuid", uuid).maybeSingle(),
      db.from("student_report_releases").select("released_by,released_at").eq("academic_year", year).eq("student_uuid", uuid).maybeSingle(),
    ]);
    const types = new Map((must(await db.from("student_activity_types").select("code,label,strand"), "types") || []).map((t: any) => [t.code, t]));
    // academic: attendance by month (present ÷ (present+absent)); not-marked months are simply absent from the list
    const mon: Record<string, { p: number; a: number }> = {}; for (const r of att) { const m = S(r.att_date).slice(0, 7); const x = (mon[m] ||= { p: 0, a: 0 }); if (r.status === "P") x.p++; else if (r.status === "A") x.a++; }
    const attendance = Object.entries(mon).sort().map(([m, x]) => ({ month: m, present: x.p, absent: x.a, pct: x.p + x.a ? Math.round((x.p / (x.p + x.a)) * 1000) / 10 : null }));
    const tp = attendance.reduce((n, x) => n + x.present, 0), ta = attendance.reduce((n, x) => n + x.absent, 0);
    // marks per subject per bucket (bucket order = first entry time)
    const bucketFirst: Record<string, string> = {}; for (const m of marks) { const e = S(m.entered_at); if (!bucketFirst[m.bucket] || (e && e < bucketFirst[m.bucket])) bucketFirst[m.bucket] = e; }
    const buckets = Object.keys(bucketFirst).sort((a, b) => (bucketFirst[a] || "").localeCompare(bucketFirst[b] || "") || a.localeCompare(b));
    const subs: Record<string, Record<string, { a: number; b: number; absent: boolean }>> = {};
    for (const m of marks) { const s = (subs[S(m.subject)] ||= {}); const x = (s[m.bucket] ||= { a: 0, b: 0, absent: false }); if (m.absent) x.absent = true; else if (m.scored != null && Number(m.max) > 0) { x.a += Number(m.scored); x.b += Number(m.max); } }
    const subjects = Object.entries(subs).map(([subject, bs]) => {
      const pts = buckets.filter((k) => bs[k]).map((k) => ({ bucket: k, pct: bs[k].b ? Math.round((bs[k].a / bs[k].b) * 1000) / 10 : null, absent: bs[k].absent && !bs[k].b }));
      const real = pts.filter((x) => x.pct != null), last = real[real.length - 1], prev = real[real.length - 2];
      const trend = real.length < 2 ? "ONE_EXAM" : last.pct! - prev.pct! >= 5 ? "IMPROVING" : prev.pct! - last.pct! >= 5 ? "DECLINING" : "STEADY";
      return { subject, points: pts, trend };
    }).sort((a, b) => a.subject.localeCompare(b.subject));
    // spoken english timeline (effective rows only)
    const gone = new Set(checks.map((c: any) => c.supersedes_id).filter(Boolean)), seEff = checks.filter((c: any) => !gone.has(c.id)).sort((a: any, b: any) => a.check_month.localeCompare(b.check_month));
    // FLN
    const gradeBy = new Map(grades.map((g: any) => [g.competency_id + "|" + g.class_code, g]));
    const rGone = new Set(resRaw.map((r: any) => r.supersedes_id).filter(Boolean)), rEff = resRaw.filter((r: any) => !rGone.has(r.id)).sort((a: any, b: any) => a.assessed_on.localeCompare(b.assessed_on) || a.id - b.id);
    const foundational = FLN_DOMAINS.map((d) => {
      const c = comps.find((x: any) => x.code === d.code), rs = c ? rEff.filter((r: any) => r.competency_id === c.id) : [];
      if (!rs.length) return { code: d.code, name: d.name, status: "NOT_ASSESSED" };
      const last = rs[rs.length - 1], first = rs[0], g: any = gradeBy.get(c!.id + "|" + st.classCode), lk = last.level.toLowerCase();
      return { code: d.code, name: d.name, status: "ASSESSED", level: last.level, levelLabel: FLN_LEVEL_LABEL[last.level], description: g ? g[lk] : "", assessedOn: last.assessed_on, baseline: first.level, baselineOn: first.assessed_on, steps: lvN(last.level) - lvN(first.level), expectedStep: expectedFor(g, st.classCode), atGradeLevel: lvN(last.level) >= expectedFor(g, st.classCode) };
    });
    const activities = acts.filter((a: any) => !a.voided_at).map((a: any) => ({ id: a.id, date: a.activity_date, activity: (types.get(a.activity_code) as any)?.label || a.activity_code, strand: (types.get(a.activity_code) as any)?.strand || "SCHOOL", event: a.event_name, result: a.result }))
      .sort((a: any, b: any) => b.date.localeCompare(a.date));
    const hol: Record<string, any[]> = {}; for (const h of holistic) (hol[h.bucket] ||= []).push({ parameter: h.parameter, scored: h.scored, max: h.max });
    return {
      student: { uuid: st.uuid, name: st.name, classCode: st.classCode, roll: st.roll, studentId: st.studentId, active: st.active }, year,
      academic: { attendance, attendanceTotal: tp + ta ? { present: tp, absent: ta, pct: Math.round((tp / (tp + ta)) * 1000) / 10 } : null, subjects, buckets,
        spoken: seEff.map((c: any) => ({ month: c.check_month, level: c.level, label: SE_LABEL[c.level] })), holistic: Object.entries(hol).map(([bucket, rows]) => ({ bucket, rows })) },
      foundational, activities,
      report: { remark: S(remark?.data?.teacher_remark), principalRemark: S(remark?.data?.principal_remark), remarkBy: S(remark?.data?.updated_by), released: !!rel?.data, releasedBy: S(rel?.data?.released_by), releasedAt: rel?.data?.released_at || null },
    };
  }
  handlers.stuProfile = async ([uuid], who) => {
    const sc = await scope(who), year = await currentYear(), id = S(uuid);
    if (!/^[0-9a-fA-F-]{36}$/.test(id)) throw new Error("Invalid student.");
    const st = await studentById(id, year); if (!st) throw new Error("Student not found.");
    if (!canView(sc, st.classCode)) throw new Error("You do not have access to this student.");
    const prof = await buildProfile(id, year);
    return { ...prof, permissions: { canRemark: canWriteClass(sc, st.classCode), canRelease: canWriteClass(sc, st.classCode), readOnly: !canWriteClass(sc, st.classCode) } };
  };
  handlers.stuSaveRemark = async ([p], who) => {
    const sc = await scope(who), year = await currentYear(), id = S(p?.studentUuid), remark = S(p?.remark).slice(0, 600);
    const st = await studentById(id, year); if (!st) throw new Error("Student not found.");
    if (!canWriteClass(sc, st.classCode)) throw new Error("Only the class in-charge or Management can write the remark.");
    const rel = await db.from("student_report_releases").select("id").eq("academic_year", year).eq("student_uuid", id).maybeSingle();
    if (rel?.data) throw new Error("This report has already been released; the remark can no longer be changed.");
    const col = sc.isAdmin && !sc.inCharge.includes(st.classCode) ? "principal_remark" : "teacher_remark";
    must(await db.from("sg_remarks").upsert({ academic_year: year, student_uuid: id, [col]: remark || null, updated_by: S(who.name), updated_at: new Date().toISOString() }, { onConflict: "academic_year,student_uuid" }), "remark");
    await audit(who, "SAVE_REMARK", "student_report", id, { year, length: remark.length });
    return { saved: true, field: col };
  };
  /** Release = a person deliberately marks the report ready to hand over. Nothing is sent anywhere. */
  handlers.stuReleaseReport = async ([p], who) => {
    const sc = await scope(who), year = await currentYear(), id = S(p?.studentUuid);
    if (p?.confirm !== true) throw new Error("Release must be confirmed by a person.");
    const st = await studentById(id, year); if (!st) throw new Error("Student not found.");
    if (!canWriteClass(sc, st.classCode)) throw new Error("Only the class in-charge or Management can release the report.");
    const rm = await db.from("sg_remarks").select("teacher_remark,principal_remark").eq("academic_year", year).eq("student_uuid", id).maybeSingle();
    const ex = await db.from("student_report_releases").select("id,released_by,released_at").eq("academic_year", year).eq("student_uuid", id).maybeSingle();
    if (ex?.data) return { alreadyReleased: true, releasedBy: ex.data.released_by, releasedAt: ex.data.released_at };
    const snap = [S(rm?.data?.teacher_remark), S(rm?.data?.principal_remark)].filter(Boolean).join(" | ");
    must(await db.from("student_report_releases").insert({ academic_year: year, student_uuid: id, class_code: st.classCode, released_by: S(who.name), remark_snapshot: snap || null }), "release");
    await audit(who, "RELEASE_REPORT", "student_report", id, { year });
    return { released: true, note: "Marked as released. The system does not send reports to anyone." };
  };

  // ---------------- activities (PET) ----------------
  const needActivity = (sc: any) => { if (!sc.canActivity) throw new Error("Activity entry is not enabled for your account."); };
  handlers.actTypes = async (_a, who) => { const sc = await scope(who); needActivity(sc); return must(await db.from("student_activity_types").select("code,label,strand,sort_order").eq("active", true).order("sort_order", { ascending: true }), "types") || []; };
  handlers.actRoster = async ([classCode], who) => {
    const sc = await scope(who); needActivity(sc); const cls = normClass(classCode); if (!clsOk(cls)) throw new Error("Unknown class.");
    return { classCode: cls, students: await roster(cls, await currentYear()) };
  };
  handlers.actSave = async ([p], who) => {
    const sc = await scope(who); needActivity(sc);
    const year = await currentYear(), t = today(), cls = normClass(p?.classCode), code = S(p?.activityCode), date = S(p?.date), event = S(p?.eventName).slice(0, 80), result = S(p?.result) || "Participated", note = S(p?.note).slice(0, 300);
    if (!clsOk(cls)) throw new Error("Unknown class."); if (!isIso(date)) throw new Error("A valid date is required."); if (date > t) throw new Error("The date cannot be in the future.");
    if (!RESULT_OK.test(result)) throw new Error("Result text is not valid.");
    const ids: string[] = [...new Set((Array.isArray(p?.studentUuids) ? p.studentUuids : []).map(S))] as string[];
    if (!ids.length) throw new Error("Select at least one student."); if (ids.length > 400) throw new Error("Too many students in one save.");
    const type = (must(await db.from("student_activity_types").select("code,active").eq("code", code), "type") || [])[0]; if (!type || type.active === false) throw new Error("Unknown activity.");
    const rost = new Set((await roster(cls, year)).map((s: any) => s.uuid)), bad = ids.filter((i) => !rost.has(i));
    if (bad.length) throw new Error(`${bad.length} selected student(s) are not in ${cls}.`);
    const batch = crypto.randomUUID(), rows = ids.map((u) => ({ batch_id: batch, student_uuid: u, class_code: cls, academic_year: year, activity_code: code, event_name: event, activity_date: date, result, note: note || null, created_by: S(who.name), created_by_id: sc.u.id }));
    const before = (await fetchAll("student_activities", "id", (q) => q.eq("activity_code", code).eq("activity_date", date).eq("class_code", cls).eq("event_name", event))).length;
    for (let i = 0; i < rows.length; i += 200) must(await db.from("student_activities").upsert(rows.slice(i, i + 200), { onConflict: "student_uuid,activity_code,activity_date,event_name", ignoreDuplicates: true }), "activities");
    const after = (await fetchAll("student_activities", "id", (q) => q.eq("activity_code", code).eq("activity_date", date).eq("class_code", cls).eq("event_name", event))).length;
    const added = after - before;
    await audit(who, "SAVE_ACTIVITY", "student_activities", batch, { class: cls, code, date, selected: ids.length, added });
    return { batchId: batch, selected: ids.length, added, duplicatesSkipped: ids.length - added };
  };
  handlers.actVoid = async ([id, reason], who) => {
    const sc = await scope(who); needActivity(sc);
    const r = (must(await db.from("student_activities").select("id,created_by,voided_at").eq("id", Number(id)), "activity") || [])[0];
    if (!r) throw new Error("Record not found."); if (!sc.isAdmin && r.created_by !== S(who.name)) throw new Error("You can only remove your own entries.");
    must(await db.from("student_activities").update({ voided_at: new Date().toISOString(), voided_by: S(who.name), void_reason: S(reason).slice(0, 200) || null }).eq("id", r.id), "void");
    await audit(who, "VOID_ACTIVITY", "student_activities", r.id, { reason: S(reason).slice(0, 200) });
    return { voided: true };
  };

  // ---------------- Spoken English monthly check ----------------
  const monthOf = (p: any) => (/^\d{4}-\d{2}$/.test(S(p)) ? S(p) : today().slice(0, 7));
  const canSE = (sc: any, cls: string) => sc.isAdmin || sc.seClasses.includes(cls) || sc.inCharge.includes(cls);
  handlers.seRoster = async ([classCode, month], who) => {
    const sc = await scope(who), cls = normClass(classCode), year = await currentYear(), m = monthOf(month);
    if (!clsOk(cls) || !canSE(sc, cls)) throw new Error("You do not have the Spoken English check for this class.");
    const stu = await roster(cls, year), checks = await fetchAll("se_checks", "id,student_uuid,check_month,level,supersedes_id", (q) => q.eq("class_code", cls).eq("academic_year", year));
    const gone = new Set(checks.map((c: any) => c.supersedes_id).filter(Boolean)), eff = checks.filter((c: any) => !gone.has(c.id));
    return { classCode: cls, month: m, levels: SE_LEVELS.map((l) => ({ code: l, label: SE_LABEL[l] })), students: stu.map((s: any) => {
      const mine = eff.filter((c: any) => c.student_uuid === s.uuid).sort((a: any, b: any) => a.check_month.localeCompare(b.check_month));
      const cur = mine.find((c: any) => c.check_month === m), prev = [...mine].reverse().find((c: any) => c.check_month < m);
      return { uuid: s.uuid, name: s.name, roll: s.roll, current: cur?.level || null, previous: prev ? { month: prev.check_month, level: prev.level } : null };
    }) };
  };
  handlers.seSave = async ([p], who) => {
    const sc = await scope(who), year = await currentYear(), cls = normClass(p?.classCode), m = monthOf(p?.month), t = today();
    if (!clsOk(cls) || !canSE(sc, cls)) throw new Error("You do not have the Spoken English check for this class.");
    if (m > t.slice(0, 7)) throw new Error("The month cannot be in the future.");
    const entries: any[] = Array.isArray(p?.entries) ? p.entries : []; if (!entries.length) throw new Error("Nothing to save."); if (entries.length > 120) throw new Error("Too many entries.");
    const rost = new Set((await roster(cls, year)).map((s: any) => s.uuid));
    let saved = 0, unchanged = 0; const skipped: any[] = [];
    for (const e of entries) {
      const u = S(e.uuid), lv = S(e.level);
      if (!rost.has(u)) { skipped.push({ uuid: u, reason: "Not in this class" }); continue; } if (!SE_LEVELS.includes(lv)) { skipped.push({ uuid: u, reason: "Invalid level" }); continue; }
      for (let attempt = 0; attempt < 3; attempt++) {
        const rows = must(await db.from("se_checks").select("id,level,supersedes_id").eq("student_uuid", u).eq("check_month", m), "checks") || [];
        const gone = new Set(rows.map((r: any) => r.supersedes_id).filter(Boolean)), cur = rows.filter((r: any) => !gone.has(r.id)).sort((a: any, b: any) => b.id - a.id)[0];
        if (cur && cur.level === lv) { unchanged++; break; }
        const ins = await db.from("se_checks").insert({ academic_year: year, check_month: m, class_code: cls, student_uuid: u, level: lv, checked_by: S(who.name), checked_by_id: sc.u.id, checked_on: t, supersedes_id: cur?.id ?? null });
        if (!ins.error) { saved++; break; }
        if (ins.error.code === "23505" && attempt < 2) continue;                  // a concurrent save won the chain slot: re-read and correct on top of it
        if (ins.error.code === "23505") { skipped.push({ uuid: u, reason: "Saved by someone else at the same time; reload" }); break; }
        throw new Error("Save failed: " + ins.error.message);
      }
    }
    if (saved) await audit(who, "SAVE_SE_CHECK", "se_checks", cls + "|" + m, { saved, unchanged });
    return { saved, unchanged, skipped };
  };

  // ---------------- FLN assessment (existing SG engine: sg_cycles → sg_tasks → sg_results, append-only) ----------------
  const flnComps = async () => { const c = await fetchAll("sg_competencies", "id,code,name", (q) => q.in("code", FLN_DOMAINS.map((d) => d.code))); if (!c.length) throw new Error("The FLN ladder is not installed yet."); return c; };
  const canFLN = (sc: any, cls: string) => sc.isAdmin || (sc.inCharge.includes(cls) && FLN_CLASSES.includes(cls));
  handlers.flnRoster = async ([classCode], who) => {
    const sc = await scope(who), cls = normClass(classCode), year = await currentYear();
    if (!clsOk(cls) || !canFLN(sc, cls)) throw new Error("You do not have the FLN assessment for this class.");
    const comps = await flnComps(), stu = await roster(cls, year);
    const res = await fetchAll("sg_results", "id,student_uuid,competency_id,level,assessed_on,cycle_kind,supersedes_id", (q) => q.eq("academic_year", year).eq("class_code", cls).in("competency_id", comps.map((c: any) => c.id)));
    const gone = new Set(res.map((r: any) => r.supersedes_id).filter(Boolean)), eff = res.filter((r: any) => !gone.has(r.id)).sort((a: any, b: any) => a.assessed_on.localeCompare(b.assessed_on) || a.id - b.id);
    const grades = await fetchAll("sg_competency_grades", "competency_id,class_code,l1,l2,l3,l4,l5,expected_level", (q) => q.eq("class_code", cls)), t = today();
    const hasBaseline = eff.length > 0 && eff.some((r: any) => r.cycle_kind === "BASELINE");
    return { classCode: cls, today: t, mode: hasBaseline ? "MONTHLY" : "BASELINE",
      domains: comps.map((c: any) => { const g: any = grades.find((x: any) => x.competency_id === c.id) || {}; return { code: c.code, name: c.name, expected: expectedFor(g, cls), levels: { L1: g.l1, L2: g.l2, L3: g.l3, L4: g.l4, L5: g.l5 } }; }).sort((a: any, b: any) => FLN_DOMAINS.findIndex((d) => d.code === a.code) - FLN_DOMAINS.findIndex((d) => d.code === b.code)),
      students: stu.map((s: any) => {
        const mine = eff.filter((r: any) => r.student_uuid === s.uuid), levels: Record<string, any> = {};
        for (const c of comps) { const rs = mine.filter((r: any) => r.competency_id === c.id); if (rs.length) { const l = rs[rs.length - 1]; levels[c.code] = { level: l.level, on: l.assessed_on }; } }
        const below = ["FLN-READ", "FLN-ARITH"].some((k) => { const c = comps.find((x: any) => x.code === k), g = c && grades.find((x: any) => x.competency_id === c.id); return levels[k] && lvN(levels[k].level) < expectedFor(g, cls); });
        return { uuid: s.uuid, name: s.name, roll: s.roll, levels, belowLevel: below, assessed: mine.length > 0 };
      }) };
  };
  async function ensureCycle(kind: "BASELINE" | "MONTHLY", year: string, t: string, who: any) {
    const b = await yearBounds();
    const def = kind === "BASELINE" ? { period_key: "FLN-BASE", label: "FLN baseline " + year, opens_on: b.start, closes_on: b.end }
      : (() => { const ym = t.slice(0, 7), last = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); return { period_key: "FLN-" + ym, label: "FLN check " + ym, opens_on: ym + "-01", closes_on: ym + "-" + String(last).padStart(2, "0") }; })();
    must(await db.from("sg_cycles").upsert({ academic_year: year, kind, ...def, rotation_index: null, created_by: S(who.name) }, { onConflict: "academic_year,kind,period_key", ignoreDuplicates: true }), "cycle");
    const c = (must(await db.from("sg_cycles").select("id,kind,period_key").eq("academic_year", year).eq("kind", kind).eq("period_key", def.period_key), "cycle") || [])[0];
    if (!c) throw new Error("Could not open the FLN cycle."); return c;
  }
  handlers.flnSave = async ([p], who) => {
    const sc = await scope(who), cls = normClass(p?.classCode), year = await currentYear(), t = today();
    if (!clsOk(cls) || !canFLN(sc, cls)) throw new Error("You do not have the FLN assessment for this class.");
    const kind = p?.kind === "BASELINE" ? "BASELINE" : "MONTHLY";
    const entries: any[] = Array.isArray(p?.entries) ? p.entries : []; if (!entries.length) throw new Error("Nothing to save."); if (entries.length > 400) throw new Error("Too many entries in one save.");
    const comps = await flnComps(), codeToId = new Map(comps.map((c: any) => [c.code, c.id])), rost = new Set((await roster(cls, year)).map((s: any) => s.uuid));
    const cycle = await ensureCycle(kind, year, t, who);
    let saved = 0, unchanged = 0; const skipped: any[] = [];
    for (const e of entries) {
      const u = S(e.uuid), cid = codeToId.get(S(e.code)), lv = S(e.level);
      if (!rost.has(u)) { skipped.push({ uuid: u, reason: "Not in this class" }); continue; } if (!cid) { skipped.push({ uuid: u, reason: "Unknown domain" }); continue; } if (!lvN(lv)) { skipped.push({ uuid: u, reason: "Invalid level" }); continue; }
      must(await db.from("sg_tasks").upsert({ cycle_id: cycle.id, academic_year: year, student_uuid: u, class_code: cls, competency_id: cid, status: "PENDING" }, { onConflict: "cycle_id,student_uuid,competency_id", ignoreDuplicates: true }), "task");
      const task = (must(await db.from("sg_tasks").select("id").eq("cycle_id", cycle.id).eq("student_uuid", u).eq("competency_id", cid), "task") || [])[0];
      for (let attempt = 0; attempt < 3; attempt++) {
        const rows = must(await db.from("sg_results").select("id,level,supersedes_id").eq("task_id", task.id), "results") || [];
        const gone = new Set(rows.map((r: any) => r.supersedes_id).filter(Boolean)), cur = rows.filter((r: any) => !gone.has(r.id)).sort((a: any, b: any) => b.id - a.id)[0];
        if (cur && cur.level === lv) { unchanged++; break; }
        const ins = await db.from("sg_results").insert({ task_id: task.id, academic_year: year, student_uuid: u, class_code: cls, competency_id: cid, cycle_id: cycle.id, cycle_kind: kind, level: lv, observation: null, assessed_on: t, assessor_id: sc.u.id, assessor_name: S(who.name), supersedes_id: cur?.id ?? null });
        if (!ins.error) { saved++; must(await db.from("sg_tasks").update({ status: "DONE", status_by: S(who.name), status_at: new Date().toISOString() }).eq("id", task.id), "task status"); break; }
        if (ins.error.code === "23505" && attempt < 2) continue;
        if (ins.error.code === "23505") { skipped.push({ uuid: u, reason: "Saved by someone else at the same time; reload" }); break; }
        throw new Error("Save failed: " + ins.error.message);
      }
    }
    if (saved) await audit(who, "SAVE_FLN", "sg_results", cls + "|" + cycle.period_key, { saved, unchanged });
    return { saved, unchanged, skipped, cycle: cycle.period_key };
  };
  return { handlers, today };
}
