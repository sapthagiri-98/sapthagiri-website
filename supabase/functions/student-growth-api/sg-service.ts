// =============================================================================
// sg-service.ts — handlers for the Student Growth Passport.
// SECURITY: identity comes from `who` (session token -> whoami). A teacher only ever sees/saves tasks whose
// (class, area, competency) resolves to THEIR user id via sg_assignments; ids supplied by the browser are only
// checked against that. Management-only: configuration, assignments, overview, reports, remarks.
// Existing tables (students, student_enrollments, users, class_incharge) are only SELECTed.
// =============================================================================
import { buildLibrary, normClass, CLASSES, LEVEL_NAMES, LEVEL_RULES } from "./sg-library.ts";
import {
  Assignment, resolveAssignee, cyclesDue, competenciesForCycle, mergeCfg, DEFAULT_CFG, isLevel, progressOf, needsSupport,
  levelDistribution, completion, latestLevels, effectiveResults, ymd, Result, lvNum,
} from "./sg-engine.ts";

const S = (v: any) => (v == null ? "" : String(v)).trim();
const clip = (v: any, n: number) => S(v).slice(0, n);
const INACTIVE_TYPES = new Set(["left", "inactive", "passed", "passed out", "transferred", "withdrawn", "tc", "tc issued"]);
const enrInactive = (e: any) => !!e?.leaving_date || INACTIVE_TYPES.has(S(e?.enrollment_type).toLowerCase());
const isIso = (s: any) => /^\d{4}-\d{2}-\d{2}$/.test(S(s)) && !isNaN(Date.parse(S(s)));
export const TEACHING_ROLES = ["Teacher", "Tutor", "Management"];

export function createStudentGrowthService(db: any, opts: { today?: () => string } = {}) {
  const today = opts.today || (() => ymd());
  const must = (r: any, what: string) => { if (r?.error) throw new Error(`${what}: ${r.error.message}`); return r?.data; };
  const isAdmin = (who: any) => !!who && who.role === "Management";
  const requireAdmin = (who: any) => { if (!isAdmin(who)) throw new Error("Management only."); };
  const moduleOff = (who: any) => !!(who?.permissions && who.permissions["Student Growth"] === false);
  const audit = async (who: any, action: string, entity: string, id: any, prev: any, next: any) => {
    const { error } = await db.rpc("audit", { p_module: "StudentGrowth", p_user: S(who?.name), p_action: action, p_entity: entity, p_entity_id: S(id), p_prev: prev ?? null, p_new: next ?? null });
    if (error) throw new Error("Audit log failed, action not completed: " + error.message);
  };
  async function fetchAll(table: string, cols: string, f: (q: any) => any = (q) => q): Promise<any[]> {
    const out: any[] = [];
    for (let from = 0; ; from += 1000) {
      const r = must(await f(db.from(table).select(cols)).order(table === "sg_competency_grades" ? "competency_id" : "id", { ascending: true }).range(from, from + 999), table) || [];   // stable order: unordered range paging can skip/duplicate rows (D-009)
      out.push(...r); if (r.length < 1000) break;
    }
    return out;
  }
  async function chunked<T>(ids: any[], size: number, fn: (p: any[]) => Promise<T[]>): Promise<T[]> {
    const o: T[] = []; for (let i = 0; i < ids.length; i += size) o.push(...(await fn(ids.slice(i, i + size)))); return o;
  }
  async function currentYear(): Promise<string> {
    const r = await db.from("fee_settings").select("value").eq("key", "CurrentYear").maybeSingle();
    return S(r?.data?.value) || "2026-27";
  }
  async function cfg() { const r = await db.from("sg_settings").select("value").eq("key", "config").maybeSingle(); return mergeCfg(r?.data?.value); }
  async function meUser(who: any) {
    if (!who) return null;
    const r = who.id ? await db.from("users").select("id,name,role,is_active").eq("id", who.id).maybeSingle()
      : await db.from("users").select("id,name,role,is_active").eq("name", S(who.name)).maybeSingle();
    const u = r?.data; return u && u.is_active !== false ? u : null;
  }

  // ---- library & lookups ----
  async function library() {
    const comps = await fetchAll("sg_competencies", "id,code,area_code,name,objective,instructions,criteria,activity,is_core,sort_order,active");
    const grades = await fetchAll("sg_competency_grades", "competency_id,class_code,l1,l2,l3,l4,activity,rotation_slot");
    const byId = new Map<number, any>(comps.map((c: any) => [c.id, c]));
    return { comps, grades, byId };
  }
  async function roster(classCode: string, year: string) {
    const enr = await fetchAll("student_enrollments", "id,student_uuid,class,enrollment_type,leaving_date,roll_number", (q) => q.eq("academic_year", year));
    // The student's LATEST enrolment row for the year decides their class (a student moved 5 -> 6 appears only in 6).
    // Filtering by class BEFORE taking the latest row made such a student appear in both classes (QA defect D-006).
    const latest: Record<string, any> = {};
    for (const e of [...enr].sort((a: any, b: any) => b.id - a.id)) { const u = S(e.student_uuid); if (u && !latest[u]) latest[u] = e; }
    const uuids = Object.keys(latest).filter((u) => normClass(latest[u].class) === classCode && !enrInactive(latest[u]));
    if (!uuids.length) return [];
    const studs = await chunked<any>(uuids, 150, async (p) => must(await db.from("students").select("student_uuid,student_id,name,is_active,roll_no").in("student_uuid", p), "students") || []);
    return studs.filter((s: any) => s.is_active !== false)
      .map((s: any) => ({ uuid: S(s.student_uuid), name: S(s.name), roll: S(latest[S(s.student_uuid)]?.roll_number || s.roll_no), studentId: S(s.student_id) }))
      .sort((a: any, b: any) => (Number(a.roll) || 9e9) - (Number(b.roll) || 9e9) || a.name.localeCompare(b.name));
  }
  async function assignmentsOf(year: string): Promise<(Assignment & { id: number; user_name: string; area_code: string })[]> {
    return await fetchAll("sg_assignments", "id,academic_year,class_code,area_code,competency_id,user_id,user_name,valid_from,valid_to,note", (q) => q.eq("academic_year", year));
  }
  async function openCycles(year: string, t: string) {
    const cs = await fetchAll("sg_cycles", "id,academic_year,kind,period_key,label,opens_on,closes_on,rotation_index", (q) => q.eq("academic_year", year));
    return cs.filter((c: any) => !String(c.period_key || "").startsWith("FLN-") && c.opens_on <= t && c.closes_on >= t).sort((a: any, b: any) => a.opens_on.localeCompare(b.opens_on));
  }

  // ======================= handlers =======================
  const handlers: Record<string, (args: any[], who: any) => Promise<any>> = {};

  handlers.sgWhoAmI = async (_a, who) => {
    const year = await currentYear(), t = today();
    if (isAdmin(who)) return { isAdmin: true, canAssess: true, year, today: t, levels: LEVEL_NAMES, rules: LEVEL_RULES };
    if (moduleOff(who)) return { isAdmin: false, canAssess: false, year, today: t };
    const u = await meUser(who);
    const mine = u ? (await assignmentsOf(year)).filter((a) => a.user_id === u.id && a.valid_from <= t && (!a.valid_to || a.valid_to >= t)) : [];
    return { isAdmin: false, canAssess: mine.length > 0, year, today: t, levels: LEVEL_NAMES, rules: LEVEL_RULES };
  };

  handlers.sgSeedLibrary = async (_a, who) => {
    requireAdmin(who);
    const have = must(await db.from("sg_competencies").select("id").limit(1), "library") || [];
    if (have.length) return { seeded: false, message: "Library already present; not modified." };
    const lib = buildLibrary((await cfg()).rotationGroups);
    must(await db.from("sg_areas").upsert(lib.areas.map((a) => ({ ...a, active: true })), { onConflict: "code", ignoreDuplicates: true }), "areas");
    must(await db.from("sg_competencies").insert(lib.competencies), "competencies");
    const idByCode = new Map<string, number>((must(await db.from("sg_competencies").select("id,code"), "competencies") || []).map((c: any) => [c.code, c.id]));
    const rows = lib.grades.map((g) => ({ competency_id: idByCode.get(g.competency_code), class_code: g.class_code, l1: g.l1, l2: g.l2, l3: g.l3, l4: g.l4, activity: g.activity, rotation_slot: g.rotation_slot }));
    for (let i = 0; i < rows.length; i += 400) must(await db.from("sg_competency_grades").insert(rows.slice(i, i + 400)), "grades");
    await audit(who, "SEED_LIBRARY", "sg_competencies", "all", null, { competencies: lib.competencies.length, gradeRows: rows.length });
    return { seeded: true, competencies: lib.competencies.length, gradeRows: rows.length };
  };

  handlers.sgGetConfig = async (_a, who) => { requireAdmin(who); return { config: await cfg(), defaults: DEFAULT_CFG, year: await currentYear() }; };
  handlers.sgSaveConfig = async ([c], who) => {
    requireAdmin(who);
    const n = mergeCfg(c);
    for (const d of [n.rolloutStart, n.yearStart, n.yearEnd, ...n.termEnds]) if (!isIso(d)) throw new Error("Dates must be YYYY-MM-DD.");
    if (!(n.rotationGroups >= 1 && n.rotationGroups <= 6)) throw new Error("Rotation groups must be 1-6.");
    if (!(n.windowDays >= 3 && n.windowDays <= 60)) throw new Error("Window days must be 3-60.");
    const prev = await cfg();
    must(await db.from("sg_settings").upsert({ key: "config", value: n, updated_by: S(who.name), updated_at: new Date().toISOString() }, { onConflict: "key" }), "config");
    await audit(who, "SAVE_CONFIG", "sg_settings", "config", prev, n);
    return { config: n };
  };

  handlers.sgListCompetencies = async ([classCode], who) => {
    if (!isAdmin(who) && !(await handlers.sgWhoAmI([], who)).canAssess) throw new Error("No assessment responsibilities assigned.");
    const L = await library(), cls = classCode ? normClass(classCode) : "";
    const gradesBy = new Map<number, any[]>();
    for (const g of L.grades) (gradesBy.get(g.competency_id) || gradesBy.set(g.competency_id, []).get(g.competency_id)!).push(g);
    return L.comps.filter((c: any) => !cls || (gradesBy.get(c.id) || []).some((g) => g.class_code === cls)).sort((a: any, b: any) => a.sort_order - b.sort_order)
      .map((c: any) => ({ ...c, classes: (gradesBy.get(c.id) || []).map((g) => g.class_code), grade: cls ? (gradesBy.get(c.id) || []).find((g) => g.class_code === cls) || null : null }));
  };
  handlers.sgSetCompetencyActive = async ([id, active], who) => {
    requireAdmin(who);
    const c = must(await db.from("sg_competencies").select("id,code,active").eq("id", Number(id)).maybeSingle(), "competency");
    if (!c) throw new Error("Competency not found.");
    must(await db.from("sg_competencies").update({ active: !!active }).eq("id", c.id), "competency");
    await audit(who, active ? "ENABLE_COMPETENCY" : "DISABLE_COMPETENCY", "sg_competencies", c.code, { active: c.active }, { active: !!active });
    return { id: c.id, active: !!active };
  };

  // ---------------- assignments ----------------
  handlers.sgListAssignments = async ([year], who) => {
    requireAdmin(who);
    const y = S(year) || await currentYear(), t = today();
    const asg = await assignmentsOf(y);
    const users = (must(await db.from("users").select("id,name,role,is_active"), "users") || []).filter((u: any) => u.is_active !== false && TEACHING_ROLES.includes(u.role));
    const L = await library();
    const inch = (must(await db.from("class_incharge").select("class_code,user_id,user_name").eq("active", true), "in-charge") || []);
    return {
      year: y, classes: CLASSES, areas: (await areas()), teachers: users.map((u: any) => ({ id: u.id, name: u.name })).sort((a: any, b: any) => a.name.localeCompare(b.name)),
      assignments: asg.map((a) => ({ ...a, open: !a.valid_to || a.valid_to >= t, competencyName: a.competency_id ? L.byId.get(a.competency_id)?.name : null })).sort((a, b) => a.class_code.localeCompare(b.class_code) || a.area_code.localeCompare(b.area_code)),
      inCharges: inch,
    };
  };
  async function areas() { const a = must(await db.from("sg_areas").select("code,name,sort_order,active"), "areas") || []; return a.sort((x: any, y: any) => x.sort_order - y.sort_order); }

  /** Set (or change) one assignment. The previous open one for the same scope is ENDED, never deleted. */
  async function setOne(who: any, y: string, cls: string, area: string, compId: number | null, user: any, from: string, note: string) {
    const all = (await assignmentsOf(y)).filter((a) => a.class_code === cls && a.area_code === area && (a.competency_id ?? null) === compId && !a.valid_to);
    for (const o of all) {
      if (o.user_id === user.id) continue;
      if (o.valid_from >= from) throw new Error("A newer assignment already starts on or after this date; choose a later start date.");
      must(await db.from("sg_assignments").update({ valid_to: addDay(from, -1), ended_by: S(who.name) }).eq("id", o.id), "end assignment");
    }
    if (all.some((o) => o.user_id === user.id)) return null;
    const row = must(await db.from("sg_assignments").insert({ academic_year: y, class_code: cls, area_code: area, competency_id: compId, user_id: user.id, user_name: user.name, valid_from: from, valid_to: null, note: note || null, created_by: S(who.name) }).select().single(), "assignment");
    await audit(who, "SET_ASSIGNMENT", "sg_assignments", row?.id, all.length ? { from: all.map((o) => o.user_name) } : null, { class: cls, area, competencyId: compId, teacher: user.name, from });
    return row;
  }
  const addDay = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  async function teacherById(id: any) {
    const u = must(await db.from("users").select("id,name,role,is_active").eq("id", Number(id)).maybeSingle(), "user");
    if (!u || u.is_active === false || !TEACHING_ROLES.includes(u.role)) throw new Error("Choose an active teacher.");
    return u;
  }
  handlers.sgSetAssignment = async ([p], who) => {
    requireAdmin(who);
    const y = S(p?.year) || await currentYear(), cls = normClass(p?.classCode), area = S(p?.areaCode).toUpperCase(), from = S(p?.validFrom) || today();
    if (!(CLASSES as readonly string[]).includes(cls)) throw new Error("Unknown class.");
    if (!(await areas()).some((a: any) => a.code === area)) throw new Error("Unknown development area.");
    if (!isIso(from)) throw new Error("Start date must be YYYY-MM-DD.");
    let compId: number | null = null;
    if (p?.competencyId != null && p.competencyId !== "") {
      const c = must(await db.from("sg_competencies").select("id,area_code").eq("id", Number(p.competencyId)).maybeSingle(), "competency");
      if (!c || c.area_code !== area) throw new Error("Competency does not belong to that area.");
      compId = c.id;
    }
    const row = await setOne(who, y, cls, area, compId, await teacherById(p?.userId), from, clip(p?.note, 200));
    return { assignment: row, unchanged: !row };
  };
  /** Model B: one designated assessor for every area of a class. */
  handlers.sgSetSingleAssessor = async ([p], who) => {
    requireAdmin(who);
    const y = S(p?.year) || await currentYear(), cls = normClass(p?.classCode), from = S(p?.validFrom) || today();
    if (!(CLASSES as readonly string[]).includes(cls)) throw new Error("Unknown class.");
    if (!isIso(from)) throw new Error("Start date must be YYYY-MM-DD.");
    const u = await teacherById(p?.userId); let n = 0;
    for (const a of await areas()) if (a.active !== false) { if (await setOne(who, y, cls, a.code, null, u, from, "Single assessor")) n++; }
    return { class: cls, teacher: u.name, areasAssigned: n };
  };
  handlers.sgEndAssignment = async ([id, endDate], who) => {
    requireAdmin(who);
    const a = must(await db.from("sg_assignments").select("*").eq("id", Number(id)).maybeSingle(), "assignment");
    if (!a) throw new Error("Assignment not found.");
    const end = S(endDate) || today();
    if (!isIso(end) || end < a.valid_from) throw new Error("Invalid end date.");
    must(await db.from("sg_assignments").update({ valid_to: end, ended_by: S(who.name) }).eq("id", a.id), "assignment");
    await audit(who, "END_ASSIGNMENT", "sg_assignments", a.id, { valid_to: a.valid_to }, { valid_to: end });
    return { id: a.id, valid_to: end };
  };

  // ---------------- cycles & tasks (called by cron and by Management "Generate now") ----------------
  async function generate(t: string, actor: any) {
    const year = await currentYear(), c = await cfg();
    const due = cyclesDue(c, t);
    if (due.length) must(await db.from("sg_cycles").upsert(due.map((d) => ({ academic_year: year, kind: d.kind, period_key: d.period_key, label: d.label, opens_on: d.opens_on, closes_on: d.closes_on, rotation_index: d.rotation_index, created_by: S(actor?.name) || "system" })), { onConflict: "academic_year,kind,period_key", ignoreDuplicates: true }), "cycles");
    const open = await openCycles(year, t);
    const L = await library();
    const activeIds = new Set(L.comps.filter((x: any) => x.active !== false).map((x: any) => x.id));
    let created = 0;
    for (const cls of CLASSES) {
      const gr = L.grades.filter((g: any) => g.class_code === cls && activeIds.has(g.competency_id)).map((g: any) => ({ competency_id: g.competency_id, rotation_slot: g.rotation_slot, is_core: L.byId.get(g.competency_id)?.is_core !== false }));
      if (!gr.length) continue;
      const stu = await roster(cls, year);
      if (!stu.length) continue;
      for (const cy of open) {
        const ids = competenciesForCycle(cy.kind, cy.rotation_index, gr);
        const rows = stu.flatMap((s: any) => ids.map((cid) => ({ cycle_id: cy.id, academic_year: year, student_uuid: s.uuid, class_code: cls, competency_id: cid, status: "PENDING" })));
        const before = rows.length ? (await fetchAll("sg_tasks", "id", (q) => q.eq("cycle_id", cy.id).eq("class_code", cls))).length : 0;
        for (let i = 0; i < rows.length; i += 500) must(await db.from("sg_tasks").upsert(rows.slice(i, i + 500), { onConflict: "cycle_id,student_uuid,competency_id", ignoreDuplicates: true }), "tasks");
        const after = rows.length ? (await fetchAll("sg_tasks", "id", (q) => q.eq("cycle_id", cy.id).eq("class_code", cls))).length : 0;
        created += after - before;
      }
    }
    return { year, today: t, cycles: open.map((x: any) => ({ id: x.id, kind: x.kind, label: x.label })), tasksCreated: created, rolloutStart: c.rolloutStart, note: t < c.rolloutStart ? "Rollout has not started; nothing generated." : "" };
  }
  handlers.sgGenerateTasks = async (_a, who) => {
    requireAdmin(who);
    const r = await generate(today(), who);
    await audit(who, "GENERATE_TASKS", "sg_tasks", r.year, null, { cycles: r.cycles.length, tasksCreated: r.tasksCreated });
    return r;
  };
  /** cron entry (index.ts only calls this after verifying the cron secret) */
  handlers.sgCronGenerate = async (_a, who) => {
    if (who?.role !== "System") throw new Error("Not allowed.");
    return await generate(today(), who);
  };

  // ---------------- teacher workflow ----------------
  /** classes/areas this user is assigned for today, with competency ids */
  async function myScopes(who: any, year: string, t: string) {
    if (isAdmin(who)) return null;
    if (moduleOff(who)) return [];
    const u = await meUser(who); if (!u) return [];
    return (await assignmentsOf(year)).filter((a) => a.user_id === u.id && a.valid_from <= t && (!a.valid_to || a.valid_to >= t));
  }
  handlers.sgMyWork = async (_a, who) => {
    const year = await currentYear(), t = today(), mine = await myScopes(who, year, t);
    const open = await openCycles(year, t), L = await library(), ar = await areas();
    const classes = mine === null ? [...CLASSES] : [...new Set(mine.map((a) => a.class_code))];
    const out: any[] = [];
    for (const cls of classes) {
      const tasks = await fetchAll("sg_tasks", "id,cycle_id,competency_id,status", (q) => q.eq("academic_year", year).eq("class_code", cls));
      const done = new Set((await fetchAll("sg_results", "task_id", (q) => q.eq("academic_year", year).eq("class_code", cls))).map((r: any) => r.task_id));
      for (const a of ar) {
        const allowed = await allowedCompetencies(who, year, cls, a.code, t, L);
        if (!allowed.size) continue;
        const mineTasks = tasks.filter((k: any) => allowed.has(k.competency_id)).map((k: any) => (done.has(k.id) ? { ...k, status: "DONE" } : k));
        const per = open.map((cy: any) => ({ cycleId: cy.id, label: cy.label, kind: cy.kind, closesOn: cy.closes_on, ...completion(mineTasks.filter((k: any) => k.cycle_id === cy.id)) })).filter((p: any) => p.total);
        if (per.length) out.push({ classCode: cls, areaCode: a.code, areaName: a.name, cycles: per, pending: per.reduce((n: number, p: any) => n + p.pending, 0) });
      }
    }
    return out;
  };

  /** Resolve what THIS user may assess in (class, area): the set of competency ids. Admin: all. */
  async function allowedCompetencies(who: any, year: string, cls: string, area: string, t: string, L: any): Promise<Set<number>> {
    const inArea = L.comps.filter((c: any) => c.area_code === area && c.active !== false).map((c: any) => c.id as number);
    if (isAdmin(who)) return new Set(inArea);
    if (moduleOff(who)) return new Set();
    const u = await meUser(who); if (!u) return new Set();
    const asg = await assignmentsOf(year);
    return new Set(inArea.filter((cid: number) => resolveAssignee(asg, { academic_year: year, class_code: cls, area_code: area, competency_id: cid }, t) === u.id));
  }

  handlers.sgClassTasks = async ([classCode, areaCode, cycleId], who) => {
    const year = await currentYear(), t = today(), cls = normClass(classCode), area = S(areaCode).toUpperCase();
    const L = await library(), allowed = await allowedCompetencies(who, year, cls, area, t, L);
    if (!allowed.size) throw new Error("You have no assessment responsibility for this class and area.");
    const open = await openCycles(year, t);
    const allCycles = (await fetchAll("sg_cycles", "id,kind,label,opens_on,closes_on,rotation_index,period_key", (q) => q.eq("academic_year", year))).filter((c: any) => !String(c.period_key || "").startsWith("FLN-"));
    const cy = (cycleId ? allCycles.find((c: any) => c.id === Number(cycleId)) : open[0]) || null;
    if (!cy) return { cycle: null, cycles: open, students: [], competencies: [], message: "No assessment window is open right now." };
    const tasks = (await fetchAll("sg_tasks", "id,student_uuid,competency_id,status", (q) => q.eq("cycle_id", cy.id).eq("class_code", cls))).filter((k: any) => allowed.has(k.competency_id));
    const compIds = [...new Set(tasks.map((k: any) => k.competency_id))] as number[];
    const results = await fetchAll("sg_results", "id,task_id,student_uuid,competency_id,level,observation,assessed_on,supersedes_id,cycle_id,cycle_kind", (q) => q.eq("cycle_id", cy.id).eq("class_code", cls));
    const taskRes = new Map<number, any>();
    for (const r of effectiveResults(results as Result[])) taskRes.set((r as any).task_id, r);
    const stu = await roster(cls, year);
    const gradeBy = new Map(L.grades.filter((g: any) => g.class_code === cls).map((g: any) => [g.competency_id, g]));
    return {
      cycle: { id: cy.id, kind: cy.kind, label: cy.label, opensOn: cy.opens_on, closesOn: cy.closes_on, open: cy.opens_on <= t && cy.closes_on >= t },
      cycles: open.map((c: any) => ({ id: c.id, label: c.label, kind: c.kind, closesOn: c.closes_on })),
      classCode: cls, areaCode: area,
      competencies: compIds.map((id) => { const c = L.byId.get(id), g: any = gradeBy.get(id); return { id, code: c.code, name: c.name, objective: c.objective, instructions: c.instructions, activity: g?.activity || c.activity, levels: g ? { L1: g.l1, L2: g.l2, L3: g.l3, L4: g.l4 } : null }; }).sort((a, b) => a.code.localeCompare(b.code)),
      students: stu.map((s: any) => ({ uuid: s.uuid, name: s.name, roll: s.roll, cells: Object.fromEntries(tasks.filter((k: any) => k.student_uuid === s.uuid).map((k: any) => { const r = taskRes.get(k.id); return [k.competency_id, { taskId: k.id, status: r ? "DONE" : k.status, level: r?.level || null, observation: r?.observation || "" }]; })) })).filter((s: any) => Object.keys(s.cells).length),
    };
  };

  /** entries: [{taskId, level?, observation?, absent?}]. Level => result row. absent => task ABSENT (no level). */
  handlers.sgSaveAssessments = async ([p], who) => {
    const year = await currentYear(), t = today();
    const entries = Array.isArray(p?.entries) ? p.entries : [];
    if (!entries.length) throw new Error("Nothing to save.");
    if (entries.length > 1500) throw new Error("Too many entries in one save.");
    const ids = [...new Set(entries.map((e: any) => Number(e.taskId)).filter((n: number) => n > 0))] as number[];
    const tasks = await chunked<any>(ids, 200, async (part) => must(await db.from("sg_tasks").select("id,cycle_id,academic_year,student_uuid,class_code,competency_id,status").in("id", part), "tasks") || []);
    const taskBy = new Map(tasks.map((k: any) => [k.id, k]));
    const L = await library(), cycleIds = [...new Set(tasks.map((k: any) => k.cycle_id))] as number[];
    const cycles = new Map((await chunked<any>(cycleIds, 100, async (p2) => must(await db.from("sg_cycles").select("id,kind,opens_on,closes_on").in("id", p2), "cycles") || [])).map((c: any) => [c.id, c]));
    const u = await meUser(who), admin = isAdmin(who);
    if (!admin && !u) throw new Error("Not allowed.");
    const asg = admin ? [] : await assignmentsOf(year);
    const assessedOn = S(p?.assessedOn) && isIso(p.assessedOn) && p.assessedOn <= t ? p.assessedOn : t;
    const toResult: any[] = [], absentIds: number[] = [], skipped: any[] = [];
    // latest effective result per task (for corrections)
    const priors = await chunked<any>(ids, 200, async (part) => must(await db.from("sg_results").select("id,task_id,supersedes_id,level,assessed_on").in("task_id", part), "results") || []);
    for (const e of entries) {
      const k: any = taskBy.get(Number(e.taskId));
      if (!k) { skipped.push({ taskId: e.taskId, reason: "Unknown task" }); continue; }
      const area = L.byId.get(k.competency_id)?.area_code, cy: any = cycles.get(k.cycle_id);
      if (!admin) {
        if (moduleOff(who) || resolveAssignee(asg as any, { academic_year: k.academic_year, class_code: k.class_code, area_code: area, competency_id: k.competency_id }, t) !== u.id) { skipped.push({ taskId: k.id, reason: "Not assigned to you" }); continue; }
        if (!(cy.opens_on <= t && cy.closes_on >= t)) { skipped.push({ taskId: k.id, reason: "Assessment window is closed" }); continue; }
      }
      if (e.absent) { absentIds.push(k.id); continue; }
      if (e.level == null || e.level === "") continue;                         // untouched row ("save progress")
      if (!isLevel(e.level)) { skipped.push({ taskId: k.id, reason: "Level must be L1, L2, L3 or L4" }); continue; }
      const mine = effectiveResults(priors.filter((r: any) => r.task_id === k.id) as any);
      const prev = mine[mine.length - 1];
      if (prev && prev.level === e.level && !S(e.observation)) continue;      // unchanged
      toResult.push({ task_id: k.id, academic_year: k.academic_year, student_uuid: k.student_uuid, class_code: k.class_code, competency_id: k.competency_id, cycle_id: k.cycle_id, cycle_kind: cy.kind, level: e.level, observation: clip(e.observation, 300) || null, assessed_on: assessedOn, assessor_id: u?.id ?? null, assessor_name: S(who.name), supersedes_id: prev ? prev.id : null });
    }
    // A unique index (task_id, supersedes_id) makes identical concurrent submissions collapse to one row (QA defect D-007).
    // On a unique violation fall back to row-by-row inserts and ignore only the duplicates.
    const dupTasks = new Set<number>();
    for (let i = 0; i < toResult.length; i += 400) {
      const part = toResult.slice(i, i + 400), r = await db.from("sg_results").insert(part);
      if (!r.error) continue;
      if (r.error.code !== "23505") throw new Error("save results: " + r.error.message);
      for (const row of part) { const x = await db.from("sg_results").insert(row); if (x.error) { if (x.error.code !== "23505") throw new Error("save results: " + x.error.message); dupTasks.add(row.task_id); } }
    }
    const doneIds = toResult.map((r) => r.task_id);
    if (doneIds.length) must(await db.from("sg_tasks").update({ status: "DONE", status_by: S(who.name), status_at: new Date().toISOString() }).in("id", doneIds), "task status");
    if (absentIds.length) {
      const stillOpen = absentIds.filter((id) => !priors.some((r: any) => r.task_id === id));      // never mark ABSENT over a recorded level
      if (stillOpen.length) must(await db.from("sg_tasks").update({ status: "ABSENT", status_by: S(who.name), status_at: new Date().toISOString() }).in("id", stillOpen), "task status");
    }
    await audit(who, "SAVE_ASSESSMENTS", "sg_results", p?.classCode || "", null, { saved: toResult.length, absent: absentIds.length, skipped: skipped.length });
    return { saved: toResult.length, absent: absentIds.length, skipped, message: `Saved ${toResult.length} assessment(s)` + (absentIds.length ? `, ${absentIds.length} marked absent.` : ".") };
  };

  // ---------------- passport ----------------
  async function passportFor(studentUuid: string, year: string, L: any, extra: { remarks?: boolean } = {}) {
    const enr = (must(await db.from("student_enrollments").select("id,class,enrollment_type,leaving_date,roll_number").eq("student_uuid", studentUuid).eq("academic_year", year), "enrollment") || []).sort((a: any, b: any) => b.id - a.id)[0];
    const st = must(await db.from("students").select("student_uuid,student_id,name,is_active,roll_no").eq("student_uuid", studentUuid).maybeSingle(), "student");
    if (!st || !enr) return null;
    const cls = normClass(enr.class);
    const results = await fetchAll("sg_results", "id,task_id,student_uuid,competency_id,cycle_id,cycle_kind,level,observation,assessed_on,assessor_name,supersedes_id", (q) => q.eq("student_uuid", studentUuid).eq("academic_year", year));
    const tasks = await fetchAll("sg_tasks", "id,cycle_id,competency_id,status", (q) => q.eq("student_uuid", studentUuid).eq("academic_year", year));
    const gradeBy = new Map(L.grades.filter((g: any) => g.class_code === cls).map((g: any) => [g.competency_id, g]));
    const inch = (must(await db.from("class_incharge").select("user_name").eq("class_code", cls).eq("active", true).order("is_primary", { ascending: false }).order("id", { ascending: true }).limit(1), "in-charge") || [])[0] || null;   // maybeSingle() threw when a class had 2 active in-charges (D-008)
    const asg = await assignmentsOf(year);
    const competencies = L.comps.filter((c: any) => c.active !== false && gradeBy.has(c.id)).sort((a: any, b: any) => a.sort_order - b.sort_order).map((c: any) => {
      const rs = (results as any[]).filter((r) => r.competency_id === c.id), pr = progressOf(rs as any), ts = tasks.filter((k: any) => k.competency_id === c.id);
      const effective = effectiveResults(rs as any);
      return { id: c.id, code: c.code, area: c.area_code, name: c.name, isCore: c.is_core !== false, baseline: pr.baseline, current: pr.current, trend: pr.trend, regressed: pr.regressed, points: pr.points,
        observation: effective.length ? (rs.find((r) => r.id === effective[effective.length - 1].id) || {}).observation || "" : "",
        taskStatus: pr.current ? "ASSESSED" : ts.some((k: any) => k.status === "ABSENT") ? "ABSENT" : ts.length ? "PENDING" : "NOT_ASSESSED",
        assessor: (effective.length ? (rs.find((r) => r.id === effective[effective.length - 1].id) || {}).assessor_name : null) || asg.find((a) => a.class_code === cls && a.area_code === c.area_code && a.valid_from <= today() && (!a.valid_to || a.valid_to >= today()) && (a.competency_id === c.id || a.competency_id == null))?.user_name || null,
        support: needsSupport(pr, c.is_core !== false) };
    });
    const rem = extra.remarks ? must(await db.from("sg_remarks").select("teacher_remark,principal_remark").eq("academic_year", year).eq("student_uuid", studentUuid).maybeSingle(), "remarks") : null;
    return { student: { uuid: studentUuid, name: S(st.name), roll: S(enr.roll_number || st.roll_no), studentId: S(st.student_id), classCode: cls, active: st.is_active !== false && !enrInactive(enr) },
      year, classIncharge: inch?.user_name || null, competencies,
      completion: completion(tasks as any), remarks: rem ? { teacher: rem.teacher_remark || "", principal: rem.principal_remark || "" } : { teacher: "", principal: "" } };
  }
  handlers.sgStudentPassport = async ([studentUuid, year], who) => {
    const y = S(year) || await currentYear(), t = today(), uuid = S(studentUuid);
    const L = await library();
    if (!isAdmin(who)) {
      const enr = (must(await db.from("student_enrollments").select("class").eq("student_uuid", uuid).eq("academic_year", y), "enrollment") || [])[0];
      const mine = enr ? await myScopes(who, y, t) : [];
      if (!enr || !mine || !mine.some((a: any) => a.class_code === normClass(enr.class))) throw new Error("You can only open students of classes you assess.");
    }
    const p = await passportFor(uuid, y, L, { remarks: true });
    if (!p) throw new Error("Student has no enrollment in that academic year.");
    return p;
  };

  // ---------------- management overview ----------------
  handlers.sgOverview = async ([f], who) => {
    requireAdmin(who);
    const year = S(f?.year) || await currentYear(), t = today(), L = await library(), asg = await assignmentsOf(year);
    const cls = f?.classCode ? normClass(f.classCode) : "", area = S(f?.areaCode).toUpperCase(), comp = f?.competencyId ? Number(f.competencyId) : 0, teacher = f?.teacherId ? Number(f.teacherId) : 0;
    const cycles = (await fetchAll("sg_cycles", "id,kind,opens_on,label,period_key", (q) => q.eq("academic_year", year))).filter((c: any) => c.opens_on <= t && !String(c.period_key || "").startsWith("FLN-"));
    const cycleIds = new Set(cycles.map((c: any) => c.id));
    const assigneeOf = (k: any) => resolveAssignee(asg, { academic_year: year, class_code: k.class_code, area_code: L.byId.get(k.competency_id)?.area_code, competency_id: k.competency_id }, t);
    let tasks = (await fetchAll("sg_tasks", "id,cycle_id,class_code,student_uuid,competency_id,status", (q) => q.eq("academic_year", year))).filter((k: any) => cycleIds.has(k.cycle_id));
    let results = await fetchAll("sg_results", "id,task_id,student_uuid,class_code,competency_id,cycle_id,cycle_kind,level,assessed_on,supersedes_id", (q) => q.eq("academic_year", year));
    const keep = (k: any) => (!cls || k.class_code === cls) && (!comp || k.competency_id === comp) && (!area || L.byId.get(k.competency_id)?.area_code === area) && (!teacher || assigneeOf(k) === teacher);
    tasks = tasks.filter(keep); results = results.filter((r: any) => keep(r) && cycleIds.has(r.cycle_id));
    const doneTask = new Set(results.map((r: any) => r.task_id));
    tasks = tasks.map((k: any) => (doneTask.has(k.id) ? { ...k, status: "DONE" } : k));
    const group = <T>(rows: T[], key: (r: T) => string) => { const m = new Map<string, T[]>(); for (const r of rows) { const k = key(r); (m.get(k) || m.set(k, []).get(k)!).push(r); } return m; };
    const byClass = [...group(tasks, (k: any) => k.class_code)].map(([c, ts]) => ({ classCode: c, ...completion(ts as any) })).sort((a, b) => CLASSES.indexOf(a.classCode as any) - CLASSES.indexOf(b.classCode as any));
    const latest = latestLevels(results as any);
    const pairs = group(results, (r: any) => r.student_uuid + "|" + r.competency_id);
    const compRows = [...group([...latest.values()], (r) => String(r.competency_id))].map(([id, rs]) => { const c = L.byId.get(Number(id)); return { competencyId: Number(id), code: c?.code, name: c?.name, area: c?.area_code, assessed: rs.length, distribution: levelDistribution(rs.map((r) => r.level)) }; }).sort((a, b) => String(a.code).localeCompare(String(b.code)));
    const areaRows = [...group(compRows, (c) => c.area)].map(([a, cs]) => { const d = levelDistribution([]); (cs as any[]).forEach((c) => (Object.keys(d) as any[]).forEach((k) => (d[k] += c.distribution[k]))); return { area: a, assessed: (cs as any[]).reduce((n, c) => n + c.assessed, 0), distribution: d }; });
    let improved = 0, same = 0, regressed = 0, single = 0; const supportByClass: Record<string, Set<string>> = {}; const supportStudents = new Set<string>();
    let baseL3 = 0, baseN = 0, curL3 = 0, curN = 0;
    for (const [, rs] of pairs) {
      const pr = progressOf(rs as any), r0: any = rs[0], c = L.byId.get(r0.competency_id);
      if (pr.trend === "INSUFFICIENT") { single++; } else if (pr.trend === "IMPROVED") improved++; else if (pr.trend === "REGRESSED") regressed++; else same++;
      if (pr.baseline) { baseN++; if (lvNum(pr.baseline) >= 3) baseL3++; }
      if (pr.current) { curN++; if (lvNum(pr.current) >= 3) curL3++; }
      if (needsSupport(pr, c?.is_core !== false).flag) { (supportByClass[r0.class_code] ||= new Set()).add(r0.student_uuid); supportStudents.add(r0.student_uuid); }
    }
    // students in scope (active enrolment) and coverage
    const classesInScope = cls ? [cls] : [...CLASSES];
    let enrolled = 0; for (const c of classesInScope) enrolled += (await roster(c, year)).length;
    const assessedStudents = new Set(results.map((r: any) => r.student_uuid)).size;
    const teachers = [...group(tasks.filter((k: any) => assigneeOf(k)), (k: any) => String(assigneeOf(k)))].map(([uid, ts]) => ({ userId: Number(uid), name: asg.find((a) => a.user_id === Number(uid))?.user_name || "Teacher " + uid, ...completion(ts as any) })).sort((a, b) => a.name.localeCompare(b.name));
    return {
      year, today: t, filters: { classCode: cls, areaCode: area, competencyId: comp || null, teacherId: teacher || null },
      note: "Completion shows whether assessments were recorded, not teaching quality. Teachers are listed alphabetically, not ranked.",
      cycles: cycles.map((c: any) => ({ id: c.id, label: c.label, kind: c.kind })),
      completionByClass: byClass, completionOverall: completion(tasks as any), competencies: compRows, areas: areaRows,
      progress: { improved, same, regressed, notEnoughHistory: single, baselineAtL3OrAbovePct: baseN ? Math.round(baseL3 / baseN * 1000) / 10 : null, currentAtL3OrAbovePct: curN ? Math.round(curL3 / curN * 1000) / 10 : null },
      support: { students: supportStudents.size, byClass: Object.fromEntries(Object.entries(supportByClass).map(([k, v]) => [k, v.size])) },
      coverage: { enrolledStudents: enrolled, studentsWithAnyAssessment: assessedStudents, pct: enrolled ? Math.round(assessedStudents / enrolled * 1000) / 10 : null },
      teachers,
    };
  };

  handlers.sgSupportList = async ([f], who) => {
    requireAdmin(who);
    const year = S(f?.year) || await currentYear(), L = await library(), cls = f?.classCode ? normClass(f.classCode) : "";
    const results = (await fetchAll("sg_results", "id,student_uuid,class_code,competency_id,cycle_kind,level,assessed_on,supersedes_id,cycle_id", (q) => q.eq("academic_year", year))).filter((r: any) => (!cls || r.class_code === cls) && L.byId.get(r.competency_id)?.area_code !== "FLN");
    const m = new Map<string, any[]>(); for (const r of results) { const k = r.student_uuid + "|" + r.competency_id; (m.get(k) || m.set(k, []).get(k)!).push(r); }
    const per = new Map<string, any[]>();
    for (const [, rs] of m) { const pr = progressOf(rs as any), c = L.byId.get(rs[0].competency_id), sup = needsSupport(pr, c?.is_core !== false); if (sup.flag) (per.get(rs[0].student_uuid) || per.set(rs[0].student_uuid, []).get(rs[0].student_uuid)!).push({ competency: c?.name, area: c?.area_code, reason: sup.reason, baseline: pr.baseline, current: pr.current, classCode: rs[0].class_code }); }
    const uuids = [...per.keys()];
    const studs = await chunked<any>(uuids, 150, async (p) => must(await db.from("students").select("student_uuid,name").in("student_uuid", p), "students") || []);
    const nm = new Map(studs.map((s: any) => [S(s.student_uuid), S(s.name)]));
    return uuids.map((u) => ({ uuid: u, name: nm.get(u) || "", classCode: per.get(u)![0].classCode, items: per.get(u) })).sort((a, b) => a.name.localeCompare(b.name));
  };

  // ---------------- annual report data + remarks ----------------
  handlers.sgReportData = async ([classCode, year], who) => {
    requireAdmin(who);
    const y = S(year) || await currentYear(), cls = normClass(classCode), L = await library();
    if (!(CLASSES as readonly string[]).includes(cls)) throw new Error("Unknown class.");
    const out: any[] = [];
    for (const s of await roster(cls, y)) { const p = await passportFor(s.uuid, y, L, { remarks: true }); if (p) out.push(p); }
    return { year: y, classCode: cls, generatedOn: today(), students: out, areas: await areas(), levelRules: LEVEL_RULES, levelNames: LEVEL_NAMES };
  };
  handlers.sgSaveRemark = async ([p], who) => {
    requireAdmin(who);
    const y = S(p?.year) || await currentYear(), uuid = S(p?.studentUuid);
    const st = must(await db.from("students").select("student_uuid").eq("student_uuid", uuid).maybeSingle(), "student");
    if (!st) throw new Error("Student not found.");
    must(await db.from("sg_remarks").upsert({ academic_year: y, student_uuid: uuid, teacher_remark: clip(p?.teacherRemark, 600) || null, principal_remark: clip(p?.principalRemark, 600) || null, updated_by: S(who.name), updated_at: new Date().toISOString() }, { onConflict: "academic_year,student_uuid" }), "remarks");
    await audit(who, "SAVE_REMARK", "sg_remarks", uuid, null, { year: y });
    return { ok: true };
  };
  handlers.sgLogReports = async ([p], who) => {
    requireAdmin(who);
    const y = S(p?.year) || await currentYear(), cls = normClass(p?.classCode);
    const items = (Array.isArray(p?.items) ? p.items : []).slice(0, 400).filter((i: any) => S(i.studentUuid));
    if (items.length) must(await db.from("sg_reports").insert(items.map((i: any) => ({ academic_year: y, student_uuid: S(i.studentUuid), class_code: cls, sha256: clip(i.sha256, 64) || null, generated_by: S(who.name) }))), "report log");
    await audit(who, "GENERATE_ANNUAL_REPORTS", "sg_reports", cls, null, { year: y, count: items.length });
    return { logged: items.length };
  };

  return { handlers, generate, today };
}
