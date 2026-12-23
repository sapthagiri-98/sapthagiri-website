// =============================================================================
// followup-service.ts — handlers for Class In-charge + Fee Follow-up.
//
// SECURITY MODEL (enforced here, server-side — the browser is never trusted):
//   * identity comes from `who` (session token -> whoami) — never from request args.
//   * a teacher's class is READ FROM class_incharge by their identity; any class /
//     student id supplied by the browser is only ever checked against it.
//   * fee tables are only SELECTed. No handler writes fee_* tables.
//   * teachers receive `teacherView()` rows only (no amounts of any kind).
// =============================================================================
import {
  Policy, DEFAULT_POLICY, mergePolicy, validatePolicy, normClass, classLabel, sortClasses, classWeight, minimumFor,
  buildAccount, evaluate, teacherView, ACTIONS, Evaluation, phaseFor, R2, classify, COMMIT_NOTES, REFER_REASONS, HOLD_REASONS, addDays,
  graceFor,
} from "./followup-engine.ts";

const S = (v: any) => (v == null ? "" : String(v)).trim();
const INACTIVE_TYPES = new Set(["left", "inactive", "passed", "passed out", "transferred", "withdrawn", "tc", "tc issued"]);
const enrInactive = (e: any) => !!e?.leaving_date || INACTIVE_TYPES.has(S(e?.enrollment_type).toLowerCase());
export const STANDARD_CLASSES = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
export const ELIGIBLE_ROLES = ["Teacher", "Tutor", "Management"];
const OUTCOMES = ["REACHED", "NO_ANSWER", "PROMISED", "REFUSED", "WRONG_NUMBER", "OTHER", "REFERRED"];
const SCOPES = ["classes", "games", "exams", "tests"];
const MAX_TEACHER_DAYS = 14, MIN_REFERRAL_REMARK = 5;
const isIso = (s: any) => /^\d{4}-\d{2}-\d{2}$/.test(S(s)) && !isNaN(Date.parse(S(s)));
const clip = (v: any, n: number) => S(v).slice(0, n);

export function istToday(now = new Date()): string { return new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10); }

export function istMinutes(now = new Date()): number { const d = new Date(now.getTime() + 330 * 60000); return d.getUTCHours() * 60 + d.getUTCMinutes(); }

export function createFollowupService(db: any, opts: { today?: () => string; nowMin?: () => number } = {}) {
  const today = opts.today || (() => istToday());
  const nowMin = opts.nowMin || (() => istMinutes());
  const must = (r: any, what: string) => { if (r?.error) throw new Error(`${what}: ${r.error.message}`); return r?.data; };
  const audit = async (who: any, action: string, entity: string, id: any, prev: any, next: any) => {
    // reuses the existing app.audit() helper (writes app.audit_logs)
    const { error } = await db.rpc("audit", { p_module: "FeeFollowUp", p_user: S(who?.name), p_action: action, p_entity: entity, p_entity_id: S(id), p_prev: prev ?? null, p_new: next ?? null });
    if (error) throw new Error("Audit log failed, action not completed: " + error.message);
  };
  const isAdmin = (who: any) => !!who && who.role === "Management";
  const requireAdmin = (who: any) => { if (!isAdmin(who)) throw new Error("Management only."); };

  async function chunked<T>(ids: any[], size: number, fn: (part: any[]) => Promise<T[]>): Promise<T[]> {
    const parts: any[][] = []; for (let i = 0; i < ids.length; i += size) parts.push(ids.slice(i, i + size));
    return (await Promise.all(parts.map(fn))).flat();   // chunks run in parallel; order is preserved
  }
  async function currentYear(): Promise<string> {
    const r = await db.from("fee_settings").select("value").eq("key", "CurrentYear").maybeSingle();
    return S(r?.data?.value) || "2026-27";
  }
  async function loadPolicy(): Promise<Policy> {
    const r = await db.from("fu_settings").select("value").eq("key", "policy").maybeSingle();
    return mergePolicy(r?.data?.value);
  }
  async function userByName(name: string) {
    const r = await db.from("users").select("id,name,role,is_active").eq("name", name).maybeSingle();
    return r?.data || null;
  }
  /** The ONLY way a teacher's class is determined: active assignment for the authenticated identity. */
  async function myAssignment(who: any) {
    if (!who?.name) return null;
    if (who.permissions && who.permissions["Fee Follow-up"] === false) return null;   // Management switched the module OFF for this user
    const u = await userByName(S(who.name)); if (!u || u.is_active === false) return null;
    const r = await db.from("class_incharge").select("id,class_code,user_id,user_name,assigned_at").eq("user_id", u.id).eq("active", true).maybeSingle();
    return r?.data || null;
  }

  // -------- roster + evaluation (read-only against the existing ledger) --------
  async function roster(classCode: string, year: string) {
    const enr = must(await db.from("student_enrollments")
      .select("id,student_uuid,class,enrollment_type,leaving_date").eq("academic_year", year).eq("class", classCode).order("id", { ascending: false }), "Roster") || [];
    const latest: Record<string, any> = {};
    for (const e of enr) { const u = S(e.student_uuid); if (u && !latest[u]) latest[u] = e; }
    const uuids = Object.keys(latest).filter((u) => !enrInactive(latest[u]));
    if (!uuids.length) return [];
    const studs = await chunked<any>(uuids, 150, async (p) => must(await db.from("students").select("student_uuid,student_id,name,father_name,phone1,is_active").in("student_uuid", p), "Students") || []);
    return studs.filter((s) => s.is_active !== false).sort((a, b) => S(a.name).localeCompare(S(b.name)));
  }
  function holidayDates(rows: any[], classCode: string): string[] {
    const out = new Set<string>();
    for (const h of rows || []) {
      const cl = S(h.classes); const list = cl.split(",").map((x) => normClass(x.trim()));
      if (cl.toUpperCase() !== "ALL" && !list.includes(classCode)) continue;
      const a = S(h.date_from), b = S(h.date_to) || a; if (!isIso(a) || !isIso(b)) continue;
      for (let d = a, i = 0; d <= b && i < 400; d = addDays(d, 1), i++) out.add(d);
    }
    return [...out];
  }
  /** Everything evaluateClass() reads, for a given list of students. */
  async function loadFacts(studs: any[]) {
    const sids = studs.map((s: any) => S(s.student_id)).filter(Boolean), uuids = studs.map((s: any) => S(s.student_uuid));
    const [charges, pays, contacts, holds, overrides, restr, decisions, holRows, remRows] = await Promise.all([
      chunked<any>(sids, 50, async (p) => must(await db.from("fee_charges").select("student_id,academic_year,fee_type_code,amount").in("student_id", p), "Charges") || []),
      chunked<any>(sids, 50, async (p) => must(await db.from("fee_payments").select("id,student_id,receipt_year,pay_date,amount,void").in("student_id", p), "Payments") || []),
      chunked<any>(uuids, 50, async (p) => must(await db.from("fu_contacts").select("*").in("student_uuid", p).order("created_at", { ascending: false }), "Contacts") || []),
      chunked<any>(uuids, 150, async (p) => must(await db.from("fu_holds").select("*").in("student_uuid", p).eq("active", true), "Holds") || []),
      chunked<any>(uuids, 150, async (p) => must(await db.from("fu_overrides").select("*").in("student_uuid", p).eq("active", true), "Overrides") || []),
      chunked<any>(uuids, 150, async (p) => must(await db.from("fu_restrictions").select("*").in("student_uuid", p).in("status", ["proposed", "authorised"]).order("proposed_at", { ascending: false }), "Restrictions") || []),
      chunked<any>(uuids, 150, async (p) => must(await db.from("fu_admin_decisions").select("*").in("student_uuid", p).order("decided_at", { ascending: false }), "Decisions") || []),
      db.from("holidays").select("date_from,date_to,classes").then((r: any) => (r?.error ? [] : r?.data) || []),
      chunked<any>(uuids, 150, async (p) => { const r = await db.from("fu_reminders").select("student_uuid,contact_id,stage,sent_by,sent_at").in("student_uuid", p); return r?.error ? [] : (r?.data || []); }),
    ]);
    const payIds = pays.filter((p: any) => !p.void).map((p: any) => p.id);
    const allocs = await chunked<any>(payIds, 150, async (p) => must(await db.from("fee_payment_allocations").select("payment_id,academic_year,fee_type_code,amount").in("payment_id", p), "Allocations") || []);

    const by = <T>(rows: any[], key: string) => { const m: Record<string, any[]> = {}; for (const r of rows) (m[S(r[key])] ??= []).push(r); return m; };
    const cBy = by(charges, "student_id"), pBy = by(pays, "student_id"), kBy = by(contacts, "student_uuid"),
      hBy = by(holds, "student_uuid"), oBy = by(overrides, "student_uuid"), rBy = by(restr, "student_uuid"), dBy = by(decisions, "student_uuid");
    const aByPay = by(allocs, "payment_id"), remBy = by(remRows, "student_uuid");
    return { cBy, pBy, kBy, hBy, oBy, rBy, dBy, aByPay, remBy, holRows };
  }
  type Shared = { year: string; policy: Policy; rosters?: Record<string, any[]>; facts?: Awaited<ReturnType<typeof loadFacts>> };
  /** Year, policy, every class roster and all their records, read together ONCE for the whole-school screens
   *  (they used to be read again for each class). evaluateClass() then applies exactly the same rules per class. */
  async function loadSchool(): Promise<Shared> {
    const [year, policy] = await Promise.all([currentYear(), loadPolicy()]);
    const lists = await Promise.all(STANDARD_CLASSES.map((c) => roster(c, year)));
    const rosters: Record<string, any[]> = {}; STANDARD_CLASSES.forEach((c, i) => { rosters[c] = lists[i]; });
    return { year, policy, rosters, facts: await loadFacts([...new Map(lists.flat().map((s: any) => [S(s.student_uuid), s])).values()]) };
  }
  async function evaluateClass(classCode: string, internal: boolean, shared?: Shared) {
    const [year, policy] = shared ? [shared.year, shared.policy] : await Promise.all([currentYear(), loadPolicy()]), t = today();
    const studs = shared?.rosters?.[classCode] || await roster(classCode, year);
    const { cBy, pBy, kBy, hBy, oBy, rBy, dBy, aByPay, remBy, holRows } = shared?.facts || await loadFacts(studs);
    const holidays = holidayDates(holRows, classCode);
    return studs.map((s: any) => {
      const sid = S(s.student_id), uid = S(s.student_uuid);
      const myPays = pBy[sid] || [];
      const myAllocs = myPays.flatMap((p: any) => aByPay[S(p.id)] || []);
      const account = buildAccount({ charges: cBy[sid] || [], payments: myPays, allocs: myAllocs }, year);
      const cs = kBy[uid] || [], lastContact = cs[0] || null;
      const hold = (hBy[uid] || []).sort((a, b) => S(b.hold_until).localeCompare(S(a.hold_until)))[0] || null;
      const ov = (oBy[uid] || [])[0] || null;
      const rs = (rBy[uid] || [])[0] || null;
      const ev: Evaluation = evaluate({
        today: t, cls: classCode, policy, account, payments: myPays,
        allocs: myAllocs, lastContact, hold, override: ov ? { action: ov.action, teacher_note: ov.teacher_note, expires_on: ov.expires_on } : null,
      });
      const restriction = rs ? { status: rs.status, scope: rs.scope || [] } : null;
      const referred = !!lastContact?.referred;
      const decision = (dBy[uid] || [])[0] || null;
      const stamps = [decision?.decided_at, hold?.set_at || hold?.created_at, ov?.set_at || ov?.created_at].filter(Boolean).map((x: any) => S(x)).sort();
      const myRem = remBy[uid] || [];
      const lastPay = myPays.filter((p: any) => !p.void && isIso(p.pay_date)).map((p: any) => S(p.pay_date)).sort().pop() || "";
      // a PREVIOUS promise already went through both reminders (and nothing was paid since): this one goes straight to the teacher
      const graceOff = myRem.some((r: any) => Number(r.stage) === 2 && Number(r.contact_id) !== Number(lastContact?.id) && S(r.sent_at).slice(0, 10) > lastPay);
      const noAnswerOff = myRem.filter((r: any) => Number(r.stage) === 3 && Number(r.contact_id) !== Number(lastContact?.id) && S(r.sent_at).slice(0, 10) > lastPay).length >= 2;
      const workflow = classify({ today: t, ev, lastContact, decision, adminActAt: stamps.length ? stamps[stamps.length - 1] : null, payments: myPays, allocs: myAllocs,
        holidays, nowMin: nowMin(), reminders: myRem, graceOff, noAnswerOff, overrideAt: ov ? S(ov.set_at || ov.created_at) || null : null });
      if (!internal) return teacherView(s, classCode, ev, { lastContact, restriction, referred, workflow });
      // ---- ADMIN-ONLY projection (amounts allowed) ----
      return {
        ...teacherView(s, classCode, ev, { lastContact, restriction, referred, workflow }),
        admin: {
          decision: decision ? { id: decision.id, decision: decision.decision, amount: decision.amount == null ? null : Number(decision.amount), reviewOn: decision.review_on, note: decision.note, decidedBy: decision.decided_by, decidedAt: decision.decided_at, reason: decision.reason_code || null } : null,
          minimum: ev.internal.minimum, paidInWindow: ev.internal.paidInWindow, outstanding: ev.internal.outstanding,
          priorityBalance: ev.internal.priorityBalance, deferrableBalance: ev.internal.deferrableBalance, byCode: ev.internal.byCode,
          reasonCode: ev.reasonCode, substantialOn: ev.internal.substantialOn,
          hold: hold ? { until: hold.hold_until, reason: hold.reason, id: hold.id } : null,
          override: ov ? { id: ov.id, action: ov.action, reason: ov.reason, expiresOn: ov.expires_on, teacherNote: ov.teacher_note } : null,
          restriction: rs ? { id: rs.id, status: rs.status, scope: rs.scope, reason: rs.reason } : null,
        },
      };
    });
  }
  const summarize = (rows: any[]) => {
    const c = { total: rows.length, needsAttention: 0, met: 0, onHold: 0, verify: 0, referred: 0, priority: 0, call: 0, hold: 0, metLedger: 0, adminQueue: 0, overdue: 0, dueToday: 0 };
    for (const r of rows) {
      const g = r.workflow?.group; if (g === "CALL") c.call++; else if (g === "HOLD") c.hold++; else if (g === "MET") c.metLedger++; else if (g === "ADMIN") c.adminQueue++;
      if (r.workflow?.group === "CALL" && r.workflow.overdue) c.overdue++; if (r.workflow?.group === "CALL" && r.workflow.dueToday) c.dueToday++;
      if (r.requirement === "MET") c.met++; else if (r.requirement === "HOLD") c.onHold++; else if (r.requirement === "VERIFY") c.verify++;
      if (["FOLLOW_UP", "PRIORITY_FOLLOW_UP", "REFER_ADMIN"].includes(r.action)) c.needsAttention++;
      if (r.referred) c.referred++; if (r.priority) c.priority++;
    }
    return c;
  };

  // ===================================================================== handlers
  const H: Record<string, (a: any[], who: any) => Promise<any>> = {
    /** Who am I for this module? (drives menu + page mode). Never returns financial data. */
    async fuWhoAmI(_a, who) {
      const admin = isAdmin(who), asg = await myAssignment(who);
      return { isAdmin: admin, classCode: asg?.class_code || null, classLabel: asg ? classLabel(asg.class_code) : null, phase: phaseFor(today(), await loadPolicy()) };
    },

    // ---------- in-charge assignment (Management only) ----------
    async fuListAssignments(_a, who) {
      requireAdmin(who);
      const year = await currentYear();
      const enr = must(await db.from("student_enrollments").select("class").eq("academic_year", year), "Classes") || [];
      const found = new Set<string>(enr.map((e: any) => normClass(e.class)).filter(Boolean));
      const classes = sortClasses([...new Set([...STANDARD_CLASSES, ...found])]).filter((c) => classWeight(c) < 999);
      const rows = must(await db.from("class_incharge").select("*").eq("active", true), "Assignments") || [];
      const users = must(await db.from("users").select("id,name,role,is_active").eq("is_active", true).in("role", ELIGIBLE_ROLES), "Staff") || [];
      const byClass: Record<string, any> = {}; for (const r of rows) byClass[r.class_code] = r;
      return {
        classes: classes.map((c) => ({ code: c, label: classLabel(c), incharge: byClass[c] ? { userId: byClass[c].user_id, name: byClass[c].user_name, since: byClass[c].assigned_at, note: byClass[c].note } : null })),
        staff: users.map((u: any) => ({ id: u.id, name: u.name, role: u.role, classCode: rows.find((r: any) => r.user_id === u.id)?.class_code || null }))
          .sort((a: any, b: any) => S(a.name).localeCompare(S(b.name))),
      };
    },
    async fuAssignIncharge(a, who) {
      requireAdmin(who);
      const classCode = normClass(a[0]), userId = Number(a[1]), note = clip(a[2], 300);
      if (!STANDARD_CLASSES.includes(classCode)) throw new Error("Unknown class.");
      const u = must(await db.from("users").select("id,name,role,is_active").eq("id", userId).maybeSingle(), "User");
      if (!u || u.is_active === false || !ELIGIBLE_ROLES.includes(u.role)) throw new Error("This staff member is not eligible to be a class in-charge.");
      const now = new Date().toISOString();
      const cur = must(await db.from("class_incharge").select("*").eq("class_code", classCode).eq("active", true), "Current") || [];
      if (cur.some((r: any) => r.user_id === u.id)) throw new Error(`${u.name} is already the in-charge of ${classLabel(classCode)}.`);
      const own = must(await db.from("class_incharge").select("*").eq("user_id", u.id).eq("active", true), "Current") || [];
      for (const r of [...cur, ...own]) {
        must(await db.from("class_incharge").update({ active: false, ended_at: now, ended_by: S(who.name), end_reason: r.class_code === classCode ? "Reassigned" : "Moved to " + classLabel(classCode) }).eq("id", r.id), "End previous");
      }
      const ins = must(await db.from("class_incharge").insert({ class_code: classCode, user_id: u.id, user_name: u.name, is_primary: true, active: true, assigned_by: S(who.name), note: note || null }).select().single(), "Assign");
      await audit(who, "ASSIGN_INCHARGE", "class_incharge", ins?.id, { previous: [...cur, ...own].map((r: any) => ({ class: r.class_code, user: r.user_name })) }, { class: classCode, user: u.name, note });
      return { ok: true };
    },
    async fuRemoveIncharge(a, who) {
      requireAdmin(who);
      const classCode = normClass(a[0]), reason = clip(a[1], 300);
      if (!reason) throw new Error("A reason is required.");
      const cur = must(await db.from("class_incharge").select("*").eq("class_code", classCode).eq("active", true), "Current") || [];
      if (!cur.length) throw new Error("This class has no in-charge.");
      must(await db.from("class_incharge").update({ active: false, ended_at: new Date().toISOString(), ended_by: S(who.name), end_reason: reason }).eq("class_code", classCode).eq("active", true), "Remove");
      await audit(who, "REMOVE_INCHARGE", "class_incharge", classCode, { user: cur[0].user_name }, { reason });
      return { ok: true };
    },
    async fuInchargeHistory(a, who) {
      requireAdmin(who);
      const classCode = S(a[0]) ? normClass(a[0]) : "";
      let q = db.from("class_incharge").select("*").order("assigned_at", { ascending: false }); if (classCode) q = q.eq("class_code", classCode);
      return (must(await q, "History") || []).slice(0, 200).map((r: any) => ({ classLabel: classLabel(r.class_code), name: r.user_name, active: r.active, assignedBy: r.assigned_by, assignedAt: r.assigned_at, endedBy: r.ended_by, endedAt: r.ended_at, endReason: r.end_reason, note: r.note }));
    },

    // ---------- teacher: own class only ----------
    async fuMyClass(_a, who) {
      const asg = await myAssignment(who);
      if (!asg) throw new Error("You are not assigned as a class in-charge.");
      const rows = await evaluateClass(asg.class_code, false);       // class comes from the server, never from the request
      return { classLabel: classLabel(asg.class_code), summary: summarize(rows), students: rows };
    },
    async fuLogContact(a, who) {
      const p = a[0] || {}, uuid = S(p.studentUuid);
      const asg = await myAssignment(who);
      let classCode = asg?.class_code;
      if (isAdmin(who) && !classCode) {
        const e = must(await db.from("student_enrollments").select("class").eq("academic_year", await currentYear()).eq("student_uuid", uuid).order("id", { ascending: false }).limit(1), "Enrollment") || [];
        classCode = e[0]?.class;
      }
      if (!classCode) throw new Error("You are not assigned as a class in-charge.");
      const year = await currentYear();
      const e = must(await db.from("student_enrollments").select("class,enrollment_type,leaving_date").eq("academic_year", year).eq("student_uuid", uuid).order("id", { ascending: false }).limit(1), "Enrollment") || [];
      if (!e[0] || S(e[0].class) !== S(classCode) || enrInactive(e[0])) throw new Error("This student is not in your class.");
      const outcome = S(p.outcome).toUpperCase(); if (!OUTCOMES.includes(outcome)) throw new Error("Choose a valid outcome.");
      const on = isIso(p.contactedOn) ? S(p.contactedOn) : today(); if (on > today()) throw new Error("Contact date cannot be in the future.");
      const promised = S(p.promisedOn) ? (isIso(p.promisedOn) ? S(p.promisedOn) : (() => { throw new Error("Promised date is not valid."); })()) : null;
      if (outcome === "PROMISED" && !promised) throw new Error("Enter the promised payment date.");
      // Class teachers can promise/postpone at most 2 weeks from the call date; administration has no limit.
      if (promised && !isAdmin(who) && promised > addDays(on, MAX_TEACHER_DAYS)) throw new Error(`Teachers can set a follow-up or payment date up to ${MAX_TEACHER_DAYS / 7} weeks from the call date (${addDays(on, MAX_TEACHER_DAYS)}). For a longer period, send the case to administration.`);
      // Sending a case to administration needs the problem written in the teacher's own words.
      if (outcome === "REFERRED" && S(p.remark).replace(/\s+/g, " ").length < MIN_REFERRAL_REMARK) throw new Error("Please type the reason or problem in the remarks. Administration needs it to act on this case.");
      const note = S(p.response).toUpperCase();
      if (note && outcome === "PROMISED" && !COMMIT_NOTES.includes(note)) throw new Error("Choose a valid note for the payment commitment.");
      if (note && outcome === "REFERRED" && !REFER_REASONS.includes(note)) throw new Error("Choose a valid reason for referring to administration.");
      let committed: number | null = null;
      if (p.committedAmount !== undefined && p.committedAmount !== null && S(p.committedAmount) !== "") {
        if (outcome !== "PROMISED") throw new Error("A committed amount can only be recorded with a payment commitment.");
        committed = Number(p.committedAmount); if (!isFinite(committed) || committed <= 0 || committed > 10000000) throw new Error("Committed amount must be a positive number.");
        committed = R2(committed);
      }
      const u = await userByName(S(who.name));
      const row = { student_uuid: uuid, class_code: classCode, academic_year: year, contacted_on: on, outcome, response: (note && (outcome === "PROMISED" || outcome === "REFERRED") ? note : clip(p.response, 300)) || null, promised_on: promised, ...(committed != null ? { committed_amount: committed } : {}), remark: clip(p.remark, 500) || null, referred: outcome === "REFERRED" || !!p.referred, created_by: S(who.name), created_by_id: u?.id ?? null };
      const ins = must(await db.from("fu_contacts").insert(row).select().single(), "Save contact");
      await audit(who, row.referred ? "REFER_TO_ADMIN" : "LOG_CONTACT", "fu_contacts", ins?.id, null, { student: uuid, outcome, promised, referred: row.referred });
      return { ok: true };
    },
    async fuContactHistory(a, who) {
      const uuid = S(a[0]); const asg = await myAssignment(who);
      if (!isAdmin(who)) {
        const e = must(await db.from("student_enrollments").select("class").eq("academic_year", await currentYear()).eq("student_uuid", uuid).order("id", { ascending: false }).limit(1), "Enrollment") || [];
        if (!asg || !e[0] || S(e[0].class) !== S(asg.class_code)) throw new Error("This student is not in your class.");
      }
      const contacts = (must(await db.from("fu_contacts").select("contacted_on,outcome,response,promised_on,committed_amount,remark,referred,created_by,created_at").eq("student_uuid", uuid).order("created_at", { ascending: false }), "History") || []);
      const decisions = (must(await db.from("fu_admin_decisions").select("decision,amount,review_on,reason_code,note,decided_by,decided_at").eq("student_uuid", uuid).order("decided_at", { ascending: false }), "Decisions") || [])
        .map((d: any) => ({ contacted_on: S(d.decided_at).slice(0, 10), outcome: d.decision === "HOLD" ? "ADMIN_HOLD" : "ADMIN_AMOUNT", promised_on: d.review_on || null, committed_amount: d.amount ?? null, remark: d.note || null, response: d.reason_code || null, referred: false, created_by: d.decided_by, created_at: d.decided_at, admin_decision: true }));
      return [...contacts, ...decisions].sort((x: any, y: any) => S(y.created_at).localeCompare(S(x.created_at))).slice(0, 50);
    },

    // ---------- admin: all classes, full detail, configuration ----------
    async fuAdminClass(a, who) {
      requireAdmin(who);
      const classCode = normClass(a[0]); if (!STANDARD_CLASSES.includes(classCode)) throw new Error("Unknown class.");
      const rows = await evaluateClass(classCode, true);
      const inc = must(await db.from("class_incharge").select("user_name").eq("class_code", classCode).eq("active", true).maybeSingle(), "In-charge");
      return { classLabel: classLabel(classCode), incharge: inc?.user_name || null, summary: summarize(rows), students: rows };
    },
    /** One call for the whole school. The records are read once (loadSchool), and each class returns a
     *  compact row per student (no names / phones / amounts) holding only the fields the browser's bucketOf() needs, so the
     *  Overview is tallied with exactly the same rules as Class detail and every class adds up to its total. */
    /** Payment reminders queue (Management only): students whose promised date has passed, still inside the grace period,
     *  with the WhatsApp reminder the administrator should send now. Read-only against the fee ledger. */
    async fuReminderQueue(_a, who) {
      requireAdmin(who);
      const [shared, sentRes] = await Promise.all([loadSchool(), db.from("fu_reminders").select("student_uuid,contact_id,stage,sent_by,sent_at")]);
      const out: any[] = [], lists: any[][] = await Promise.all(STANDARD_CLASSES.map((c) => evaluateClass(c, true, shared)));
      const sentRows = must(sentRes, "Reminders") || [];
      lists.forEach((rows, i) => { for (const r of rows) {
        const wf = r.workflow; if (!wf || !["PROMISE_GRACE", "NO_ANSWER_NOTICE"].includes(wf.code) || !wf.reminder || wf.reminder.stage < 1) continue;
        const rem = wf.reminder, sent = sentRows.find((x: any) => S(x.student_uuid) === S(r.studentUuid) && Number(x.contact_id) === Number(rem.contactId) && Number(x.stage) === rem.stage);
        out.push({ studentUuid: r.studentUuid, studentId: r.studentId, name: r.name, fatherName: r.fatherName, phone: r.phone, classCode: STANDARD_CLASSES[i], classLabel: r.classLabel,
          stage: rem.stage, contactId: rem.contactId, promisedOn: rem.promisedOn || null, contactedOn: rem.contactedOn || null, callOn: rem.callOn, committedAmount: wf.committedAmount,
          outstanding: r.admin?.outstanding ?? null, sent: !!sent, sentBy: sent ? S(sent.sent_by) : null, sentAt: sent ? S(sent.sent_at) : null });
      } });
      out.sort((a, b) => a.stage - b.stage || classWeight(a.classCode) - classWeight(b.classCode) || S(a.name).localeCompare(S(b.name)));
      return { today: today(), reminders: out };
    },
    /** Records that the administrator opened/sent the WhatsApp reminder. Only a record: nothing is sent from the server. */
    async fuMarkReminderSent(a, who) {
      requireAdmin(who);
      const uuid = S(a[0]), contactId = Number(a[1]), stage = Number(a[2]);
      if (!uuid || !Number.isInteger(contactId) || ![1, 2, 3].includes(stage)) throw new Error("Invalid reminder.");
      const c = must(await db.from("fu_contacts").select("id,student_uuid,outcome").eq("id", contactId).maybeSingle(), "Contact");
      if (!c || S(c.student_uuid) !== uuid || (stage === 3) !== (S(c.outcome) === "NO_ANSWER")) throw new Error("Reminder does not match this student.");
      const ex = must(await db.from("fu_reminders").select("id").eq("contact_id", contactId).eq("stage", stage), "Reminder") || [];
      if (ex.length) return { ok: true, already: true };
      const ins = must(await db.from("fu_reminders").insert({ student_uuid: uuid, contact_id: contactId, stage, sent_by: S(who.name), sent_at: new Date().toISOString() }).select().single(), "Save reminder");
      await audit(who, "REMINDER_SENT", "fu_reminders", ins?.id, null, { student: uuid, stage });
      return { ok: true };
    },
    async fuAdminOverview(_a, who) {
      requireAdmin(who);
      const [asg, shared] = await Promise.all([db.from("class_incharge").select("class_code,user_name").eq("active", true), loadSchool()]);
      const done: any[] = await Promise.all(STANDARD_CLASSES.map(async (c) => {
        const rows = await evaluateClass(c, false, shared);
        return { code: c, label: classLabel(c), ...summarize(rows), rows: rows.map((r: any) => ({
          requirement: r.requirement, action: r.action, reason: S(r.reason).slice(0, 40), referred: r.referred, holdUntil: r.holdUntil,
          lastContactOn: r.lastContactOn, lastContactOutcome: r.lastContactOutcome, promisedOn: r.promisedOn, workflow: r.workflow })) };
      }));
      const inc = must(asg, "In-charge") || [];
      return done.map((o) => ({ ...o, incharge: inc.find((x: any) => x.class_code === o.code)?.user_name || null }));
    },
    async fuGetPolicy(_a, who) { requireAdmin(who); return await loadPolicy(); },
    async fuSavePolicy(a, who) {
      requireAdmin(who);
      const prev = await loadPolicy(); const next = validatePolicy(a[0]);
      must(await db.from("fu_settings").upsert({ key: "policy", value: next, updated_by: S(who.name), updated_at: new Date().toISOString() }, { onConflict: "key" }), "Save policy");
      await audit(who, "SAVE_POLICY", "fu_settings", "policy", prev, next);
      return next;
    },
    /** The administrator's decision on a referred case. Exactly two decisions exist. Recording one marks the referral as acted on,
     *  so it never reappears in the administration queue. Writes only fu_admin_decisions (+ audit); never any fee table. */
    async fuAdminDecide(a, who) {
      requireAdmin(who);
      const p = a[0] || {}, uuid = S(p.studentUuid), kind = S(p.decision).toUpperCase();
      if (!uuid) throw new Error("Student is required.");
      if (kind !== "REQUIRE_AMOUNT" && kind !== "HOLD") throw new Error("Choose a decision: specify the amount to be paid, or place on hold.");
      const year = await currentYear();
      const e = must(await db.from("student_enrollments").select("class,enrollment_type,leaving_date").eq("academic_year", year).eq("student_uuid", uuid).order("id", { ascending: false }).limit(1), "Enrollment") || [];
      if (!e[0] || enrInactive(e[0])) throw new Error("This student is not an active student of the current year.");
      const note = clip(p.note, 500) || null;
      let amount: number | null = null, reviewOn: string | null = null, reason: string | null = null;
      if (S(p.reviewOn) && (!isIso(p.reviewOn) || S(p.reviewOn) <= today())) throw new Error("Choose a follow-up / review date after today.");
      if (S(p.reviewOn)) reviewOn = S(p.reviewOn);
      if (kind === "REQUIRE_AMOUNT") {
        amount = Number(p.amount); if (!isFinite(amount) || amount <= 0 || amount > 10000000) throw new Error("Enter the amount the parent must pay (greater than zero).");
        amount = R2(amount);
      } else {
        if (!reviewOn) throw new Error("Choose a review date after today.");
        reason = S(p.reason).toUpperCase(); if (!HOLD_REASONS.includes(reason)) throw new Error("Choose why the case is on hold.");
      }
      const row = { student_uuid: uuid, class_code: S(e[0].class), academic_year: year, decision: kind, amount, review_on: reviewOn, ...(reason ? { reason_code: reason } : {}), note, decided_by: S(who.name) };
      const ins = must(await db.from("fu_admin_decisions").insert(row).select().single(), "Save decision");
      await audit(who, kind === "HOLD" ? "ADMIN_DECIDE_HOLD" : "ADMIN_DECIDE_AMOUNT", "fu_admin_decisions", ins?.id, null, { student: uuid, kind, amount, reviewOn });
      return { ok: true };
    },
    /** READ-ONLY fee picture of one student for administrators (charges, payments, allocations). Nothing is written. */
    async fuAdminFeeDetail(a, who) {
      requireAdmin(who);
      const uuid = S(a[0]); if (!uuid) throw new Error("Student is required.");
      const year = await currentYear();
      const st = must(await db.from("students").select("student_uuid,student_id,name").eq("student_uuid", uuid).maybeSingle(), "Student");
      if (!st) throw new Error("Student not found.");
      const sid = S(st.student_id);
      const [charges, pays] = await Promise.all([
        must(await db.from("fee_charges").select("student_id,academic_year,fee_type_code,amount").eq("student_id", sid), "Charges") || [],
        must(await db.from("fee_payments").select("*").eq("student_id", sid), "Payments") || [],
      ]);
      const live = pays.filter((p: any) => !p.void);
      const allocs = live.length ? (must(await db.from("fee_payment_allocations").select("payment_id,academic_year,fee_type_code,amount").in("payment_id", pays.map((p: any) => p.id)), "Allocations") || []) : [];
      const account = buildAccount({ charges, payments: live, allocs: allocs.filter((x: any) => live.some((p: any) => p.id === x.payment_id)) }, year);
      const byType: Record<string, { code: string; assigned: number; paid: number; balance: number }> = {};
      for (const c of charges) if (S(c.academic_year) === year) (byType[S(c.fee_type_code)] ??= { code: S(c.fee_type_code), assigned: 0, paid: 0, balance: 0 }).assigned = R2(byType[S(c.fee_type_code)]?.assigned + Number(c.amount) || Number(c.amount));
      const liveIds = new Set(live.map((p: any) => p.id));
      for (const x of allocs) if (liveIds.has(x.payment_id) && S(x.academic_year) === year) { const k = S(x.fee_type_code); (byType[k] ??= { code: k, assigned: 0, paid: 0, balance: 0 }).paid = R2((byType[k]?.paid || 0) + Number(x.amount)); }
      for (const k of Object.keys(account.byCode)) (byType[k] ??= { code: k, assigned: 0, paid: 0, balance: 0 });
      for (const k of Object.keys(byType)) byType[k].balance = R2(account.byCode[k] ?? Math.max(0, byType[k].assigned - byType[k].paid));
      const cats = (id: any) => allocs.filter((x: any) => x.payment_id === id).map((x: any) => ({ code: S(x.fee_type_code), year: S(x.academic_year), amount: Number(x.amount) }));
      const list = pays.map((p: any) => ({ id: p.id, receipt: S(p.receipt_id), date: p.pay_date || null, mode: S(p.mode), amount: Number(p.amount), void: !!p.void, voidReason: S(p.void_reason), receivedBy: S(p.received_by), remarks: S(p.remarks), categories: cats(p.id) }))
        .sort((x: any, y: any) => S(y.date).localeCompare(S(x.date)) || (y.id - x.id)).slice(0, 200);
      const last = list.find((p: any) => !p.void && p.date) || null;
      const assigned = R2(Object.values(byType).reduce((s, x) => s + x.assigned, 0));
      const paid = R2(Object.values(byType).reduce((s, x) => s + x.paid, 0));
      return { studentId: sid, name: S(st.name), year, assigned, paid, outstanding: account.outstanding, byType: Object.values(byType), lastPayment: last, payments: list };
    },
    async fuSetHold(a, who) {
      requireAdmin(who);
      const uuid = S(a[0]), until = S(a[1]), reason = clip(a[2], 300);
      if (!isIso(until) || until < today()) throw new Error("Choose a hold end date that is today or later.");
      if (!reason) throw new Error("A reason is required.");
      must(await db.from("fu_holds").update({ active: false, cleared_by: S(who.name), cleared_at: new Date().toISOString() }).eq("student_uuid", uuid).eq("active", true), "Clear old hold");
      const ins = must(await db.from("fu_holds").insert({ student_uuid: uuid, hold_until: until, reason, set_by: S(who.name) }).select().single(), "Hold");
      await audit(who, "SET_HOLD", "fu_holds", ins?.id, null, { student: uuid, until, reason });
      return { ok: true };
    },
    async fuClearHold(a, who) {
      requireAdmin(who);
      const uuid = S(a[0]);
      must(await db.from("fu_holds").update({ active: false, cleared_by: S(who.name), cleared_at: new Date().toISOString() }).eq("student_uuid", uuid).eq("active", true), "Clear hold");
      await audit(who, "CLEAR_HOLD", "fu_holds", uuid, null, { student: uuid });
      return { ok: true };
    },
    async fuSetOverride(a, who) {
      requireAdmin(who);
      const uuid = S(a[0]), action = S(a[1]).toUpperCase(), reason = clip(a[2], 300), note = clip(a[3], 160), exp = S(a[4]);
      if (!ACTIONS.includes(action as any) || action === "VERIFY") throw new Error("Choose a valid action.");
      if (!reason) throw new Error("A reason is required for an override.");
      if (exp && !isIso(exp)) throw new Error("Expiry date is not valid.");
      must(await db.from("fu_overrides").update({ active: false, cleared_by: S(who.name), cleared_at: new Date().toISOString() }).eq("student_uuid", uuid).eq("active", true), "Clear old override");
      const ins = must(await db.from("fu_overrides").insert({ student_uuid: uuid, action, reason, teacher_note: note || null, expires_on: exp || null, set_by: S(who.name) }).select().single(), "Override");
      await audit(who, "SET_OVERRIDE", "fu_overrides", ins?.id, null, { student: uuid, action, reason, exp });
      return { ok: true };
    },
    async fuClearOverride(a, who) {
      requireAdmin(who);
      const uuid = S(a[0]);
      must(await db.from("fu_overrides").update({ active: false, cleared_by: S(who.name), cleared_at: new Date().toISOString() }).eq("student_uuid", uuid).eq("active", true), "Clear override");
      await audit(who, "CLEAR_OVERRIDE", "fu_overrides", uuid, null, { student: uuid });
      return { ok: true };
    },

    // ---------- restriction workflow: ONLY an administrator can propose / authorise ----------
    async fuProposeRestriction(a, who) {
      requireAdmin(who);
      const uuid = S(a[0]), scope = (Array.isArray(a[1]) ? a[1] : []).map(S).filter((x: string) => SCOPES.includes(x)), reason = clip(a[2], 300);
      if (!scope.length) throw new Error("Choose at least one restriction scope."); if (!reason) throw new Error("A reason is required.");
      const e = must(await db.from("student_enrollments").select("class").eq("academic_year", await currentYear()).eq("student_uuid", uuid).order("id", { ascending: false }).limit(1), "Enrollment") || [];
      if (!e[0]) throw new Error("Student not found.");
      const ins = must(await db.from("fu_restrictions").insert({ student_uuid: uuid, class_code: e[0].class, scope, reason, status: "proposed", proposed_by: S(who.name) }).select().single(), "Propose");
      await audit(who, "PROPOSE_RESTRICTION", "fu_restrictions", ins?.id, null, { student: uuid, scope, reason });
      return { ok: true };
    },
    async fuDecideRestriction(a, who) {
      requireAdmin(who);
      const id = Number(a[0]), decision = S(a[1]).toLowerCase(), why = clip(a[2], 300);
      if (!["authorised", "rejected", "lifted"].includes(decision)) throw new Error("Choose authorise, reject or lift.");
      if (!why) throw new Error("A reason is required for the decision.");
      const r = must(await db.from("fu_restrictions").select("*").eq("id", id).maybeSingle(), "Restriction");
      if (!r) throw new Error("Restriction not found.");
      const ok = (decision === "lifted" && r.status === "authorised") || (decision !== "lifted" && r.status === "proposed");
      if (!ok) throw new Error(`A ${r.status} restriction cannot be ${decision}.`);
      must(await db.from("fu_restrictions").update({ status: decision, decided_by: S(who.name), decided_at: new Date().toISOString(), decision_reason: why }).eq("id", id), "Decide");
      await audit(who, "RESTRICTION_" + decision.toUpperCase(), "fu_restrictions", id, { status: r.status }, { status: decision, why });
      return { ok: true };
    },
    async fuAdminActivity(a, who) {
      requireAdmin(who);
      const contacts = must(await db.from("fu_contacts").select("student_uuid,class_code,contacted_on,outcome,promised_on,referred,created_by,created_at").order("created_at", { ascending: false }), "Activity") || [];
      const audits = must(await db.from("audit_logs").select("ts,user_name,action,entity,entity_id,new_value").eq("module", "FeeFollowUp").order("ts", { ascending: false }), "Audit") || [];
      return { contacts: contacts.slice(0, 200).map((c: any) => ({ ...c, classLabel: classLabel(c.class_code) })), audit: audits.slice(0, 200) };
    },
  };
  return { handlers: H, _internal: { evaluateClass, myAssignment, loadPolicy } };
}
