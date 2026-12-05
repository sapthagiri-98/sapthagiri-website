// =============================================================================
// redesign-service.ts — handlers for Management Home (+ the teacher's "My Work" status) in mi-api.
// SECURITY: identity comes from `who` (session token -> whoami). School-wide handlers are Management-only (server-side).
// A teacher may only read the status of classes/subjects that resolve to THEIR user id (class_incharge, or exact-name/alias match in the
// teaching-assignment table). Existing tables are only SELECTed; the single write is the exam→bucket mapping confirmation.
// Homework is never read here. Staff presence comes from staff-attendance-api (biometric) via the injected `staffFetch`; any failure
// returns "unavailable" for that section — it is never turned into "present" or "late".
// =============================================================================
import { normClass, teacherScopes, weekOf, istDate, istTime, mergeSettings, Scope } from "./mi-engine.ts";
import { addDays, attendanceYearAudit, marksMonitoring, syllabusVsExams, feeFollowUp, staffEvidence, spokenEnglish, flnStatus, homeCards, unavailable, FLN_CLASSES, FLN_CODES, FLN_EXPECTED_DEFAULT, CLASSES } from "./redesign-engine.ts";

const S = (v: any) => (v == null ? "" : String(v)).trim();
const isIso = (s: any) => /^\d{4}-\d{2}-\d{2}$/.test(S(s)) && !isNaN(Date.parse(S(s)));
export type StaffFetch = (fn: string, args: any[], token: string) => Promise<any>;
const DEFAULT_TERM_ENDS = ["2026-09-30", "2027-01-31"];
const DEFAULT_YEAR_START = "2026-06-15";

export function createRedesignService(db: any, opts: { now?: () => Date; staffFetch?: StaffFetch } = {}) {
  const now = opts.now || (() => new Date());
  const must = (r: any, what: string) => { if (r?.error) throw new Error(`${what}: ${r.error.message}`); return r?.data; };
  const isAdmin = (who: any) => !!who && who.role === "Management";
  const requireAdmin = (who: any) => { if (!isAdmin(who)) throw new Error("Management only."); };
  const moduleOff = (who: any) => !!(who?.permissions && who.permissions["Management Intelligence"] === false);
  async function fetchAll(table: string, cols: string, f: (q: any) => any = (q) => q): Promise<any[]> {
    const out: any[] = [];
    for (let from = 0; ; from += 1000) { const r = must(await f(db.from(table).select(cols)).order("id", { ascending: true }).range(from, from + 999), table) || []; out.push(...r); if (r.length < 1000) break; }
    return out;
  }
  const safe = async <T>(fn: () => Promise<T>): Promise<T | null> => { try { return await fn(); } catch { return null; } };
  async function currentYear() { const r = await db.from("fee_settings").select("value").eq("key", "CurrentYear").maybeSingle(); return S(r?.data?.value) || "2026-27"; }
  async function sgConfig() { const r = await db.from("sg_settings").select("value").eq("key", "config").maybeSingle(); const v = r?.data?.value || {}; return { yearStart: S(v.yearStart) || DEFAULT_YEAR_START, termEnds: Array.isArray(v.termEnds) && v.termEnds.length ? v.termEnds : DEFAULT_TERM_ENDS }; }
  const today = () => istDate(now());

  // ---------------- shared look-ups ----------------
  async function people() {
    const [users, inch, slots, alias] = await Promise.all([
      fetchAll("users", "id,name,role,is_active"), fetchAll("class_incharge", "class_code,user_id,user_name", (q) => q.eq("active", true)),
      fetchAll("hw_timetable", "class,weekday,subject,teacher_name,is_activity"),     // read ONLY as a teaching-assignment source (see Blueprint I-4)
      fetchAll("teacher_aliases", "alias_name,user_id"),
    ]);
    const ts = teacherScopes(users, inch, slots, alias);
    const inchargeBy: Record<string, string> = {}; for (const i of inch) inchargeBy[normClass(i.class_code)] = S(i.user_name) || S(users.find((u: any) => u.id === i.user_id)?.name);
    const subjTeacher = new Map<string, string>();
    for (const sc of ts.scopes as Scope[]) for (const sub of sc.subjects) { const k = sc.classCode + "|" + sub.toLowerCase(); if (!subjTeacher.has(k)) subjTeacher.set(k, sc.name); }
    const teacherOf = (cls: string, subject: string) => subjTeacher.get(normClass(cls) + "|" + S(subject).toLowerCase()) || null;
    return { users, inch, ts, inchargeBy, teacherOf };
  }
  async function rosterCounts(year: string) {
    const enr = await fetchAll("student_enrollments", "id,student_uuid,class,enrollment_type,leaving_date", (q) => q.eq("academic_year", year));
    const INACTIVE = new Set(["left", "inactive", "passed", "passed out", "transferred", "withdrawn", "tc", "tc issued"]);
    const latest: Record<string, any> = {}; for (const e of [...enr].sort((a: any, b: any) => b.id - a.id)) { const u = S(e.student_uuid); if (u && !latest[u]) latest[u] = e; }
    const byClass: Record<string, string[]> = {};
    // students switched off in the student master (is_active = false) are not current pupils: excluded everywhere (roster, expectations, fee follow-up)
    const off = new Set((await fetchAll("students", "student_uuid,is_active", (q) => q.eq("is_active", false))).map((x: any) => S(x.student_uuid)));
    for (const [u, e] of Object.entries(latest) as any) { if (e.leaving_date || INACTIVE.has(S(e.enrollment_type).toLowerCase()) || off.has(u)) continue; (byClass[normClass(e.class)] ||= []).push(u); }
    return byClass;
  }
  async function students(year: string, byClass: Record<string, string[]>): Promise<{ uuid: string; student_id: string; name: string; classCode: string }[]> {
    const all = Object.entries(byClass).flatMap(([c, us]) => us.map((u) => [u, c] as const)), out: any[] = [];
    for (let i = 0; i < all.length; i += 150) {
      const part = all.slice(i, i + 150), rs = must(await db.from("students").select("student_uuid,student_id,name,is_active").in("student_uuid", part.map((x) => x[0])), "students") || [];
      for (const s of rs) if (s.is_active !== false) out.push({ uuid: S(s.student_uuid), student_id: S(s.student_id), name: S(s.name), classCode: part.find((x) => x[0] === S(s.student_uuid))![1] });
    }
    return out;
  }

  // ---------------- section builders ----------------
  async function attendanceSection(opts2: { from?: string } = {}) {
    const t = today(), cfg = await sgConfig(), year = await currentYear();
    const from = isIso(opts2.from) ? S(opts2.from) : cfg.yearStart;
    const [rows, holidays, ppl, rost] = await Promise.all([
      fetchAll("attendance_records", "student_uuid,class,att_date,session,status,first_marked_at,entry_source", (q) => q.gte("att_date", from).lte("att_date", t)),
      fetchAll("holidays", "date_from,date_to,classes,session,reason"), people(), rosterCounts(year),
    ]);
    const classes = CLASSES.filter((c) => (rost[c] || []).length > 0);
    return attendanceYearAudit(rows, holidays, { from, to: t, today: t, nowTime: istTime(now()), classes, incharge: ppl.inchargeBy, termEnds: cfg.termEnds });
  }
  async function marksSection() {
    const t = today(), year = await currentYear();
    const [plan, marks, map, ppl, rost] = await Promise.all([
      fetchAll("exam_plan", "exam_name,exam_date,class,subject"), fetchAll("exam_marks", "class,student_id,bucket,subject,scored,absent,entered_at,first_entered_at"),
      fetchAll("exam_bucket_map", "plan_exam_name,bucket,confirmed,confirmed_by,confirmed_at"), people(), rosterCounts(year),
    ]);
    const counts: Record<string, number> = {}; for (const [c, us] of Object.entries(rost)) counts[c] = us.length;
    return marksMonitoring(plan, marks, map, counts, ppl.teacherOf, t);
  }
  async function syllabusSection() {
    const t = today();
    const [lessons, prog, plan, map, scope, ppl] = await Promise.all([
      fetchAll("syllabus_lessons", "class,subject,name,sort_order,target_month,item_type"), fetchAll("syllabus_lesson_progress", "class,subject,lesson_name,state,completed_on,updated_at"),
      fetchAll("exam_plan", "exam_name,exam_date,class,subject"), fetchAll("exam_bucket_map", "plan_exam_name,bucket,confirmed"), fetchAll("exam_syllabus_scope", "exam_name,class_code,subject,last_lesson_sort"), people(),
    ]);
    return syllabusVsExams(lessons.map((l: any) => ({ ...l, class: normClass(l.class) })), prog.map((p: any) => ({ ...p, class: normClass(p.class) })), plan, map, scope, ppl.teacherOf, t);
  }
  async function feeSection() {
    const t = today(), year = await currentYear(), rost = await rosterCounts(year), stu = await students(year, rost);
    const [charges, pays, contacts] = await Promise.all([
      fetchAll("fee_charges", "student_id,amount", (q) => q.eq("academic_year", year)), fetchAll("fee_payments", "student_id,pay_date,amount,void,receipt_year", (q) => q.eq("receipt_year", year)),
      fetchAll("fu_contacts", "student_uuid,contacted_on,outcome,promised_on,referred,created_by", (q) => q.eq("academic_year", year)),
    ]);
    return feeFollowUp(stu, charges, pays, contacts, t, t.slice(0, 8) + "01");
  }
  async function spokenSection() {
    const t = today(), year = await currentYear(), rost = await rosterCounts(year);
    const [lessons, prog, checks] = await Promise.all([
      fetchAll("syllabus_lessons", "class,subject,name,sort_order,target_month,item_type", (q) => q.eq("item_type", "SpokenEnglish")), fetchAll("syllabus_lesson_progress", "class,subject,lesson_name,state,completed_on,updated_at"),
      fetchAll("se_checks", "id,student_uuid,check_month,class_code,level,supersedes_id", (q) => q.eq("academic_year", year)),
    ]);
    const scope: Record<string, string[]> = {}; for (const c of CLASSES) if (rost[c]?.length) scope[c] = rost[c];
    return spokenEnglish(lessons.map((l: any) => ({ ...l, class: normClass(l.class) })), prog.map((p: any) => ({ ...p, class: normClass(p.class) })), checks, scope, t);
  }
  async function flnSection() {
    const t = today(), year = await currentYear(), rost = await rosterCounts(year);
    const comps = await fetchAll("sg_competencies", "id,code", (q) => q.in("code", FLN_CODES)), codeOf = new Map(comps.map((c: any) => [c.id, c.code]));
    const raw = comps.length ? await fetchAll("sg_results", "id,student_uuid,competency_id,level,assessed_on,cycle_kind,supersedes_id", (q) => q.eq("academic_year", year).in("competency_id", comps.map((c: any) => c.id))) : [];
    const results = raw.map((r: any) => ({ ...r, competency_code: codeOf.get(r.competency_id) }));
    const scope: Record<string, string[]> = {}; for (const c of FLN_CLASSES) if (rost[c]?.length) scope[c] = rost[c];
    const gr = comps.length ? await fetchAll("sg_competency_grades", "competency_id,class_code,expected_level", (q) => q.in("competency_id", comps.map((c: any) => c.id))) : [];
    const expected: Record<string, number> = {}; for (const g of gr) if (g.expected_level) expected[normClass(g.class_code) + "|" + codeOf.get(g.competency_id)] = Number(g.expected_level);
    const out = flnStatus(results, scope, t, expected);
    // names for support lists are attached by the caller (Management only)
    return { ...out, ladderConfigured: comps.length > 0 };
  }

  // ---------------- handlers ----------------
  const handlers: Record<string, (args: any[], who: any) => Promise<any>> = {};
  const guard = (who: any) => { requireAdmin(who); if (moduleOff(who)) throw new Error("Module switched off for this user."); };

  handlers.rdHome = async (_a, who) => {
    guard(who);
    const [attendance, marks, syllabus, fees, fln] = await Promise.all([safe(() => attendanceSection()), safe(marksSection), safe(syllabusSection), safe(feeSection), safe(flnSection)]);
    const cards = homeCards({ attendance, marks, syllabus, fees, fln, today: today() });
    const monthly = attendance ? Object.entries(attendance.missingByMonth).sort().map(([m, n]) => ({ month: m, missed: n })) : null;
    return { today: today(), cards, missedByMonth: monthly,
      sources: { attendance: "attendance_records + holidays + class calendar", marks: "exam_marks + exam_plan + exam_bucket_map", syllabus: "syllabus_lessons.target_month + syllabus_lesson_progress", fees: "fee_charges/fee_payments + fu_contacts", fln: "sg_results (FLN ladders)" } };
  };
  handlers.rdAttendance = async ([o], who) => { guard(who); return await attendanceSection(o || {}); };
  handlers.rdMarks = async (_a, who) => { guard(who); return await marksSection(); };
  handlers.rdSyllabus = async (_a, who) => { guard(who); return await syllabusSection(); };
  handlers.rdFees = async (_a, who) => { guard(who); return await feeSection(); };
  handlers.rdSpokenFln = async (_a, who) => {
    guard(who);
    const [se, fln] = await Promise.all([spokenSection(), flnSection()]);
    // attach names to the FLN support lists (Management view)
    const ids = [...new Set((fln.rows as any[]).flatMap((r) => r.supportList.map((x: any) => x.studentUuid)))] as string[], names = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 150) for (const s of must(await db.from("students").select("student_uuid,name").in("student_uuid", ids.slice(i, i + 150)), "students") || []) names.set(S(s.student_uuid), S(s.name));
    for (const r of fln.rows as any[]) r.supportList = r.supportList.map((x: any) => ({ ...x, name: names.get(x.studentUuid) || "" }));
    return { spoken: se, fln };
  };
  handlers.rdTeachers = async ([o], who) => {
    guard(who);
    const t = today();
    if (!opts.staffFetch) return { staff: unavailable("Staff attendance service is not configured."), responsibilities: await responsibilityTable() };
    const months = Math.min(6, Math.max(1, Number(o?.months) || 3)), keys: string[] = [];
    for (let i = 0; i < months; i++) { const d = new Date(Date.parse(t.slice(0, 7) + "-01T00:00:00Z")); d.setUTCMonth(d.getUTCMonth() - i); keys.push(d.toISOString().slice(0, 7)); }
    let staff: any;
    try {
      const got = await Promise.all(keys.map((k) => opts.staffFetch!("getManagementMonthlyBulkPayload", [k], who._token || "")));
      const pay = await safe(() => fetchAll("payroll_monthly", "user_id,payroll_month,unpaid_leave", (q) => q.gte("payroll_month", keys[keys.length - 1] + "-01")));
      const unpaid: Record<string, number> = {}; for (const p of pay || []) unpaid[String(p.user_id)] = (unpaid[String(p.user_id)] || 0) + Number(p.unpaid_leave || 0);
      staff = { available: true, months: keys, ...staffEvidence(got, unpaid), unresolvedPunches: got.reduce((n: number, g: any) => n + ((g?.unresolvedPunches || []).length || 0), 0) };
    } catch (e) { staff = unavailable("Staff attendance data is unavailable right now (" + S((e as any)?.message).slice(0, 120) + "). Nothing is assumed about presence or lateness."); }
    return { staff, responsibilities: await responsibilityTable() };
  };
  /** one row per teacher: independent facts only (no score, no rank) */
  async function responsibilityTable() {
    const [att, marks, syl, ppl] = await Promise.all([safe(() => attendanceSection()), safe(marksSection), safe(syllabusSection), people()]);
    const rows = new Map<string, any>(); const row = (n: string) => rows.get(n) || rows.set(n, { teacher: n, attendanceMissed: null, marksLate: null, marksTracked: 0, syllabusBehind: null, syllabusTracked: 0 }).get(n)!;
    if (att) for (const p of att.repeated) { row(p.person).attendanceMissed = p.count; }
    if (att) for (const c of att.byClass) if (c.incharge) { const r = row(c.incharge); r.attendanceYearMissed = (r.attendanceYearMissed || 0) + c.missing; }
    if (marks?.available) for (const m of marks.rows || []) if (m.teacher) { const r = row(m.teacher); r.marksTracked++; if (m.late || m.incompleteAfterWeek) r.marksLate = (r.marksLate || 0) + 1; }
    if (marks?.available) for (const x of marks.repeat || []) row(x.teacher).marksRepeat = `${x.lateBuckets.length} of ${x.ofBuckets} recent exams`;
    if (syl?.available) for (const s of syl.rows) if (s.teacher) { const r = row(s.teacher); r.syllabusTracked++; if (s.status === "BEHIND") r.syllabusBehind = (r.syllabusBehind || 0) + 1; }
    return { rows: [...rows.values()].sort((a, b) => a.teacher.localeCompare(b.teacher)), unmatchedTimetableNames: ppl.ts.unmatched };
  }

  // ---- exam name -> bucket mapping (one-time Management confirmation) ----
  handlers.rdExamMapGet = async (_a, who) => {
    guard(who);
    const map = await fetchAll("exam_bucket_map", "plan_exam_name,bucket,confirmed,confirmed_by,confirmed_at");
    const plan = await fetchAll("exam_plan", "exam_name"), names = [...new Set(plan.map((p: any) => S(p.exam_name)))].sort();
    const buckets = [...new Set((await fetchAll("exam_marks", "bucket")).map((m: any) => S(m.bucket)))].sort();
    return { map, unmapped: names.filter((n) => !map.some((m: any) => m.plan_exam_name === n)), marksBuckets: buckets };
  };
  // Exam syllabus scope: which lessons each exam covers (optional; the planned month is the fallback when no scope is set).
  handlers.rdScopeGet = async ([p], who) => {
    guard(who);
    const plan = await fetchAll("exam_plan", "exam_name,exam_date,class,subject"), exams = [...new Set(plan.map((r: any) => S(r.exam_name)).filter(Boolean))].sort();
    const examName = S(p?.examName), cls = p?.classCode ? normClass(p.classCode) : "";
    const base: any = { exams, classes: CLASSES, examName: examName || null, classCode: cls || null, subjects: [] };
    if (!examName || !cls) return base;
    const rows = plan.filter((r: any) => S(r.exam_name) === examName && normClass(r.class) === cls);
    const [lessons, scope] = await Promise.all([fetchAll("syllabus_lessons", "class,subject,name,sort_order,target_month,item_type"), fetchAll("exam_syllabus_scope", "exam_name,class_code,subject,last_lesson_sort", (q) => q.eq("exam_name", examName))]);
    for (const subject of [...new Set(rows.map((r: any) => S(r.subject)))].sort()) {
      const ls = lessons.filter((l: any) => normClass(l.class) === cls && S(l.subject) === subject && l.item_type !== "SpokenEnglish").sort((a: any, b: any) => a.sort_order - b.sort_order);
      const sc = scope.find((x: any) => normClass(x.class_code) === cls && S(x.subject) === subject);
      base.subjects.push({ subject, examDate: S(rows.find((r: any) => S(r.subject) === subject)?.exam_date) || null, lessons: ls.map((l: any) => ({ sort: l.sort_order, name: l.name, targetMonth: l.target_month || null })), lastLessonSort: sc ? Number(sc.last_lesson_sort) : null });
    }
    return base;
  };
  handlers.rdScopeSave = async ([p], who) => {
    guard(who);
    const examName = S(p?.examName).slice(0, 80), cls = normClass(p?.classCode), items: any[] = Array.isArray(p?.items) ? p.items : [];
    if (!examName || !CLASSES.includes(cls)) throw new Error("Choose an exam and a class."); if (!items.length || items.length > 40) throw new Error("Nothing to save.");
    const plan = (await fetchAll("exam_plan", "exam_name,class,subject")).filter((r: any) => S(r.exam_name) === examName && normClass(r.class) === cls);
    const lessons = (await fetchAll("syllabus_lessons", "class,subject,sort_order,item_type")).filter((l: any) => normClass(l.class) === cls && l.item_type !== "SpokenEnglish");
    const set: any[] = [], clear: string[] = [];
    for (const it of items) {
      const subject = S(it?.subject); if (!plan.some((r: any) => S(r.subject) === subject)) throw new Error(`${subject || "Subject"} is not part of ${examName} for Class ${cls}.`);
      if (it.lastLessonSort === null || it.lastLessonSort === "" || it.lastLessonSort === undefined) { clear.push(subject); continue; }
      const n = Number(it.lastLessonSort); if (!Number.isFinite(n) || !lessons.some((l: any) => S(l.subject) === subject && Number(l.sort_order) === n)) throw new Error(`Pick a lesson from the ${subject} syllabus.`);
      set.push({ exam_name: examName, class_code: cls, subject, last_lesson_sort: n, set_by: S(who.name), set_at: new Date().toISOString() });
    }
    if (set.length) must(await db.from("exam_syllabus_scope").upsert(set, { onConflict: "exam_name,class_code,subject" }), "scope");
    for (const subject of clear) must(await db.from("exam_syllabus_scope").delete().eq("exam_name", examName).eq("class_code", cls).eq("subject", subject), "scope");
    const { error } = await db.rpc("audit", { p_module: "ManagementHome", p_user: S(who.name), p_action: "SET_EXAM_SCOPE", p_entity: "exam_syllabus_scope", p_entity_id: `${examName}|${cls}`, p_prev: null, p_new: { set: set.map((x) => `${x.subject}≤${x.last_lesson_sort}`), cleared: clear } });
    if (error) throw new Error("Audit log failed: " + error.message);
    return { set: set.length, cleared: clear.length };
  };
  // FLN ladder: the five steps per class and domain, and the expected (grade-level) step. Management can adjust the expected step.
  handlers.rdFlnLadder = async (_a, who) => {
    guard(who);
    const comps = await fetchAll("sg_competencies", "id,code,name", (q) => q.in("code", FLN_CODES));
    const gr = comps.length ? await fetchAll("sg_competency_grades", "competency_id,class_code,l1,l2,l3,l4,l5,expected_level", (q) => q.in("competency_id", comps.map((c: any) => c.id))) : [];
    return { available: comps.length > 0, reason: comps.length ? "" : "The FLN ladder is not installed yet.", classes: FLN_CLASSES, defaults: FLN_EXPECTED_DEFAULT,
      domains: FLN_CODES.map((code) => { const c = comps.find((x: any) => x.code === code); return c ? { code, name: c.name, byClass: Object.fromEntries(FLN_CLASSES.map((cl) => { const g = gr.find((x: any) => x.competency_id === c.id && normClass(x.class_code) === cl); return [cl, g ? { steps: [g.l1, g.l2, g.l3, g.l4, g.l5], expected: Number(g.expected_level) || FLN_EXPECTED_DEFAULT[cl] } : null]; })) } : null; }).filter(Boolean),
      note: "Step wording and expected steps are the school's own proposal. They have not been checked against SCERT/NIPUN or textbook documents and need review by the class teachers." };
  };
  handlers.rdFlnExpectSave = async ([p], who) => {
    guard(who);
    const items: any[] = Array.isArray(p?.items) ? p.items : []; if (!items.length || items.length > 50) throw new Error("Nothing to save.");
    const comps = await fetchAll("sg_competencies", "id,code", (q) => q.in("code", FLN_CODES)), idOf = new Map(comps.map((c: any) => [c.code, c.id]));
    let n = 0;
    for (const it of items) {
      const cl = normClass(it?.classCode), code = S(it?.code), step = Number(it?.expected), cid = idOf.get(code);
      if (!FLN_CLASSES.includes(cl) || !cid || !Number.isInteger(step) || step < 1 || step > 5) throw new Error("Invalid class, skill or step.");
      const { data, error } = await db.from("sg_competency_grades").update({ expected_level: step }).eq("competency_id", cid).eq("class_code", cl).select("competency_id");
      if (error) throw new Error("Save failed: " + error.message); if (!data || !data.length) throw new Error("No ladder row for Class " + cl + " " + code); n++;
    }
    const { error: ae } = await db.rpc("audit", { p_module: "ManagementHome", p_user: S(who.name), p_action: "SET_FLN_EXPECTED_STEP", p_entity: "sg_competency_grades", p_entity_id: String(n), p_prev: null, p_new: { items: items.map((i) => `${i.classCode}/${i.code}=${i.expected}`) } });
    if (ae) throw new Error("Audit log failed: " + ae.message);
    return { saved: n };
  };
  handlers.rdExamMapConfirm = async ([p], who) => {
    guard(who);
    const items: any[] = Array.isArray(p?.items) ? p.items : [];
    if (!items.length || items.length > 60) throw new Error("Nothing to confirm.");
    const stamp = new Date().toISOString(), by = S(who.name), out: any[] = [];
    for (const it of items) {
      const name = S(it.plan_exam_name).slice(0, 80), bucket = S(it.bucket).slice(0, 20); if (!name || !bucket) throw new Error("Exam name and bucket are required.");
      out.push({ plan_exam_name: name, bucket, confirmed: true, confirmed_by: by, confirmed_at: stamp });
    }
    must(await db.from("exam_bucket_map").upsert(out, { onConflict: "plan_exam_name" }), "mapping");
    const { error } = await db.rpc("audit", { p_module: "ManagementHome", p_user: by, p_action: "CONFIRM_EXAM_MAP", p_entity: "exam_bucket_map", p_entity_id: String(out.length), p_prev: null, p_new: { items: out.map((o) => `${o.plan_exam_name}→${o.bucket}`) } });
    if (error) throw new Error("Audit log failed: " + error.message);
    return { confirmed: out.length };
  };

  // ---- Teacher: own responsibilities only ----
  async function me(who: any) {
    if (!who) return null;
    const r = who.id ? await db.from("users").select("id,name,role,is_active").eq("id", who.id).maybeSingle() : await db.from("users").select("id,name,role,is_active").eq("name", S(who.name)).maybeSingle();
    const u = r?.data; return u && u.is_active !== false ? u : null;
  }
  handlers.rdMyWork = async (_a, who) => {
    const u = await me(who); if (!u) throw new Error("Not allowed.");
    if (who?.permissions && who.permissions["Management Intelligence"] === false && who?.permissions["Student Growth"] === false) throw new Error("Module switched off for this user.");
    const t = today(), ppl = await people(), mine = (ppl.ts.scopes as Scope[]).filter((s) => s.userId === u.id);
    const inChargeOf = mine.filter((s) => s.role === "IN_CHARGE").map((s) => s.classCode), subjects = mine.filter((s) => s.role === "SUBJECT").flatMap((s) => s.subjects.map((sub) => ({ classCode: s.classCode, subject: sub })));
    const out: any = { user: { id: u.id, name: u.name }, today: t, inChargeOf, subjects, attendance: null, marks: null, syllabus: null, tasks: [] };
    if (inChargeOf.length) {
      const a = await safe(() => attendanceSection({ from: addDays(t, -14) }));
      if (a) out.attendance = { missing: [...a.today, ...a.recent].filter((m: any) => inChargeOf.includes(m.classCode)), expectedWindow: "last 14 days" };
    }
    if (subjects.length) {
      const key = (c: string, s: string) => c + "|" + s.toLowerCase(), want = new Set(subjects.map((x) => key(x.classCode, x.subject)));
      const m = await safe(marksSection); if (m?.available) out.marks = (m.rows as any[]).filter((r) => want.has(key(r.classCode, r.subject)));
      const sy = await safe(syllabusSection); if (sy?.available) out.syllabus = (sy.rows as any[]).filter((r) => want.has(key(r.classCode, r.subject)));
    }
    for (const c of inChargeOf) if (FLN_CLASSES.includes(c)) out.tasks.push({ type: "FLN", classCode: c, label: `FLN check — ${c === "Nursery" ? c : "Class " + c}` });
    return out;
  };
  return { handlers, sections: { attendanceSection, marksSection, syllabusSection, feeSection, spokenSection, flnSection }, today };
}
