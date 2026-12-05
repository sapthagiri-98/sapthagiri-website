// =============================================================================
// mi-service.ts — handlers for Management Intelligence + weekly verification.
// SECURITY: identity comes from `who` (session token -> whoami). Teachers may only read/write verifications for
// (class, area) pairs that resolve to THEIR user id (class_incharge, or exact-name / alias match in hw_timetable).
// Everything else (dashboard, settings, actions, runs, reports) is Management-only. Existing tables are only SELECTed;
// only mi_* tables are written. `render` (PDF/PPTX) is injected so it can be tested and swapped (Deno vs Node fallback).
// =============================================================================
import {
  CLASSES, AREAS, normClass, mergeSettings, validateSettings, DEFAULT_SETTINGS, weekOf, prevWeek, lastCompletedWeek, istDate, istTime, dow,
  isWeekOpenForVerification, inferSessions, attendanceAnalysis, attendanceBand, examAnalysis, syllabusAnalysis, homeworkAnalysis, feeAnalysis,
  teacherScopes, workState, actionSummary, effectiveStatus, isOpenAction, classLabel, Metric, Scope, Area, Settings,
} from "./mi-engine.ts";

const S = (v: any) => (v == null ? "" : String(v)).trim();
const clip = (v: any, n: number) => S(v).slice(0, n);
const isIso = (s: any) => /^\d{4}-\d{2}-\d{2}$/.test(S(s)) && !isNaN(Date.parse(S(s)));
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const STALE_MIN = 30;
export type Renderer = (model: any) => Promise<{ pdf: Uint8Array; pptx: Uint8Array }>;

export function createMiService(db: any, opts: { now?: () => Date; render?: Renderer } = {}) {
  const now = opts.now || (() => new Date());
  const must = (r: any, what: string) => { if (r?.error) throw new Error(`${what}: ${r.error.message}`); return r?.data; };
  const isAdmin = (who: any) => !!who && who.role === "Management";
  const requireAdmin = (who: any) => { if (!isAdmin(who)) throw new Error("Management only."); };
  const verifOff = (who: any) => !!(who?.permissions && who.permissions["Weekly Verification"] === false);
  const moduleOff = (who: any) => !!(who?.permissions && who.permissions["Management Intelligence"] === false);
  const audit = async (who: any, action: string, entity: string, id: any, prev: any, next: any) => {
    const { error } = await db.rpc("audit", { p_module: "ManagementIntelligence", p_user: S(who?.name), p_action: action, p_entity: entity, p_entity_id: S(id), p_prev: prev ?? null, p_new: next ?? null });
    if (error) throw new Error("Audit log failed, action not completed: " + error.message);
  };
  async function fetchAll(table: string, cols: string, f: (q: any) => any = (q) => q): Promise<any[]> {
    const out: any[] = [];
    for (let from = 0; ; from += 1000) { const r = must(await f(db.from(table).select(cols)).order("id", { ascending: true }).range(from, from + 999), table) || []; out.push(...r); if (r.length < 1000) break; }   // stable order for paging (D-009)
    return out;
  }
  async function currentYear() { const r = await db.from("fee_settings").select("value").eq("key", "CurrentYear").maybeSingle(); return S(r?.data?.value) || "2026-27"; }
  async function settings(): Promise<Settings> { const r = await db.from("mi_settings").select("value").eq("key", "config").maybeSingle(); return mergeSettings(r?.data?.value); }
  const parseWeek = (v: any) => { const d = isIso(v) ? S(v) : istDate(now()); return weekOf(d); };

  // ------------------------------------------------------------------ collection
  async function collect(week: { start: string; end: string }) {
    const s = await settings(), year = await currentYear(), pw = prevWeek(week.start);
    const histFrom = addDays(week.start, -35);
    const [att, holidays, marks, lessons, prog, hwE, hwT, users, inch, alias] = await Promise.all([
      fetchAll("attendance_records", "student_uuid,class,att_date,session,status,marked_at", (q) => q.gte("att_date", histFrom).lte("att_date", week.end)),
      fetchAll("holidays", "date_from,date_to,classes,session,reason"),
      fetchAll("exam_marks", "class,student_id,student_name,bucket,component,subject,scored,max,absent,entered_at"),
      fetchAll("syllabus_lessons", "class,item_type"),
      fetchAll("syllabus_lesson_progress", "class,state,completed_on,updated_at"),
      fetchAll("homework_entries", "entry_date,class,subject", (q) => q.gte("entry_date", pw.start).lte("entry_date", week.end)),
      fetchAll("hw_timetable", "class,weekday,subject,teacher_name,is_activity"),
      fetchAll("users", "id,name,role,is_active"),
      fetchAll("class_incharge", "class_code,user_id", (q) => q.eq("active", true)),
      fetchAll("teacher_aliases", "alias_name,user_id"),
    ]);
    const sessions = inferSessions(att.filter((r: any) => r.att_date < week.start));
    const A = attendanceAnalysis(att, week, holidays, sessions, s), AP = attendanceAnalysis(att, pw, holidays, sessions, s);
    const E = examAnalysis(marks, s);
    const lessonsByClass: Record<string, number> = {}; for (const l of lessons) lessonsByClass[normClass(l.class)] = (lessonsByClass[normClass(l.class)] || 0) + 1;
    const SY = syllabusAnalysis(lessonsByClass, prog, week);
    const HW = homeworkAnalysis(hwE, hwT, week, holidays);
    // fees (aggregate only). Fee data is optional: if the fee tables are unreadable the section is omitted, not zero-filled.
    let FEE: any = null;
    try {
      const charges = await fetchAll("fee_charges", "student_id,academic_year,amount", (q) => q.eq("academic_year", year));
      const pays = await fetchAll("fee_payments", "id,student_id,receipt_year,pay_date,amount,void");
      const allocs = await fetchAll("fee_payment_allocations", "payment_id,amount");
      const contacts = await fetchAll("fu_contacts", "contacted_on,outcome,promised_on");
      FEE = feeAnalysis({ year, week, charges, payments: pays, allocations: allocs, studentClass: {}, contacts, weekEnd: week.end });
    } catch { FEE = null; }
    // aggregate-only student-growth information (no names, no per-student levels)
    let SG: any = null;
    try {
      const tasks = await fetchAll("sg_tasks", "status", (q) => q.eq("academic_year", year));
      if (tasks.length) SG = { tasks: tasks.length, done: tasks.filter((t: any) => t.status === "DONE").length, absent: tasks.filter((t: any) => t.status === "ABSENT").length, pending: tasks.filter((t: any) => t.status === "PENDING").length };
    } catch { SG = null; }
    const ts = teacherScopes(users, inch, hwT, alias);
    const feats = { att: A, hw: HW, exam: E, syl: SY, s, sessions };
    return { s, year, week, prev: pw, holidays, sessions, A, AP, E, SY, HW, FEE, SG, ts, feats };
  }

  async function verificationsOf(weekStart: string) { return fetchAll("mi_verifications", "id,week_start,teacher_id,teacher_name,class_code,area,status,note,submitted_at", (q) => q.eq("week_start", weekStart)); }

  // ------------------------------------------------------------------ derive metrics / findings / responsibilities
  function buildMetrics(c: any, vers: any[]): Metric[] {
    const m: Metric[] = []; const { A, AP, E, SY, HW, FEE, s } = c; const p = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
    const att = "attendance_records", f = "present marks / (present + absent marks), Mon–Sat, Sundays and holidays excluded";
    let tp = 0, ta = 0;
    for (const cl of CLASSES) { const x = A.byClass[cl]; if (!x) continue; tp += x.p; ta += x.a; m.push({ key: "attendance_pct", scope: "class", scope_id: cl, value: p(x.p, x.p + x.a), numerator: x.p, denominator: x.p + x.a, unit: "%", formula: f, source_table: att, verification: "SYSTEM" }); }
    if (tp + ta) m.push({ key: "attendance_pct", scope: "school", scope_id: "", value: p(tp, tp + ta), numerator: tp, denominator: tp + ta, unit: "%", formula: f, source_table: att, verification: "SYSTEM" });
    let pp = 0, pa = 0; for (const cl of CLASSES) { const x = AP.byClass[cl]; if (x) { pp += x.p; pa += x.a; } }
    if (pp + pa) m.push({ key: "attendance_pct_prev_week", scope: "school", scope_id: "", value: p(pp, pp + pa), numerator: pp, denominator: pp + pa, unit: "%", formula: f + " (previous week)", source_table: att, verification: "SYSTEM" });
    if (A.expected) m.push({ key: "attendance_sessions_marked", scope: "school", scope_id: "", value: p(A.expected - A.missing.length, A.expected), numerator: A.expected - A.missing.length, denominator: A.expected, unit: "%", formula: "expected class-sessions with a record / expected class-sessions (expected = sessions the class normally marks, working days only)", source_table: att, verification: "SYSTEM" });
    if (A.marked) m.push({ key: "attendance_marked_late", scope: "school", scope_id: "", value: A.late, numerator: A.late, denominator: A.marked, unit: "sessions", formula: "sessions whose marked_at (IST date) is later than the attendance date", source_table: att, verification: "SYSTEM" });
    m.push({ key: "repeated_absence_students", scope: "school", scope_id: "", value: A.repeated.length, unit: "students", formula: `students absent on >= ${s.repeatedAbsenceDays} days this week (count only)`, source_table: att, verification: "SYSTEM" });
    for (const [cl, x] of Object.entries(E.byClass) as any) m.push({ key: "marks_avg_pct", scope: "class", scope_id: cl, value: x.p, numerator: x.a, denominator: x.b, unit: "%", formula: "sum(scored) / sum(max) over scored, non-absent rows (year to date)", source_table: "exam_marks", verification: "SYSTEM" });
    if (E.total) m.push({ key: "marks_entry_complete", scope: "school", scope_id: "", value: p(E.entered, E.total), numerator: E.entered, denominator: E.total, unit: "%", formula: "rows with a score or absent flag / all rows", source_table: "exam_marks", verification: "SYSTEM" });
    m.push({ key: "marks_declining_students", scope: "school", scope_id: "", value: E.declining.length, unit: "students", formula: `students whose average fell >= ${s.marksDropPts} pts between their last two exam buckets (count only)`, source_table: "exam_marks", verification: "SYSTEM" });
    for (const cl of CLASSES) { const t = SY.lessons[cl]; if (!t) continue; const d = SY.done[cl] || 0; m.push({ key: "syllabus_done_pct", scope: "class", scope_id: cl, value: p(d, t), numerator: d, denominator: t, unit: "%", formula: "lessons with state TRUE / lessons in syllabus_lessons", source_table: "syllabus_lesson_progress", verification: "SYSTEM" }); }
    for (const cl of CLASSES) { const h = HW[cl]; if (h?.hasTimetable && h.expected) m.push({ key: "homework_coverage_pct", scope: "class", scope_id: cl, value: p(h.recorded, h.expected), numerator: h.recorded, denominator: h.expected, unit: "%", formula: "timetable subject-days with a homework entry / timetable subject-days (working days)", source_table: "homework_entries", verification: "SYSTEM" }); }
    if (FEE) {
      const fe = (key: string, value: number, formula: string, unit = "INR") => m.push({ key, scope: "school", scope_id: "", value, unit, formula, source_table: "fee_payments", verification: "SYSTEM" });
      fe("fee_collected_week", FEE.weekCollected, "sum(amount) of non-void payments dated in the week"); fe("fee_collected_year", FEE.yearCollected, "sum(amount) of non-void payments for the receipt year");
      fe("fee_outstanding", FEE.outstanding, "sum over students of max(0, charges − non-void payments), current year"); fe("fee_students_with_dues", FEE.studentsWithDue, "students whose charges exceed payments", "students");
      fe("fee_void_week_count", FEE.voidedWeek.count, "void payments dated in the week (kept separate from collections)", "receipts"); fe("fee_void_week_amount", FEE.voidedWeek.amount, "sum of void payment amounts in the week");
      fe("fee_allocation_mismatch", FEE.allocIssues, "non-void payments whose allocations do not add up to the amount", "receipts");
      m.push({ key: "fee_followups_week", scope: "school", scope_id: "", value: FEE.followupsWeek, unit: "contacts", formula: "fu_contacts logged in the week", source_table: "fu_contacts", verification: "SYSTEM" });
    }
    if (c.SG) m.push({ key: "growth_assessment_completion", scope: "school", scope_id: "", value: p(c.SG.done + c.SG.absent, c.SG.tasks), numerator: c.SG.done + c.SG.absent, denominator: c.SG.tasks, unit: "%", formula: "(DONE + ABSENT) tasks / all generated tasks; aggregate only", source_table: "sg_tasks", verification: "SYSTEM" });
    // verification coverage: only counts teachers' own confirmations
    const exp = c.ts.scopes.reduce((n: number, sc: Scope) => n + sc.areas.length, 0), got = vers.length;
    if (exp) m.push({ key: "verification_rate", scope: "school", scope_id: "", value: p(got, exp), numerator: got, denominator: exp, unit: "%", formula: "submitted weekly verifications / expected (teacher × class × area); missing = UNVERIFIED, not incomplete", source_table: "mi_verifications", verification: "VERIFIED" });
    return m;
  }

  function responsibilities(c: any, vers: any[]) {
    const out: any[] = [];
    for (const sc of c.ts.scopes as Scope[]) for (const area of sc.areas) {
      const v = vers.find((x: any) => x.teacher_id === sc.userId && x.class_code === sc.classCode && x.area === area);
      const w = workState(area, sc.classCode, c.feats);
      out.push({ userId: sc.userId, teacher: sc.name, classCode: sc.classCode, role: sc.role, subjects: sc.subjects, area, data: w, verification: v ? v.status : "UNVERIFIED", note: v?.note || "" });
    }
    return out;
  }

  function buildFindings(c: any, vers: any[], resp: any[]) {
    const f: any[] = []; const { s, A, AP, E, HW, FEE } = c; const add = (rule_key: string, kind: string, severity: string, title: string, detail = "", scope = "school", scope_id = "", evidence: any = null) => f.push({ rule_key, kind, severity, scope, scope_id, title, detail, evidence });
    for (const cl of CLASSES) { const x = A.byClass[cl]; if (!x) continue; const pc = x.p + x.a ? (x.p / (x.p + x.a)) * 100 : null, b = attendanceBand(pc, s.thresholds); if (b !== "OK" && b !== "NO_DATA") add("att_band", "FACT", b, `${classLabel(cl)} attendance ${Math.round(pc! * 10) / 10}%`, `Below the ${b.toLowerCase()} threshold (${s.thresholds[b === "ATTENTION" ? "attention" : b === "HIGH" ? "high" : "critical"]}%).`, "class", cl, { present: x.p, absent: x.a }); }
    if (A.missing.length) add("att_missing", "FACT", A.missing.length > 6 ? "HIGH" : "ATTENTION", `${A.missing.length} expected attendance session(s) have no record`, A.missing.slice(0, 12).map((m: any) => `${m.classCode} ${m.date} ${m.session}`).join("; "), "school", "", { count: A.missing.length });
    if (A.repeated.length) add("att_repeated", "FACT", "ATTENTION", `${A.repeated.length} student(s) absent ${s.repeatedAbsenceDays}+ days this week`, "Counts only; class in-charges can see names in the attendance module.");
    const wA = c.A.byClass, pt = (o: any) => { let a = 0, b = 0; for (const k of Object.keys(o)) { a += o[k].p; b += o[k].p + o[k].a; } return b ? (a / b) * 100 : null; };
    const now_ = pt(wA), was = pt(AP.byClass); if (now_ != null && was != null && was - now_ >= s.attendanceDropPts) add("att_drop", "FACT", "HIGH", `School attendance fell ${Math.round((was - now_) * 10) / 10} pts week on week`, `${Math.round(was * 10) / 10}% → ${Math.round(now_ * 10) / 10}%`);
    if (E.missing.length) add("marks_missing", "DATA_QUALITY", "ATTENTION", `${E.missing.length} exam mark row(s) have no score and are not marked absent`, "Data-quality warning: scores may simply not be entered yet.", "school", "", { byClass: E.missingByClass });
    if (E.declining.length) add("marks_declining", "FACT", "ATTENTION", `${E.declining.length} student(s) dropped ${s.marksDropPts}+ pts between their last two exams`, "For review, not judgement; names are in the Examinations module.");
    for (const cl of CLASSES) { const h = HW[cl]; if (h?.hasTimetable && h.expected && (h.recorded / h.expected) * 100 < s.homeworkCoveragePct) add("hw_low", "FACT", h.recorded === 0 ? "HIGH" : "ATTENTION", `${classLabel(cl)}: homework recorded for ${h.recorded} of ${h.expected} timetable slots`, "", "class", cl, h); }
    if (FEE?.allocIssues) add("fee_alloc", "DATA_QUALITY", "ATTENTION", `${FEE.allocIssues} payment(s) whose allocations do not match the amount`, "Fee data-quality warning; no money is changed by this report.");
    if (FEE?.voidedWeek.count) add("fee_void", "FACT", "INFO", `${FEE.voidedWeek.count} receipt(s) voided this week (Rs ${FEE.voidedWeek.amount})`, "Voids are excluded from collections.");
    for (const u of c.ts.unmatched) add("teacher_unmapped", "DATA_QUALITY", "INFO", `Timetable teacher "${u.name}" is not linked to a user`, `${u.slots} slot(s) are not assigned to anyone for verification. Add a teacher alias to include them.`, "school", "", u);
    const unv = resp.filter((r) => r.verification === "UNVERIFIED").length;
    if (unv) add("unverified", "FACT", "ATTENTION", `${unv} responsibilit${unv === 1 ? "y is" : "ies are"} UNVERIFIED`, "Not verified by the teacher; this does not mean the work was not done.");
    const issues = resp.filter((r) => r.verification === "ISSUE" || r.verification === "MISSED").length;
    if (issues) add("verif_issue", "FACT", "HIGH", `${issues} responsibilit${issues === 1 ? "y" : "ies"} reported missed or flagged by teachers`);
    for (const cl of CLASSES) if (!(c.sessions[cl] || []).length && A.byClass[cl] === undefined) add("att_no_history", "DATA_QUALITY", "INFO", `${classLabel(cl)}: no attendance history to define expected sessions`, "", "class", cl);
    // suggestions are derived, labelled, and never presented as facts
    if (f.some((x) => x.rule_key === "att_missing")) add("sg_att", "SUGGESTION", "INFO", "Suggestion: remind class in-charges to mark every session before leaving", "Rule-based suggestion from the missing-session fact above.");
    if (unv) add("sg_verify", "SUGGESTION", "INFO", "Suggestion: ask unverified teachers to complete weekly verification on their phone", "Rule-based suggestion.");
    return f;
  }

  // ------------------------------------------------------------------ handlers
  const handlers: Record<string, (args: any[], who: any) => Promise<any>> = {
    async miWhoAmI(_a, who) {
      const sc = (await collectScopesFor(who)).length;
      return { id: who?.id, name: who?.name, role: who?.role, isAdmin: isAdmin(who), hasVerification: sc > 0 && !verifOff(who), moduleOff: moduleOff(who), verificationOff: verifOff(who) };
    },
    async miGetSettings(_a, who) { requireAdmin(who); return { settings: await settings(), defaults: DEFAULT_SETTINGS }; },
    async miSaveSettings([v], who) {
      requireAdmin(who); const next = mergeSettings(v); validateSettings(next);
      const prev = await settings();
      must(await db.from("mi_settings").upsert({ key: "config", value: next, updated_by: S(who.name), updated_at: now().toISOString() }, { onConflict: "key" }), "Save settings");
      await audit(who, "SAVE_SETTINGS", "mi_settings", "config", prev, next); return next;
    },
    async miDashboard([weekStart], who) {
      requireAdmin(who); if (moduleOff(who)) throw new Error("Module switched off for this user.");
      const week = parseWeek(weekStart), c = await collect(week), vers = await verificationsOf(week.start), resp = responsibilities(c, vers);
      const metrics = buildMetrics(c, vers), findings = buildFindings(c, vers, resp);
      const acts = await actionRows(), asum = actionSummary(acts, istDate(now()), week);
      return { week, metrics, findings, responsibilities: resp, actions: asum, sg: c.SG, unmatchedTeachers: c.ts.unmatched, thresholds: c.s.thresholds, live: true, note: "Live view; the Saturday report stores an immutable snapshot." };
    },
    async miMyVerifications([weekStart], who) {
      if (verifOff(who)) throw new Error("Weekly Verification is switched off for this user.");
      const week = parseWeek(weekStart), mine = await collectScopesFor(who);
      if (!mine.length) return { week, open: false, items: [], note: "No class or subject responsibilities are linked to your account." };
      const s = await settings(), c = await collect(week), vers = (await verificationsOf(week.start)).filter((v: any) => v.teacher_id === who.id);
      const items: any[] = [];
      for (const sc of mine) for (const area of sc.areas) {
        const v = vers.find((x: any) => x.class_code === sc.classCode && x.area === area);
        items.push({ classCode: sc.classCode, area, role: sc.role, subjects: sc.subjects, data: workState(area as Area, sc.classCode, c.feats), status: v ? v.status : "UNVERIFIED", note: v?.note || "", submittedAt: v?.submitted_at || null });
      }
      return { week, open: isWeekOpenForVerification(now(), week.start, s.verifyCloseTime), closes: `Saturday ${s.verifyCloseTime} IST`, items };
    },
    async miSubmitVerification([a], who) {
      if (!who?.id) throw new Error("Not signed in."); if (verifOff(who)) throw new Error("Weekly Verification is switched off for this user.");
      const week = parseWeek(a?.weekStart), s = await settings();
      if (!isWeekOpenForVerification(now(), week.start, s.verifyCloseTime)) throw new Error(`The verification window for this week is closed (Saturday ${s.verifyCloseTime} IST). Unverified items are reported as UNVERIFIED.`);
      const classCode = normClass(a?.classCode), area = S(a?.area).toUpperCase(), status = S(a?.status).toUpperCase(), note = clip(a?.note, 500);
      if (!(AREAS as readonly string[]).includes(area)) throw new Error("Unknown area.");
      if (!["CONFIRMED", "MISSED", "EXPLAINED", "ISSUE"].includes(status)) throw new Error("Unknown status.");
      if (status !== "CONFIRMED" && !note) throw new Error("A note is required unless you confirm.");
      const mine = await collectScopesFor(who);                      // server-side: the browser's ids are only checked against this
      if (!mine.some((sc: Scope) => sc.classCode === classCode && sc.areas.includes(area as Area))) throw new Error("This class/area is not one of your responsibilities.");
      const ex = (await db.from("mi_verifications").select("id,status,note").eq("week_start", week.start).eq("teacher_id", who.id).eq("class_code", classCode).eq("area", area).maybeSingle())?.data;
      const row = { week_start: week.start, teacher_id: who.id, teacher_name: S(who.name), class_code: classCode, area, status, note: note || null, updated_at: now().toISOString() };
      if (ex) must(await db.from("mi_verifications").update(row).eq("id", ex.id), "Update verification"); else must(await db.from("mi_verifications").insert(row), "Save verification");
      await audit(who, ex ? "UPDATE_VERIFICATION" : "SUBMIT_VERIFICATION", "mi_verifications", `${week.start}|${classCode}|${area}`, ex ? { status: ex.status, note: ex.note } : null, { status, note });
      return { saved: true, classCode, area, status };
    },
    async miActions([filter], who) {
      requireAdmin(who); const week = weekOf(istDate(now())), rows = await actionRows(), today = istDate(now());
      const out = rows.map((a: any) => ({ ...a, effective: effectiveStatus(a, today) })).filter((a: any) => !filter || filter === "ALL" || (filter === "OPEN" ? isOpenAction(a) || a.effective === "OVERDUE" : a.effective === filter));
      return { actions: out, summary: actionSummary(rows, today, week).counts };
    },
    async miActionHistory([id], who) { requireAdmin(who); return must(await db.from("mi_action_history").select("from_status,to_status,remark,changed_by,changed_at").eq("action_id", Number(id)).order("changed_at", { ascending: true }), "History") || []; },
    async miSaveAction([a], who) {
      requireAdmin(who); const desc = clip(a?.description, 500); if (!desc) throw new Error("Description is required.");
      const priority = S(a?.priority || "MEDIUM").toUpperCase(); if (!["LOW", "MEDIUM", "HIGH", "URGENT"].includes(priority)) throw new Error("Bad priority.");
      if (a?.dueDate && !isIso(a.dueDate)) throw new Error("Bad due date.");
      let owner: any = null; if (a?.ownerUserId) { owner = (await db.from("users").select("id,name,is_active").eq("id", Number(a.ownerUserId)).maybeSingle())?.data; if (!owner || owner.is_active === false) throw new Error("Owner not found."); }
      const meetingWeek = a?.meetingWeek && isIso(a.meetingWeek) ? weekOf(a.meetingWeek).start : weekOf(istDate(now())).start;
      const row = { description: desc, owner_user_id: owner?.id ?? null, owner_name: owner?.name ?? (clip(a?.ownerName, 80) || null), priority, due_date: a?.dueDate || null, status: "PENDING", remarks: clip(a?.remarks, 500) || null, meeting_week: meetingWeek, created_by: S(who.name) };
      const ins = must(await db.from("mi_actions").insert(row).select().single(), "Save action");
      must(await db.from("mi_action_history").insert({ action_id: ins.id, from_status: null, to_status: "PENDING", remark: "Created", changed_by: S(who.name) }), "History");
      await audit(who, "CREATE_ACTION", "mi_actions", ins.id, null, row); return ins;
    },
    async miSetActionStatus([id, status, remark], who) {
      requireAdmin(who); status = S(status).toUpperCase(); if (!["PENDING", "IN_PROGRESS", "COMPLETED", "DEFERRED"].includes(status)) throw new Error("Bad status.");
      const cur = (await db.from("mi_actions").select("*").eq("id", Number(id)).maybeSingle())?.data; if (!cur) throw new Error("Action not found.");
      if ((status === "DEFERRED" || status === "COMPLETED") && !clip(remark, 500)) throw new Error("A remark is required to complete or defer an action.");
      const patch: any = { status, updated_at: now().toISOString(), closed_at: status === "COMPLETED" ? now().toISOString() : null }; if (clip(remark, 500)) patch.remarks = clip(remark, 500);
      must(await db.from("mi_actions").update(patch).eq("id", cur.id), "Update action");
      must(await db.from("mi_action_history").insert({ action_id: cur.id, from_status: cur.status, to_status: status, remark: clip(remark, 500) || null, changed_by: S(who.name) }), "History");
      await audit(who, "ACTION_STATUS", "mi_actions", cur.id, { status: cur.status }, { status }); return { id: cur.id, status };
    },
    async miListReports(_a, who) {
      requireAdmin(who);
      const reps = must(await db.from("mi_reports").select("week_start,kind,storage_path,size_bytes,generated_at").order("week_start", { ascending: false }), "Reports") || [];
      const out: any[] = []; for (const r of reps.slice(0, 40)) { const u = await db.storage.from("mi-reports").createSignedUrl(r.storage_path, 600); out.push({ ...r, url: u?.data?.signedUrl || null }); }
      const runs = must(await db.from("mi_runs").select("id,week_start,week_end,status,attempts,trigger,stage_note,error,started_at,finished_at").order("week_start", { ascending: false }), "Runs") || [];
      return { reports: out, runs: runs.slice(0, 20) };
    },
    async miSnapshots([weekStart], who) {
      requireAdmin(who); const week = parseWeek(weekStart);
      const runs = must(await db.from("mi_runs").select("id,status").eq("week_start", week.start).eq("run_type", "WEEKLY"), "Run") || [];
      if (!runs.length) return { week, snapshots: [], findings: [] };
      const id = runs[0].id;
      return { week, runId: id, status: runs[0].status, snapshots: await fetchAll("mi_snapshots", "metric_key,scope,scope_id,value,numerator,denominator,unit,formula,source_table,period_start,period_end,verification", (q) => q.eq("run_id", id)), findings: await fetchAll("mi_findings", "rule_key,kind,severity,scope,scope_id,title,detail", (q) => q.eq("run_id", id)) };
    },
    /** Weekly run. Cron: Sat 22:00 IST (+ Sunday catch-up). Manual: Management. Idempotent + resumable. */
    async miRunWeek([a], who) {
      const cron = who?.role === "System"; if (!cron) requireAdmin(who);
      const t = now(), wk = isIso(a?.weekStart) ? weekOf(S(a.weekStart)) : lastCompletedWeek(t);
      if (cron && a?.requireSchedule !== false) {
        const d = istDate(t), tm = istTime(t), okSat = dow(d) === 6 && tm >= "22:00", okSun = dow(d) === 0;
        if (!okSat && !okSun) return { skipped: true, reason: "Outside the Saturday 22:00 IST / Sunday catch-up window." };
      }
      if (!cron && istDate(t) < wk.end) throw new Error("That week has not finished yet.");
      return { ...(await runWeek(wk, cron ? (dow(istDate(t)) === 0 ? "catchup" : "cron") : "manual", who)), weekStart: wk.start };
    },
    /** GitHub Actions fallback, step 1 (System/cron only): the render model for a week already ANALYSED. Metrics + findings come from the immutable snapshots. */
    async miRenderModel([a], who) {
      if (who?.role !== "System") throw new Error("Not allowed.");
      const wk = weekOf(S(a?.weekStart)), run = (await db.from("mi_runs").select("*").eq("week_start", wk.start).eq("run_type", "WEEKLY").maybeSingle())?.data;
      if (!run) throw new Error("No run for that week; call miRunWeek first.");
      const c = await collect(wk), vers = await verificationsOf(wk.start), resp = responsibilities(c, vers), acts = await actionRows(), asum = actionSummary(acts, wk.end, wk);
      const snaps = await fetchAll("mi_snapshots", "*", (q) => q.eq("run_id", run.id)), fnd = await fetchAll("mi_findings", "*", (q) => q.eq("run_id", run.id));
      const metrics = snaps.map((x: any) => ({ key: x.metric_key, scope: x.scope, scope_id: x.scope_id, value: x.value == null ? null : Number(x.value), numerator: x.numerator, denominator: x.denominator, unit: x.unit, formula: x.formula, source_table: x.source_table, verification: x.verification }));
      return { runId: run.id, status: run.status, model: { week: wk, generatedAt: now().toISOString(), year: c.year, settings: c.s, metrics, findings: fnd, responsibilities: resp, actions: asum, decisions: acts.filter((x: any) => x.meeting_week === wk.start), growth: c.SG, fees: c.FEE, attendance: { byDay: c.A.byDay, missing: c.A.missing }, exams: { declining: c.E.declining.length, missingByClass: c.E.missingByClass }, syllabus: c.SY, homework: c.HW, unmatchedTeachers: c.ts.unmatched } };
    },
    /** GitHub Actions fallback, step 2 (System/cron only): store the externally rendered files and close the run. Idempotent. */
    async miStoreReports([a], who) {
      if (who?.role !== "System") throw new Error("Not allowed.");
      const wk = weekOf(S(a?.weekStart)), run = (await db.from("mi_runs").select("*").eq("week_start", wk.start).eq("run_type", "WEEKLY").maybeSingle())?.data;
      if (!run) throw new Error("No run for that week.");
      if (run.status === "SUCCESS") return { skipped: true, reason: "Already complete.", runId: run.id };
      const dec = (b64: string) => Uint8Array.from(atob(String(b64 || "")), (ch) => ch.charCodeAt(0));
      const files: Array<["PDF" | "PPTX", Uint8Array]> = [["PDF", dec(a?.pdfBase64)], ["PPTX", dec(a?.pptxBase64)]];
      for (const [kind, bytes] of files) {
        if (bytes.length < 100 || (kind === "PDF" && String.fromCharCode(...bytes.slice(0, 4)) !== "%PDF") || (kind === "PPTX" && (bytes[0] !== 0x50 || bytes[1] !== 0x4b))) throw new Error(kind + " payload is not a valid file.");
        const path = `${wk.start}/weekly-report-${wk.start}.${kind === "PDF" ? "pdf" : "pptx"}`;
        const r = await db.storage.from("mi-reports").upload(path, bytes, { upsert: true, contentType: kind === "PDF" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
        if (r?.error) throw new Error("Upload " + kind + ": " + r.error.message);
        const ex = (await db.from("mi_reports").select("id").eq("week_start", wk.start).eq("kind", kind).maybeSingle())?.data;
        if (!ex) must(await db.from("mi_reports").insert({ run_id: run.id, week_start: wk.start, kind, storage_path: path, size_bytes: bytes.length }), "Report row");
      }
      must(await db.from("mi_runs").update({ status: "SUCCESS", finished_at: now().toISOString(), heartbeat_at: now().toISOString(), stage_note: "PDF + PPTX stored (Actions fallback)" }).eq("id", run.id), "Run state");
      await audit({ name: "system-cron" }, "WEEKLY_REPORT", "mi_runs", run.id, null, { week: wk.start, trigger: "actions-fallback" });
      return { runId: run.id, status: "SUCCESS" };
    },
  };

  /** app.whoami() returns name/role/permissions/is_active but NOT the user id (QA defect D-002). Resolve the id from the
   *  unique user name; if the name is missing or ambiguous leave `who` without an id (every id-based path then refuses). */
  async function withId(who: any) {
    if (!who || who.id || !S(who.name)) return who;
    const r = await db.from("users").select("id").eq("name", S(who.name)).limit(2);
    const rows = r?.data || [];
    return rows.length === 1 ? { ...who, id: rows[0].id } : who;
  }
  async function collectScopesFor(who: any): Promise<Scope[]> {
    if (!who?.id) return [];
    const [users, inch, slots, alias] = await Promise.all([
      fetchAll("users", "id,name,role,is_active"), fetchAll("class_incharge", "class_code,user_id", (q) => q.eq("active", true)),
      fetchAll("hw_timetable", "class,weekday,subject,teacher_name,is_activity"), fetchAll("teacher_aliases", "alias_name,user_id"),
    ]);
    return teacherScopes(users, inch, slots, alias).scopes.filter((s) => s.userId === who.id);
  }
  async function actionRows() { return fetchAll("mi_actions", "id,description,owner_user_id,owner_name,priority,due_date,status,remarks,meeting_week,created_by,created_at,closed_at"); }

  // ------------------------------------------------------------------ the staged, resumable run
  async function runWeek(week: { start: string; end: string }, trigger: string, who: any) {
    const nowIso = now().toISOString();
    let run = (await db.from("mi_runs").select("*").eq("week_start", week.start).eq("run_type", "WEEKLY").maybeSingle())?.data;
    if (run?.status === "SUCCESS") return { skipped: true, reason: "Report for this week already generated.", runId: run.id, status: "SUCCESS" };
    if (run && run.status !== "FAILED" && (now().getTime() - new Date(run.heartbeat_at).getTime()) < STALE_MIN * 60000) return { skipped: true, reason: "A run for this week is already in progress.", runId: run.id, status: run.status };
    if (!run) {
      const ins = await db.from("mi_runs").insert({ week_start: week.start, week_end: week.end, run_type: "WEEKLY", status: "CLAIMED", trigger, started_at: nowIso, heartbeat_at: nowIso }).select().single();
      if (ins.error) { if (ins.error.code === "23505") return { skipped: true, reason: "Another run claimed this week first." }; throw new Error(ins.error.message); }
      run = ins.data;
    } else {
      must(await db.from("mi_runs").update({ attempts: (run.attempts || 1) + 1, status: run.status === "FAILED" ? "CLAIMED" : run.status, error: null, heartbeat_at: nowIso, trigger }).eq("id", run.id), "Resume run");
      run = { ...run, attempts: (run.attempts || 1) + 1 };
    }
    const setRun = async (patch: any) => must(await db.from("mi_runs").update({ heartbeat_at: now().toISOString(), ...patch }).eq("id", run.id), "Run state");
    try {
      const have = (await db.from("mi_runs").select("status").eq("id", run.id).maybeSingle())?.data?.status;
      const c = await collect(week), vers = await verificationsOf(week.start), resp = responsibilities(c, vers);
      // Stage 1+2: snapshots + findings are INSERT-ONLY (unique per run/metric/scope); a retry skips what exists
      const metrics = buildMetrics(c, vers), findings = buildFindings(c, vers, resp);
      const exSnap = new Set((await fetchAll("mi_snapshots", "metric_key,scope,scope_id", (q) => q.eq("run_id", run.id))).map((x: any) => `${x.metric_key}|${x.scope}|${x.scope_id}`));
      const newSnap = metrics.filter((m) => !exSnap.has(`${m.key}|${m.scope}|${m.scope_id}`)).map((m) => ({ run_id: run.id, week_start: week.start, metric_key: m.key, scope: m.scope, scope_id: m.scope_id, value: m.value, numerator: m.numerator ?? null, denominator: m.denominator ?? null, unit: m.unit, formula: m.formula, source_table: m.source_table, period_start: week.start, period_end: week.end, verification: m.verification }));
      if (newSnap.length) must(await db.from("mi_snapshots").insert(newSnap), "Snapshots");
      const exF = new Set((await fetchAll("mi_findings", "rule_key,scope,scope_id", (q) => q.eq("run_id", run.id))).map((x: any) => `${x.rule_key}|${x.scope}|${x.scope_id}`));
      const newF = findings.filter((x) => !exF.has(`${x.rule_key}|${x.scope}|${x.scope_id}`)).map((x) => ({ run_id: run.id, week_start: week.start, ...x }));
      if (newF.length) must(await db.from("mi_findings").insert(newF), "Findings");
      if (have === "CLAIMED" || have === "COLLECTED" || !have) await setRun({ status: "ANALYSED", stage_note: `${metrics.length} metrics, ${findings.length} findings` });
      // Stage 3: render + store
      if (!opts.render) { await setRun({ stage_note: "Analysed; renderer not available in this runtime (use the GitHub Actions fallback)." }); return { runId: run.id, status: "ANALYSED", metrics: metrics.length, findings: findings.length, rendered: false }; }
      const acts = await actionRows(), asum = actionSummary(acts, week.end, week);
      const model = { week, generatedAt: now().toISOString(), year: c.year, settings: c.s, metrics, findings, responsibilities: resp, actions: asum, decisions: acts.filter((a: any) => a.meeting_week === week.start), growth: c.SG, fees: c.FEE, attendance: { byDay: c.A.byDay, missing: c.A.missing }, exams: { declining: c.E.declining.length, missingByClass: c.E.missingByClass }, syllabus: c.SY, homework: c.HW, unmatchedTeachers: c.ts.unmatched };
      const files = await opts.render(model);
      const up = async (kind: "PDF" | "PPTX", bytes: Uint8Array) => {
        const path = `${week.start}/weekly-report-${week.start}.${kind === "PDF" ? "pdf" : "pptx"}`;
        const r = await db.storage.from("mi-reports").upload(path, bytes, { upsert: true, contentType: kind === "PDF" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
        if (r?.error) throw new Error("Upload " + kind + ": " + r.error.message);
        const ex = (await db.from("mi_reports").select("id").eq("week_start", week.start).eq("kind", kind).maybeSingle())?.data;
        if (!ex) must(await db.from("mi_reports").insert({ run_id: run.id, week_start: week.start, kind, storage_path: path, size_bytes: bytes.length }), "Report row");
      };
      await up("PDF", files.pdf); await up("PPTX", files.pptx);
      await setRun({ status: "SUCCESS", finished_at: now().toISOString(), stage_note: "PDF + PPTX stored" });
      await audit(who || { name: "system-cron" }, "WEEKLY_REPORT", "mi_runs", run.id, null, { week: week.start, trigger });
      return { runId: run.id, status: "SUCCESS", metrics: metrics.length, findings: findings.length, rendered: true };
    } catch (e: any) {
      await db.from("mi_runs").update({ status: "FAILED", error: clip(e?.message || e, 500), heartbeat_at: now().toISOString() }).eq("id", run.id);
      return { runId: run.id, status: "FAILED", error: String(e?.message || e) };
    }
  }

  return { handlers, collect, runWeek, buildMetrics, buildFindings, responsibilities, withId };
}
