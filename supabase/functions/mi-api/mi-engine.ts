// =============================================================================
// mi-engine.ts — PURE metric / rule engine for Management Intelligence (no I/O, unit-tested).
// Every number returned here is a Metric{ key, scope, value, numerator, denominator, formula, source_table, verification }.
// Nothing is estimated: when the data needed for a metric is absent, the metric is OMITTED (never zero-filled).
// "Overdue" is only ever derived for management ACTIONS (which have a due date); marks are NOT called overdue
// because no marks deadline exists in the portal.
// =============================================================================

export const CLASSES = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
export const AREAS = ["ATTENDANCE", "HOMEWORK", "MARKS", "SYLLABUS"] as const;
export type Area = typeof AREAS[number];
export const normClass = (v: any): string => {
  const s = String(v ?? "").trim().replace(/^class\s*/i, "");
  if (/^nursery$/i.test(s)) return "Nursery"; if (/^lkg$/i.test(s)) return "LKG"; if (/^ukg$/i.test(s)) return "UKG";
  return /^\d+$/.test(s) ? String(Number(s)) : s;
};
const S = (v: any) => (v == null ? "" : String(v)).trim();
const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (a: number, b: number) => (b > 0 ? r1((a / b) * 100) : null);
const norm = (s: any) => S(s).toLowerCase().replace(/\s+/g, " ");

export interface Settings {
  thresholds: { attention: number; high: number; critical: number };   // attendance %, management warning levels (not disciplinary)
  repeatedAbsenceDays: number; attendanceDropPts: number; marksDropPts: number; homeworkCoveragePct: number;
  verifyCloseTime: string;       // IST, Saturday
}
export const DEFAULT_SETTINGS: Settings = { thresholds: { attention: 90, high: 85, critical: 75 }, repeatedAbsenceDays: 3, attendanceDropPts: 5, marksDropPts: 10, homeworkCoveragePct: 90, verifyCloseTime: "21:30" };
export function mergeSettings(v: any): Settings {
  const o: any = v && typeof v === "object" ? v : {};
  return { ...DEFAULT_SETTINGS, ...o, thresholds: { ...DEFAULT_SETTINGS.thresholds, ...(o.thresholds || {}) } };
}
export function validateSettings(s: Settings) {
  const t = s.thresholds;
  if (!(t.critical > 0 && t.critical < t.high && t.high < t.attention && t.attention <= 100)) throw new Error("Thresholds must satisfy 0 < critical < high < attention <= 100.");
  if (!/^\d{2}:\d{2}$/.test(s.verifyCloseTime)) throw new Error("Close time must be HH:MM.");
  for (const k of ["repeatedAbsenceDays", "attendanceDropPts", "marksDropPts", "homeworkCoveragePct"] as const) if (!(Number(s[k]) > 0)) throw new Error(k + " must be positive.");
}

// ---------------- dates (IST, Monday–Saturday) ----------------
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const dow = (d: string) => new Date(d + "T00:00:00Z").getUTCDay();           // 0 Sun .. 6 Sat
export const istDate = (d: Date) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
export const istTime = (d: Date) => new Date(d.getTime() + 330 * 60000).toISOString().slice(11, 16);
/** Mon–Sat week containing `d`. Sunday belongs to the week that just ended. */
export function weekOf(d: string) {
  const w = dow(d), back = w === 0 ? 6 : w - 1, start = addDays(d, -back);
  return { start, end: addDays(start, 5) };
}
export const prevWeek = (start: string) => ({ start: addDays(start, -7), end: addDays(start, -2) });
export const daysOf = (w: { start: string; end: string }) => Array.from({ length: 6 }, (_, i) => addDays(w.start, i));
/** The most recent COMPLETED reporting week at `now` (a week is complete after Saturday 22:00 IST). */
export function lastCompletedWeek(now: Date) {
  const d = istDate(now), t = istTime(now), cur = weekOf(d);
  return dow(d) === 6 && t >= "22:00" ? cur : dow(d) === 0 ? cur : prevWeek(cur.start);
}
export const isWeekOpenForVerification = (now: Date, weekStart: string, closeTime: string) => {
  const d = istDate(now), t = istTime(now), wk = weekOf(d);
  const w = dow(d); return wk.start === weekStart && w !== 0 && (w < 6 || t < closeTime);   // Mon..Sat until the close time
};

// ---------------- holidays ----------------
export interface Holiday { date_from: string; date_to: string; classes?: string; session?: string; reason?: string }
/** Is (date, class, session) a non-working slot? Sundays, plus any holiday covering it. session: "Morning"|"Afternoon"|"" (whole day). */
export function isOff(date: string, cls: string, session: string, hs: Holiday[]): boolean {
  if (dow(date) === 0) return true;
  for (const h of hs) {
    if (date < h.date_from || date > h.date_to) continue;
    const cl = S(h.classes), ses = S(h.session).toLowerCase();
    const forClass = !cl || /^all$/i.test(cl) || cl.split(/[,;|]/).map(normClass).includes(cls);
    const forSession = !ses || /full/.test(ses) || /both/.test(ses) || ses === S(session).toLowerCase() || !session;
    if (forClass && forSession) return true;
  }
  return false;
}
/** A day is off for the WHOLE day only when a holiday covers every session (or it is a Sunday). A Morning-/Afternoon-only
 *  holiday (production has several "Afternoon" holidays) leaves the other session working (QA defect D-004). */
export function isOffAllDay(date: string, cls: string, hs: Holiday[]): boolean {
  if (dow(date) === 0) return true;
  for (const h of hs) {
    if (date < h.date_from || date > h.date_to) continue;
    const cl = S(h.classes), ses = S(h.session).toLowerCase();
    const forClass = !cl || /^all$/i.test(cl) || cl.split(/[,;|]/).map(normClass).includes(cls);
    if (forClass && (!ses || /full|both|^all/.test(ses))) return true;
  }
  return false;
}
export const workingDays = (w: { start: string; end: string }, cls: string, hs: Holiday[]) => daysOf(w).filter((d) => !isOffAllDay(d, cls, hs));

// ---------------- metric type ----------------
export interface Metric { key: string; scope: "school" | "class" | "teacher" | "subject"; scope_id: string; value: number | null; numerator?: number | null; denominator?: number | null; unit: string; formula: string; source_table: string; verification: "SYSTEM" | "VERIFIED" | "UNVERIFIED"; }
const M = (key: string, scope: Metric["scope"], scope_id: string, value: number | null, unit: string, formula: string, source: string, numerator: number | null = null, denominator: number | null = null, verification: Metric["verification"] = "SYSTEM"): Metric =>
  ({ key, scope, scope_id, value, numerator, denominator, unit, formula, source_table: source, verification });

// ---------------- attendance ----------------
export interface AttRow { student_uuid: string; class: string; att_date: string; session: string; status: string; marked_at?: string | null }
/** Sessions a class normally uses = sessions with records on >= 3 distinct days in the history window. */
export function inferSessions(history: AttRow[]): Record<string, string[]> {
  const days: Record<string, Record<string, Set<string>>> = {};
  for (const r of history) { const c = normClass(r.class); ((days[c] ||= {})[S(r.session)] ||= new Set()).add(r.att_date); }
  const out: Record<string, string[]> = {};
  for (const c of Object.keys(days)) out[c] = Object.keys(days[c]).filter((s) => days[c][s].size >= 3).sort();
  return out;
}
export function attendanceBand(p: number | null, t: Settings["thresholds"]): "OK" | "ATTENTION" | "HIGH" | "CRITICAL" | "NO_DATA" {
  if (p == null) return "NO_DATA"; return p < t.critical ? "CRITICAL" : p < t.high ? "HIGH" : p < t.attention ? "ATTENTION" : "OK";
}
export function attendanceAnalysis(rows: AttRow[], week: { start: string; end: string }, hs: Holiday[], sessions: Record<string, string[]>, s: Settings) {
  const inWeek = rows.filter((r) => r.att_date >= week.start && r.att_date <= week.end && !isOff(r.att_date, normClass(r.class), S(r.session), hs));
  const byClass: Record<string, { p: number; a: number }> = {}, byDay: Record<string, { p: number; a: number }> = {};
  const absDays: Record<string, Set<string>> = {}, slotsSeen = new Set<string>(); let late = 0, marked = 0;
  for (const r of inWeek) {
    const c = normClass(r.class), p = r.status === "P" ? 1 : 0, a = r.status === "A" ? 1 : 0;
    (byClass[c] ||= { p: 0, a: 0 }).p += p; byClass[c].a += a;
    (byDay[r.att_date] ||= { p: 0, a: 0 }).p += p; byDay[r.att_date].a += a;
    if (a) (absDays[c + "|" + r.student_uuid] ||= new Set()).add(r.att_date);
    const slot = c + "|" + r.att_date + "|" + S(r.session);
    if (!slotsSeen.has(slot)) { slotsSeen.add(slot); if (r.marked_at) { marked++; if (istDate(new Date(r.marked_at)) > r.att_date) late++; } }
  }
  const missing: { classCode: string; date: string; session: string }[] = []; let expected = 0;
  for (const c of CLASSES) for (const d of workingDays(week, c, hs)) for (const ses of sessions[c] || []) {
    if (isOff(d, c, ses, hs)) continue; expected++;
    if (!slotsSeen.has(c + "|" + d + "|" + ses)) missing.push({ classCode: c, date: d, session: ses });
  }
  const repeated = Object.entries(absDays).filter(([, d]) => d.size >= s.repeatedAbsenceDays).map(([k, d]) => ({ classCode: k.split("|")[0], studentUuid: k.split("|")[1], days: d.size }));
  return { byClass, byDay, missing, expected, repeated, late, marked };
}

// ---------------- exams ----------------
export interface MarkRow { class: string; student_id: string; student_name?: string; bucket: string; component?: string; subject: string; scored: number | null; max: number | null; absent?: boolean; entered_at?: string }
export function examAnalysis(rows: MarkRow[], s: Settings) {
  const scored = rows.filter((r) => r.scored != null && !r.absent && Number(r.max) > 0);
  const agg = (rs: MarkRow[]) => { const a = rs.reduce((n, r) => n + Number(r.scored), 0), b = rs.reduce((n, r) => n + Number(r.max), 0); return { a, b, p: pct(a, b) }; };
  const group = (rs: MarkRow[], f: (r: MarkRow) => string) => { const m: Record<string, MarkRow[]> = {}; for (const r of rs) (m[f(r)] ||= []).push(r); return m; };
  const byClass = Object.fromEntries(Object.entries(group(scored, (r) => normClass(r.class))).map(([k, v]) => [k, agg(v)]));
  const bySubject = Object.fromEntries(Object.entries(group(scored, (r) => normClass(r.class) + "|" + norm(r.subject))).map(([k, v]) => [k, agg(v)]));
  const missing = rows.filter((r) => r.scored == null && !r.absent);
  const missingByClass: Record<string, number> = {}; for (const r of missing) missingByClass[normClass(r.class)] = (missingByClass[normClass(r.class)] || 0) + 1;
  const entered = rows.filter((r) => r.scored != null || r.absent).length;
  // declining: each student's average % in their LAST TWO exam buckets (ordered by first entry time); needs >=2 scored subject rows in each
  const order = new Map<string, string>(); for (const r of rows) { const t = S(r.entered_at) || "~"; if (!order.has(r.bucket) || t < order.get(r.bucket)!) order.set(r.bucket, t); }
  const declining: { classCode: string; studentId: string; name: string; from: number; to: number; drop: number; buckets: string[] }[] = [];
  const perStudent = group(scored, (r) => normClass(r.class) + "|" + r.student_id);
  for (const [k, rs] of Object.entries(perStudent)) {
    const bks = [...new Set(rs.map((r) => r.bucket))].sort((a, b) => (order.get(a)! < order.get(b)! ? -1 : 1));
    if (bks.length < 2) continue;
    const [pb, lb] = bks.slice(-2), a = rs.filter((r) => r.bucket === pb), b = rs.filter((r) => r.bucket === lb);
    if (a.length < 2 || b.length < 2) continue;
    const pa = agg(a).p!, pbv = agg(b).p!, drop = r1(pa - pbv);
    if (drop >= s.marksDropPts) declining.push({ classCode: k.split("|")[0], studentId: rs[0].student_id, name: S(rs[0].student_name), from: pa, to: pbv, drop, buckets: [pb, lb] });
  }
  return { byClass, bySubject, missing, missingByClass, entered, total: rows.length, declining };
}

// ---------------- syllabus & homework ----------------
export function syllabusAnalysis(lessonsByClass: Record<string, number>, progress: { class: string; state: string; completed_on?: string | null; updated_at?: string }[], week: { start: string; end: string }) {
  const done: Record<string, number> = {}, doneWeek: Record<string, number> = {}, upd: Record<string, number> = {}, inprog: Record<string, number> = {};
  for (const p of progress) {
    const c = normClass(p.class), st = S(p.state).toUpperCase();
    if (st === "TRUE") { done[c] = (done[c] || 0) + 1; const on = S(p.completed_on) || S(p.updated_at).slice(0, 10); if (on >= week.start && on <= week.end) doneWeek[c] = (doneWeek[c] || 0) + 1; }
    if (st === "IN_PROGRESS") inprog[c] = (inprog[c] || 0) + 1;
    const u = S(p.updated_at).slice(0, 10); if (u >= week.start && u <= week.end) upd[c] = (upd[c] || 0) + 1;
  }
  return { done, doneWeek, inprog, updatedThisWeek: upd, lessons: lessonsByClass };
}
export interface HwEntry { entry_date: string; class: string; subject: string }
export interface HwSlot { class: string; weekday: number | string; subject: string; teacher_name?: string; is_activity?: boolean }
const WD: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const wdNum = (v: any) => (typeof v === "number" ? v : WD[S(v).toLowerCase()] ?? Number(v));
export function homeworkAnalysis(entries: HwEntry[], slots: HwSlot[], week: { start: string; end: string }, hs: Holiday[]) {
  const out: Record<string, { expected: number; recorded: number; entries: number; hasTimetable: boolean }> = {};
  for (const c of CLASSES) {
    const cs = slots.filter((x) => normClass(x.class) === c && !x.is_activity);
    const days = workingDays(week, c, hs), es = entries.filter((e) => normClass(e.class) === c && e.entry_date >= week.start && e.entry_date <= week.end);
    const have = new Set(es.map((e) => e.entry_date + "|" + norm(e.subject)));
    let expected = 0, recorded = 0;
    for (const d of days) for (const sl of cs) if (wdNum(sl.weekday) === dow(d)) { expected++; if (have.has(d + "|" + norm(sl.subject))) recorded++; }
    out[c] = { expected, recorded, entries: es.length, hasTimetable: cs.length > 0 };
  }
  return out;
}

// ---------------- fees (aggregates only) ----------------
export function feeAnalysis(a: { year: string; week: { start: string; end: string }; charges: { student_id: string; academic_year: string; amount: number }[]; payments: { id: number; student_id: string; receipt_year: string; pay_date: string; amount: number; void: boolean }[]; allocations: { payment_id: number; amount: number }[]; studentClass: Record<string, string>; contacts: { student_uuid?: string; contacted_on: string; outcome: string; promised_on?: string | null }[]; weekEnd: string }) {
  const valid = a.payments.filter((p) => !p.void), voided = a.payments.filter((p) => p.void);
  const inWeek = (p: { pay_date: string }) => p.pay_date >= a.week.start && p.pay_date <= a.week.end;
  const sum = (xs: { amount: number }[]) => xs.reduce((n, x) => n + Number(x.amount || 0), 0);
  const charged: Record<string, number> = {}, paid: Record<string, number> = {};
  for (const c of a.charges.filter((c) => c.academic_year === a.year)) charged[c.student_id] = (charged[c.student_id] || 0) + Number(c.amount || 0);
  for (const p of valid.filter((p) => p.receipt_year === a.year)) paid[p.student_id] = (paid[p.student_id] || 0) + Number(p.amount || 0);
  const outByClass: Record<string, number> = {}; let outstanding = 0, studentsWithDue = 0;
  for (const sid of Object.keys(charged)) { const due = Math.max(0, charged[sid] - (paid[sid] || 0)); if (due > 0) { outstanding += due; studentsWithDue++; const c = a.studentClass[sid] || "Unmapped"; outByClass[c] = (outByClass[c] || 0) + due; } }
  const alloc: Record<number, number> = {}; for (const x of a.allocations) alloc[x.payment_id] = (alloc[x.payment_id] || 0) + Number(x.amount || 0);
  const allocIssues = valid.filter((p) => Math.abs((alloc[p.id] || 0) - Number(p.amount)) > 0.5).length;
  const weekPays = valid.filter((p) => inWeek(p) && p.receipt_year === a.year);
  const followups = a.contacts.filter((c) => c.contacted_on >= a.week.start && c.contacted_on <= a.week.end).length;
  const pendingPromises = a.contacts.filter((c) => S(c.outcome) === "PROMISED" && c.promised_on && c.promised_on <= a.weekEnd).length;
  return { weekCollected: sum(weekPays), weekReceipts: weekPays.length, yearCollected: sum(valid.filter((p) => p.receipt_year === a.year)), outstanding, studentsWithDue, outByClass,
    voidedWeek: { count: voided.filter(inWeek).length, amount: sum(voided.filter(inWeek)) }, voidedYear: { count: voided.filter((p) => p.receipt_year === a.year).length, amount: sum(voided.filter((p) => p.receipt_year === a.year)) },
    allocIssues, followupsWeek: followups, pendingPromises };
}

// ---------------- teacher scopes & verification ----------------
export interface Scope { userId: number; name: string; classCode: string; areas: Area[]; role: "IN_CHARGE" | "SUBJECT"; subjects: string[] }
/** Who is expected to verify what — built ONLY from verified mappings: class_incharge (user id) and timetable names that exactly match a
 *  user name (case/space-insensitive) or a recorded teacher_alias. Unmatched names are returned separately (never guessed). */
export function teacherScopes(users: { id: number; name: string; role: string; is_active?: boolean }[], incharge: { class_code: string; user_id: number }[], slots: HwSlot[], aliases: { alias_name: string; user_id: number }[]) {
  const act = users.filter((u) => u.is_active !== false), byName = new Map(act.map((u) => [norm(u.name), u])), byId = new Map(act.map((u) => [u.id, u]));
  const alias = new Map(aliases.map((a) => [norm(a.alias_name), a.user_id]));
  const scopes = new Map<string, Scope>(); const unmatched = new Map<string, number>();
  for (const i of incharge) { const u = byId.get(i.user_id); if (u) scopes.set(u.id + "|" + normClass(i.class_code), { userId: u.id, name: u.name, classCode: normClass(i.class_code), areas: [...AREAS], role: "IN_CHARGE", subjects: [] }); }
  for (const sl of slots) {
    if (sl.is_activity || !S(sl.teacher_name)) continue;
    const nm = norm(sl.teacher_name), u = byName.get(nm) || (alias.has(nm) ? byId.get(alias.get(nm)!) : undefined);
    if (!u) { unmatched.set(S(sl.teacher_name), (unmatched.get(S(sl.teacher_name)) || 0) + 1); continue; }
    const key = u.id + "|" + normClass(sl.class), ex = scopes.get(key);
    if (ex) { if (!ex.subjects.includes(S(sl.subject))) ex.subjects.push(S(sl.subject)); }
    else scopes.set(key, { userId: u.id, name: u.name, classCode: normClass(sl.class), areas: ["HOMEWORK", "SYLLABUS"], role: "SUBJECT", subjects: [S(sl.subject)] });
  }
  return { scopes: [...scopes.values()].sort((a, b) => a.name.localeCompare(b.name) || CLASSES.indexOf(a.classCode) - CLASSES.indexOf(b.classCode)), unmatched: [...unmatched].map(([name, slots]) => ({ name, slots })) };
}
export type WorkState = "RECORDED" | "INCOMPLETE" | "MISSING" | "NO_UPDATE" | "NOT_APPLICABLE";
export type VerState = "CONFIRMED" | "MISSED" | "EXPLAINED" | "ISSUE" | "UNVERIFIED";
/** What the data shows for one class/area this week (independent of whether the teacher verified). */
export function workState(area: Area, cls: string, f: { att: ReturnType<typeof attendanceAnalysis>; hw: ReturnType<typeof homeworkAnalysis>; exam: ReturnType<typeof examAnalysis>; syl: ReturnType<typeof syllabusAnalysis>; s: Settings; sessions: Record<string, string[]> }): { state: WorkState; detail: string } {
  if (area === "ATTENDANCE") {
    if (!(f.sessions[cls] || []).length) return { state: "NOT_APPLICABLE", detail: "No attendance history to define expected sessions" };
    const miss = f.att.missing.filter((m) => m.classCode === cls).length;
    return miss === 0 ? { state: "RECORDED", detail: "All expected sessions marked" } : { state: "INCOMPLETE", detail: miss + " session(s) not marked" };
  }
  if (area === "HOMEWORK") {
    const h = f.hw[cls]; if (!h || !h.hasTimetable || !h.expected) return { state: "NOT_APPLICABLE", detail: "No timetable slots to compare" };
    const p = (h.recorded / h.expected) * 100;
    return h.recorded === 0 ? { state: "MISSING", detail: "No homework recorded for " + h.expected + " timetable slots" } : p >= f.s.homeworkCoveragePct ? { state: "RECORDED", detail: h.recorded + "/" + h.expected + " slots recorded" } : { state: "INCOMPLETE", detail: h.recorded + "/" + h.expected + " slots recorded" };
  }
  if (area === "MARKS") {
    const miss = f.exam.missingByClass[cls] || 0, any = f.exam.byClass[cls] || miss;
    if (!any) return { state: "NOT_APPLICABLE", detail: "No exam marks on record" };
    return miss ? { state: "INCOMPLETE", detail: miss + " mark(s) without a score" } : { state: "RECORDED", detail: "No missing scores" };
  }
  const up = f.syl.updatedThisWeek[cls] || 0;
  return up ? { state: "RECORDED", detail: up + " syllabus update(s) this week" } : { state: "NO_UPDATE", detail: "No syllabus update this week (not necessarily a problem)" };
}

// ---------------- actions ----------------
export interface ActionRow { id: number; description: string; owner_name?: string | null; priority: string; due_date?: string | null; status: string; remarks?: string | null; created_at?: string; closed_at?: string | null; meeting_week?: string | null }
export const isOpenAction = (a: { status: string }) => a.status === "PENDING" || a.status === "IN_PROGRESS";
export const effectiveStatus = (a: ActionRow, today: string) => (isOpenAction(a) && a.due_date && a.due_date < today ? "OVERDUE" : a.status);
export function actionSummary(actions: ActionRow[], today: string, week: { start: string; end: string }) {
  const c: Record<string, number> = { PENDING: 0, IN_PROGRESS: 0, COMPLETED: 0, DEFERRED: 0, OVERDUE: 0 };
  for (const a of actions) c[effectiveStatus(a, today)] = (c[effectiveStatus(a, today)] || 0) + 1;
  const carried = actions.filter((a) => isOpenAction(a) || a.status === "DEFERRED").map((a) => ({ ...a, effective: effectiveStatus(a, today) }));
  const closedThisWeek = actions.filter((a) => a.status === "COMPLETED" && S(a.closed_at).slice(0, 10) >= week.start && S(a.closed_at).slice(0, 10) <= week.end);
  return { counts: c, carried, closedThisWeek };
}

/** QA D-013: numeric classes read "Class 4"; named classes (Nursery, LKG, UKG) are shown as-is (never "Class Nursery"). */
export function classLabel(code: unknown): string { const c = String(code ?? ""); return /^\d+$/.test(c) ? "Class " + c : c; }
