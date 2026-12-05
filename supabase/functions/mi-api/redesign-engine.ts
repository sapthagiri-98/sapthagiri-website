// =============================================================================
// redesign-engine.ts — PURE metric engine for the Management Home redesign (no I/O; unit-tested).
// Every formula follows product-redesign/SAPTHAGIRI_DATA_AND_METRICS_SPEC.md (metric ids A1…G4 are quoted in comments).
// Rules: no scores, no rankings, no composite ratings. Missing data is "unavailable"/"not assessed", never zero or poor.
// Homework is deliberately NOT imported anywhere in this file.
// =============================================================================
import { normClass, isOff, isOffAllDay, dow, istDate, istTime, CLASSES, Holiday } from "./mi-engine.ts";

const S = (v: any) => (v == null ? "" : String(v)).trim();
const norm = (s: any) => S(s).toLowerCase().replace(/\s+/g, " ");
const r1 = (n: number) => Math.round(n * 10) / 10;
export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
export const SESSIONS = ["Morning", "Afternoon"] as const;
/** G5 (assumption, owner may change): a session is "due" after these IST times on its own day. */
export const CUTOFF: Record<string, string> = { Morning: "11:00", Afternoon: "15:30" };
export const CONFIG = { marksLateDays: 7, behindPts: 10, slightlyBehindPts: 0, readyDaysBeforeExam: 7, noUpdateDays: 21, repeatOmissions: 3, lateStaffPerMonth: 3, speakingStaleDays: 45, flnRecheckDays: 30, repeatWeekdayGaps: 3, marksRepeatBuckets: 2 };
export const FLN_CLASSES = ["1", "2", "3", "4", "5"];
export const FLN_CODES = ["FLN-READ", "FLN-WRITE", "FLN-SENT", "FLN-NUM", "FLN-ARITH"];
export const FLN_EXPECTED_DEFAULT: Record<string, number> = { "1": 2, "2": 3, "3": 4, "4": 5, "5": 5 };   // proposed grade-level step per class; editable by Management (sg_competency_grades.expected_level)
export const FLN_BELOW_CODES = ["FLN-READ", "FLN-ARITH"];            // G4: below grade level in reading or arithmetic
export const SE_LEVELS = ["SILENT", "WORDS", "SENTENCES", "FLUENT"];
export const seNum = (l: string) => SE_LEVELS.indexOf(l);             // -1 when invalid
const MONTHS = ["june", "july", "august", "september", "october", "november", "december", "january", "february", "march", "april", "may"];   // academic order
const MONTH_IDX: Record<string, number> = Object.fromEntries(MONTHS.map((m, i) => [m, i]));
const calMonth = (iso: string) => Number(iso.slice(5, 7));
const acadIdx = (iso: string) => (calMonth(iso) + 6) % 12;            // June=0 … May=11

export interface Unavailable { available: false; reason: string }
export const unavailable = (reason: string): Unavailable => ({ available: false, reason });

// ------------------------------------------------------------------ A. attendance
export interface AttRowX { student_uuid: string; class: string; att_date: string; session: string; status: string; marked_at?: string | null; first_marked_at?: string | null; entry_source?: string | null }
export const termOf = (date: string, termEnds: string[]) => { let i = 0; for (const e of termEnds) { if (date > e) i++; } return i; };

/** A1–A6. Expected sessions = (class with enrolled students) × Morning/Afternoon × working day (not Sunday/holiday/closure; half-day holiday removes only its session).
 *  Late entries are classified ONLY from first_marked_at + entry_source; legacy rows (no first_marked_at) are counted as `unclassified` and never attributed. */
export function attendanceYearAudit(rows: AttRowX[], holidays: Holiday[], o: { from: string; to: string; today: string; nowTime: string; classes: string[]; incharge: Record<string, string>; termEnds: string[] }) {
  const slot = new Map<string, { classCode: string; date: string; session: string; firstAt: string | null; source: string | null; legacy: boolean }>();
  for (const r of rows) {
    if (r.att_date < o.from || r.att_date > o.to) continue;
    const c = normClass(r.class), k = c + "|" + r.att_date + "|" + S(r.session);
    const fa = r.first_marked_at || null, ex = slot.get(k);
    if (!ex) slot.set(k, { classCode: c, date: r.att_date, session: S(r.session), firstAt: fa, source: fa ? S(r.entry_source) || "UNCLASSIFIED" : null, legacy: !fa });
    else {
      if (fa && (!ex.firstAt || fa < ex.firstAt)) { ex.firstAt = fa; ex.source = S(r.entry_source) || "UNCLASSIFIED"; }
      ex.legacy = ex.legacy && !fa;
    }
  }
  const byClass: Record<string, any> = {}, missingAll: any[] = [];
  let expected = 0;
  for (const c of o.classes) {
    const cl = (byClass[c] = { classCode: c, incharge: o.incharge[c] || null, missingDates: [] as string[], expected: 0, missing: 0, genuineLate: 0, bulkOrCorrection: 0, unclassified: 0, coverage: null as number | null });
    for (let d = o.from; d <= o.to; d = addDays(d, 1)) {
      if (isOffAllDay(d, c, holidays)) continue;
      for (const ses of SESSIONS) {
        if (isOff(d, c, ses, holidays)) continue;
        if (d > o.today || (d === o.today && o.nowTime < CUTOFF[ses])) continue;     // not yet due
        cl.expected++; expected++;
        const s = slot.get(c + "|" + d + "|" + ses);
        if (!s) { cl.missing++; if (cl.missingDates.length < 60) cl.missingDates.push(d + " " + ses); missingAll.push({ classCode: c, date: d, session: ses, responsible: o.incharge[c] || null, term: termOf(d, o.termEnds) }); continue; }
        if (!s.firstAt || s.source === "UNCLASSIFIED") { cl.unclassified++; continue; }            // legacy or untagged: never attributed
        const fIst = istDate(new Date(s.firstAt)), fTime = istTime(new Date(s.firstAt));
        const late = fIst > d || (fIst === d && fTime > CUTOFF[ses]);
        if (late) { if (s.source === "TEACHER") cl.genuineLate++; else cl.bulkOrCorrection++; }
      }
    }
    cl.coverage = cl.expected ? r1(((cl.expected - cl.missing) / cl.expected) * 100) : null;   // A3
  }
  const todayList = missingAll.filter((m) => m.date === o.today);
  const recent = missingAll.filter((m) => m.date < o.today && m.date >= addDays(o.today, -7));
  // A4: repeated omissions per responsible person in the CURRENT term
  const curTerm = termOf(o.today, o.termEnds), per: Record<string, { person: string; count: number; weekdays: Record<string, number>; sessions: Record<string, number> }> = {};
  for (const m of missingAll) {
    if (m.term !== curTerm || !m.responsible) continue;
    const p = (per[m.responsible] ||= { person: m.responsible, count: 0, weekdays: {}, sessions: {} });
    p.count++; const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dow(m.date)]; p.weekdays[wd] = (p.weekdays[wd] || 0) + 1; p.sessions[m.session] = (p.sessions[m.session] || 0) + 1;
  }
  const repeated = Object.values(per).filter((p) => p.count >= CONFIG.repeatOmissions).sort((a, b) => b.count - a.count);
  const totals = Object.values(byClass).reduce((a: any, c: any) => ({ missing: a.missing + c.missing, genuineLate: a.genuineLate + c.genuineLate, bulk: a.bulk + c.bulkOrCorrection, unclassified: a.unclassified + c.unclassified }), { missing: 0, genuineLate: 0, bulk: 0, unclassified: 0 });
  // A6: data events — a single date where many slots were first-entered late by non-teacher sources (informational)
  const monthly: Record<string, number> = {}; for (const m of missingAll) monthly[m.date.slice(0, 7)] = (monthly[m.date.slice(0, 7)] || 0) + 1;
  return { period: { from: o.from, to: o.to }, expected, totals, byClass: Object.values(byClass), today: todayList, recent, missingByMonth: monthly, repeated,
    note: totals.unclassified ? "Entries made before first-entry tracking cannot be classified; they are shown as unclassified and are not counted against any teacher." : "" };
}

// ------------------------------------------------------------------ B. exams and marks
export interface PlanRow { exam_name: string; exam_date: string; class: string; subject: string }
export interface MarkX { class: string; student_id: string; bucket: string; subject: string; scored: number | null; absent?: boolean | null; entered_at?: string | null; first_entered_at?: string | null }
export interface BucketMap { plan_exam_name: string; bucket: string; confirmed: boolean }
/** B1–B5. Only CONFIRMED plan→bucket mappings are used (gate G2). Turnaround uses first_entered_at when present, else entered_at (Medium reliability, gate G1). */
export function marksMonitoring(plan: PlanRow[], marks: MarkX[], map: BucketMap[], roster: Record<string, number>, teacherOf: (cls: string, subject: string) => string | null, today: string) {
  const confirmed = map.filter((m) => m.confirmed);
  if (!confirmed.length) return { available: false, reason: "The exam-name → marks-bucket mapping has not been confirmed yet.", needsMapping: true, mapping: map };
  const bucketOf = new Map(confirmed.map((m) => [norm(m.plan_exam_name), m.bucket]));
  // class|subject pairs that exist in the marks table at all (otherwise marks for that subject are not tracked here → not "missing")
  const tracked = new Set(marks.map((m) => normClass(m.class) + "|" + norm(m.subject)));
  const byKey = new Map<string, MarkX[]>();
  for (const m of marks) { const k = normClass(m.class) + "|" + norm(m.subject) + "|" + S(m.bucket); (byKey.get(k) || byKey.set(k, []).get(k)!).push(m); }
  const exams = new Map<string, { cls: string; subject: string; bucket: string; examEnd: string }>();
  for (const p of plan) {
    const b = bucketOf.get(norm(p.exam_name)); if (!b || !p.exam_date) continue;
    const k = normClass(p.class) + "|" + norm(p.subject) + "|" + b, ex = exams.get(k);
    if (!ex || p.exam_date > ex.examEnd) exams.set(k, { cls: normClass(p.class), subject: S(p.subject), bucket: b, examEnd: p.exam_date });
  }
  const rows: any[] = []; let notTracked = 0;
  for (const [k, e] of exams) {
    if (e.examEnd > today) continue;                                              // exam not yet held
    if (!tracked.has(e.cls + "|" + norm(e.subject))) { notTracked++; continue; }
    const ms = byKey.get(k) || [];
    const done = new Set(ms.filter((m) => m.scored != null || m.absent).map((m) => m.student_id));
    const firsts = ms.filter((m) => m.scored != null || m.absent).map((m) => S(m.first_entered_at || m.entered_at)).filter(Boolean).sort();
    const firstDate = firsts.length ? istDate(new Date(firsts[0])) : null;
    const rosterN = roster[e.cls] || 0;
    const turnaround = firstDate ? Math.max(0, daysBetween(e.examEnd, firstDate)) : null;                       // B2
    const waiting = firstDate ? null : daysBetween(e.examEnd, today);
    const completeness = rosterN ? Math.min(100, r1((done.size / rosterN) * 100)) : null;                      // B3
    const overdue = firstDate ? turnaround! > CONFIG.marksLateDays : waiting! > CONFIG.marksLateDays;
    const incompleteLate = !!firstDate && completeness != null && completeness < 100 && daysBetween(e.examEnd, today) > CONFIG.marksLateDays;
    rows.push({ classCode: e.cls, subject: e.subject, bucket: e.bucket, examEnd: e.examEnd, firstEntry: firstDate, turnaroundDays: turnaround, daysWaiting: waiting, studentsWithMarks: done.size, roster: rosterN, completeness,
      teacher: teacherOf(e.cls, e.subject), late: overdue, missingEntirely: !firstDate && waiting! > CONFIG.marksLateDays, incompleteAfterWeek: incompleteLate });
  }
  // B4: a teacher is a repeat delayer if late in ≥2 of the last 3 buckets (evidence, not a rank)
  const bucketsSeen = [...new Set(rows.map((r) => r.bucket))].sort((a, b) => (rows.find((r) => r.bucket === b)!.examEnd < rows.find((r) => r.bucket === a)!.examEnd ? -1 : 1));
  const last3 = bucketsSeen.slice(-3), per = new Map<string, Set<string>>(), seen = new Map<string, Set<string>>();
  for (const r of rows) { if (!r.teacher || !last3.includes(r.bucket)) continue; (seen.get(r.teacher) || seen.set(r.teacher, new Set()).get(r.teacher)!).add(r.bucket); if (r.late || r.incompleteAfterWeek) (per.get(r.teacher) || per.set(r.teacher, new Set()).get(r.teacher)!).add(r.bucket); }
  const repeat = last3.length >= 3 ? [...per].filter(([, s]) => s.size >= CONFIG.marksRepeatBuckets).map(([t, s]) => ({ teacher: t, lateBuckets: [...s].sort(), ofBuckets: seen.get(t)!.size })) : [];
  // B5: median turnaround per bucket
  const med = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : r1((s[m - 1] + s[m]) / 2); };
  const trend = bucketsSeen.map((b) => ({ bucket: b, medianDays: med(rows.filter((r) => r.bucket === b && r.turnaroundDays != null).map((r) => r.turnaroundDays)), classSubjects: rows.filter((r) => r.bucket === b).length }));
  const withMarks = rows.filter((r) => r.firstEntry).length;
  return { available: true, rows: rows.sort((a, b) => (b.turnaroundDays ?? b.daysWaiting ?? 0) - (a.turnaroundDays ?? a.daysWaiting ?? 0)), repeat, trend, repeatNeedsBuckets: last3.length < 3,
    totals: { classSubjects: rows.length, withMarks, late: rows.filter((r) => r.late || r.incompleteAfterWeek).length, missingEntirely: rows.filter((r) => r.missingEntirely).length, notTrackedSubjects: notTracked }, mapping: map };
}

// ------------------------------------------------------------------ C. syllabus
export interface LessonX { class: string; subject: string; name: string; sort_order: number; target_month: string | null; item_type?: string | null }
export interface ProgX { class: string; subject: string; lesson_name: string; state: string; completed_on?: string | null; updated_at?: string | null }
const dueMonthIdx = (tm: any): number | null => { const parts = norm(tm).split(/[\/,&-]/).map((x) => MONTH_IDX[x.trim()]).filter((n) => n != null); return parts.length ? Math.max(...(parts as number[])) : null; };
const isDone = (st: any) => /^(true|done|yes|1)$/i.test(S(st));
/** C1–C5. expected% = lessons whose target month has passed (current month prorated by day) ÷ lessons with a target month; actual% over the same lessons. */
export function syllabusVsExams(lessons: LessonX[], prog: ProgX[], plan: PlanRow[], map: BucketMap[], scope: { exam_name: string; class_code: string; subject: string; last_lesson_sort: number }[], teacherOf: (cls: string, subject: string) => string | null, today: string) {
  const L = lessons.filter((l) => S(l.item_type) !== "SpokenEnglish");
  const progBy = new Map<string, ProgX>(); for (const p of prog) { const k = normClass(p.class) + "|" + norm(p.subject) + "|" + norm(p.lesson_name); const ex = progBy.get(k); if (!ex || S(p.updated_at) > S(ex.updated_at)) progBy.set(k, p); }
  const groups = new Map<string, LessonX[]>(); for (const l of L) { const k = normClass(l.class) + "|" + S(l.subject); (groups.get(k) || groups.set(k, []).get(k)!).push(l); }
  const mapped = new Set(map.filter((m) => m.confirmed).map((m) => norm(m.plan_exam_name)));
  const dayFrac = Number(today.slice(8, 10)) / new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0)).getUTCDate();
  const nowIdx = acadIdx(today);
  const rows: any[] = []; let noTargets = 0;
  for (const [k, ls] of groups) {
    const [cls, subject] = k.split("|"), withT = ls.filter((l) => dueMonthIdx(l.target_month) != null);
    if (!withT.length) { noTargets++; continue; }
    const doneOf = (l: LessonX) => progBy.get(cls + "|" + norm(subject) + "|" + norm(l.name));
    let due = 0; for (const l of withT) { const m = dueMonthIdx(l.target_month)!; due += m < nowIdx ? 1 : m === nowIdx ? dayFrac : 0; }
    const completed = withT.filter((l) => isDone(doneOf(l)?.state)).length;
    const expectedPct = r1((due / withT.length) * 100), actualPct = r1((completed / withT.length) * 100), gap = r1(actualPct - expectedPct);
    const upd = withT.map((l) => S(doneOf(l)?.updated_at)).filter(Boolean).sort().pop() || null;
    const sinceUpdate = upd ? daysBetween(istDate(new Date(upd)), today) : null;
    const next = plan.filter((p) => normClass(p.class) === cls && norm(p.subject) === norm(subject) && mapped.has(norm(p.exam_name)) && p.exam_date >= today).sort((a, b) => a.exam_date.localeCompare(b.exam_date))[0] || null;
    rows.push({ classCode: cls, subject, teacher: teacherOf(cls, subject), lessons: ls.length, lessonsWithTarget: withT.length, expectedPct, actualPct, gapPts: gap,
      status: gap < -CONFIG.behindPts ? "BEHIND" : gap < CONFIG.slightlyBehindPts ? "SLIGHTLY_BEHIND" : "ON_TRACK", lastUpdate: upd, daysSinceUpdate: sinceUpdate,
      staleWhileBehind: gap < -CONFIG.behindPts && (sinceUpdate == null || sinceUpdate > CONFIG.noUpdateDays), nextExam: next ? { name: next.exam_name, date: next.exam_date } : null });
  }
  // C4: for held, mapped exams — were the lessons due by the exam completed ≥7 days before it?
  const perExam = new Map<string, { exam: string; total: number; ready: number }>();
  for (const p of plan) {
    if (!mapped.has(norm(p.exam_name)) || !p.exam_date || p.exam_date > today) continue;
    const cls = normClass(p.class), grp = groups.get(cls + "|" + S(p.subject)) || [...groups].find(([k]) => k.toLowerCase() === (cls + "|" + S(p.subject)).toLowerCase())?.[1];
    if (!grp) continue;
    const sc = scope.find((s) => norm(s.exam_name) === norm(p.exam_name) && normClass(s.class_code) === cls && norm(s.subject) === norm(p.subject));
    const examIdx = acadIdx(p.exam_date);
    const inScope = sc ? grp.filter((l) => l.sort_order <= sc.last_lesson_sort) : grp.filter((l) => { const m = dueMonthIdx(l.target_month); return m != null && m <= examIdx; });
    if (!inScope.length) continue;
    const cutoff = addDays(p.exam_date, -CONFIG.readyDaysBeforeExam);
    const ok = inScope.every((l) => { const pr = progBy.get(cls + "|" + norm(p.subject) + "|" + norm(l.name)); return isDone(pr?.state) && !!pr?.completed_on && S(pr.completed_on) <= cutoff; });
    const e = perExam.get(p.exam_name) || perExam.set(p.exam_name, { exam: p.exam_name, total: 0, ready: 0 }).get(p.exam_name)!;
    e.total++; if (ok) e.ready++;
  }
  const byStatus = (s: string) => rows.filter((r) => r.status === s).length;
  return { available: rows.length > 0, reason: rows.length ? "" : "No class-subject has lessons with a target month.", rows: rows.sort((a, b) => a.gapPts - b.gapPts), finishedBeforeExam: [...perExam.values()],
    totals: { classSubjects: rows.length, behind: byStatus("BEHIND"), slightlyBehind: byStatus("SLIGHTLY_BEHIND"), onTrack: byStatus("ON_TRACK"), withoutTargets: noTargets },
    mappingConfirmed: mapped.size > 0 };
}

// ------------------------------------------------------------------ D. fee follow-up
export interface FeeStu { uuid: string; student_id: string; name: string; classCode: string }
export function feeFollowUp(students: FeeStu[], charges: { student_id: string; amount: number }[], payments: { student_id: string; pay_date: string; amount: number; void?: boolean }[],
  contacts: { student_uuid: string; contacted_on: string; outcome: string; promised_on?: string | null; referred?: boolean | null; created_by?: string | null }[], today: string, monthStart: string) {
  const charged: Record<string, number> = {}, paid: Record<string, number> = {};
  for (const c of charges) charged[c.student_id] = (charged[c.student_id] || 0) + Number(c.amount || 0);
  for (const p of payments) if (!p.void) paid[p.student_id] = (paid[p.student_id] || 0) + Number(p.amount || 0);
  const lastPay: Record<string, string> = {}; for (const p of payments) if (!p.void && p.pay_date > (lastPay[p.student_id] || "")) lastPay[p.student_id] = p.pay_date;
  const byUuid = new Map(students.map((s) => [s.uuid, s]));
  const cByStu = new Map<string, typeof contacts>(); for (const c of contacts) (cByStu.get(c.student_uuid) || cByStu.set(c.student_uuid, []).get(c.student_uuid)!).push(c);
  const cases: any[] = []; let neverContacted = 0, overduePromises = 0;
  for (const s of students) {
    const due = Math.max(0, (charged[s.student_id] || 0) - (paid[s.student_id] || 0)); if (due <= 0) continue;
    const cs = (cByStu.get(s.uuid) || []).sort((a, b) => a.contacted_on.localeCompare(b.contacted_on) || 0), last = cs[cs.length - 1] || null;
    const reasons: string[] = [];
    if (!cs.length) { reasons.push("NEVER_CONTACTED"); neverContacted++; }
    if (cs.length >= 3 && cs.slice(-3).every((c) => S(c.outcome) === "NO_ANSWER")) reasons.push("NO_ANSWER_X3");
    if (last && S(last.outcome) === "REFUSED") reasons.push("REFUSED");
    if (last && (S(last.outcome) === "REFERRED" || last.referred)) reasons.push("REFERRED");
    const promise = [...cs].reverse().find((c) => S(c.outcome) === "PROMISED" && c.promised_on) || null;
    let promiseState: string | null = null;
    if (promise) { const paidAfter = (lastPay[s.student_id] || "") >= promise.contacted_on; promiseState = paidAfter ? "PAID_AFTER_PROMISE" : promise.promised_on! < today ? "OVERDUE" : "PENDING"; if (promiseState === "OVERDUE") { reasons.push("PROMISE_OVERDUE"); overduePromises++; } }
    cases.push({ studentUuid: s.uuid, name: s.name, classCode: s.classCode, outstanding: due, contacts: cs.length, lastContact: last?.contacted_on || null, lastOutcome: last ? S(last.outcome) : null, lastBy: last?.created_by || null,
      promisedOn: promise?.promised_on || null, promiseState, needsManagement: reasons.length > 0, reasons, history: cs.slice(-6).map((c) => ({ date: c.contacted_on, outcome: S(c.outcome), by: c.created_by || null })) });
  }
  const month = contacts.filter((c) => c.contacted_on >= monthStart && c.contacted_on <= today);
  const staff: Record<string, any> = {}; for (const c of month) { const n = S(c.created_by) || "Unknown", x = (staff[n] ||= { staff: n, contacts: 0, reached: 0, promised: 0 }); x.contacts++; if (S(c.outcome) === "REACHED") x.reached++; if (S(c.outcome) === "PROMISED") x.promised++; }
  const week = contacts.filter((c) => c.contacted_on > addDays(today, -7) && c.contacted_on <= today);
  return { cases: cases.sort((a, b) => Number(b.needsManagement) - Number(a.needsManagement) || b.outstanding - a.outstanding),
    totals: { withDues: cases.length, contactsThisWeek: week.length, overduePromises, neverContacted, needsManagement: cases.filter((c) => c.needsManagement).length },
    byStaff: Object.values(staff).sort((a: any, b: any) => b.contacts - a.contacts), unknownStudentContacts: contacts.filter((c) => !byUuid.has(c.student_uuid)).length,
    note: "A fee due date is not stored, so 'never contacted' applies to any outstanding balance rather than 'N days past due'." };
}

// ------------------------------------------------------------------ E. staff (biometric calendar from staff-attendance-api)
export function staffEvidence(months: { calendarMap: Record<string, Record<string, any[]>> }[], leaveMonthlyUnpaid: Record<string, number> = {}) {
  const per = new Map<string, any>();
  for (const mo of months) for (const [date, b] of Object.entries(mo.calendarMap || {})) {
    for (const [bucket, arr] of Object.entries(b as any)) for (const m of (arr as any[]) || []) {
      const id = String(m.userId), p = per.get(id) || per.set(id, { userId: m.userId, name: S(m.name), present: 0, late: 0, lateMinutes: 0, halfDay: 0, absent: 0, leave: 0, absentWeekdays: {} as Record<string, number>, lateDates: [] as string[], absentDates: [] as string[] }).get(id);
      if (bucket === "Present") p.present++;
      else if (bucket === "HalfDay") p.halfDay++;
      else if (bucket === "Leave") p.leave++;
      else if (bucket === "Absent") { p.absent++; p.absentDates.push(date); const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dow(date)]; p.absentWeekdays[wd] = (p.absentWeekdays[wd] || 0) + 1; }
      else if (bucket === "Late") {
        p.present++;
        // late only when a real punch exists AND minutes late > 0 (a missing punch is never late)
        if ((m.in1 || m.in2) && Number(m.lateByMinutes) > 0) { p.late++; p.lateMinutes += Number(m.lateByMinutes); p.lateDates.push(date); }
      }
    }
  }
  const rows = [...per.values()].map((p) => {
    const worst = Object.entries(p.absentWeekdays as Record<string, number>).sort((a, b) => b[1] - a[1])[0];
    const gap = worst && worst[1] >= CONFIG.repeatWeekdayGaps ? `Absent on ${worst[1]} ${worst[0]}days` : "";
    return { ...p, repeatedGap: gap, unpaidLeaveMonths: leaveMonthlyUnpaid[String(p.userId)] || 0 };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { rows, plannedVsUnplanned: unavailable("No leave-notice record exists, so planned and unplanned leave cannot be told apart.") };
}

// ------------------------------------------------------------------ F. Spoken English
export function spokenEnglish(lessons: LessonX[], prog: ProgX[], checks: { student_uuid: string; check_month: string; class_code: string; level: string; supersedes_id?: number | null; id: number }[], roster: Record<string, string[]>, today: string) {
  const SEL = lessons.filter((l) => S(l.item_type) === "SpokenEnglish"), nowIdx = acadIdx(today), dayFrac = Number(today.slice(8, 10)) / 30;
  const done = new Set(prog.filter((p) => isDone(p.state)).map((p) => normClass(p.class) + "|" + norm(p.subject) + "|" + norm(p.lesson_name)));
  const effective = (() => { const sup = new Set(checks.map((c) => c.supersedes_id).filter(Boolean)); return checks.filter((c) => !sup.has(c.id)); })();
  const byStu = new Map<string, any[]>(); for (const c of effective) (byStu.get(c.student_uuid) || byStu.set(c.student_uuid, []).get(c.student_uuid)!).push(c);
  const rows: any[] = [];
  for (const cls of Object.keys(roster)) {
    const ls = SEL.filter((l) => normClass(l.class) === cls && dueMonthIdx(l.target_month) != null);
    let planned = 0; for (const l of ls) { const m = dueMonthIdx(l.target_month)!; planned += m < nowIdx ? 1 : m === nowIdx ? dayFrac : 0; }
    const taught = ls.filter((l) => done.has(cls + "|" + norm(l.subject) + "|" + norm(l.name))).length;
    const stu = roster[cls], latest: Record<string, string> = {}; let rose = 0, comparable = 0, lastMonth = "";
    for (const u of stu) { const cs = (byStu.get(u) || []).sort((a, b) => a.check_month.localeCompare(b.check_month)); if (cs.length) { latest[u] = cs[cs.length - 1].level; if (cs[cs.length - 1].check_month > lastMonth) lastMonth = cs[cs.length - 1].check_month; } if (cs.length >= 2) { comparable++; if (seNum(cs[cs.length - 1].level) > seNum(cs[cs.length - 2].level)) rose++; } }
    const dist: Record<string, number> = {}; for (const l of Object.values(latest)) dist[l] = (dist[l] || 0) + 1;
    const staleDays = lastMonth ? daysBetween(lastMonth + "-28", today) : null;
    rows.push({ classCode: cls, lessonsPlanned: r1(planned), lessonsTaught: taught, adherencePct: planned >= 1 ? r1(Math.min(100, (taught / planned) * 100)) : null,
      students: stu.length, checked: Object.keys(latest).length, speaking: (dist.SENTENCES || 0) + (dist.FLUENT || 0), distribution: dist, rose, comparable, lastCheckMonth: lastMonth || null,
      notChecked: stu.length - Object.keys(latest).length, stale: !lastMonth || (staleDays != null && staleDays > CONFIG.speakingStaleDays), noMovement: comparable >= 1 && rose === 0 });
  }
  return { rows, note: "Participation is the teacher's monthly 4-level judgement, not a measurement." };
}

// ------------------------------------------------------------------ G. FLN
export interface FlnRes { id: number; student_uuid: string; competency_code: string; level: string; assessed_on: string; cycle_kind: string; supersedes_id?: number | null }
const lvN = (l: string) => ["L1", "L2", "L3", "L4", "L5"].indexOf(l) + 1;
/** `expected` is keyed "class|domainCode" (from sg_competency_grades.expected_level); missing keys fall back to FLN_EXPECTED_DEFAULT. */
export function flnStatus(results: FlnRes[], roster: Record<string, string[]>, today: string, expected: Record<string, number> = {}) {
  const exp = (cls: string, code: string) => expected[cls + "|" + code] || FLN_EXPECTED_DEFAULT[cls] || 3;
  const sup = new Set(results.map((r) => r.supersedes_id).filter(Boolean)), eff = results.filter((r) => !sup.has(r.id) && lvN(r.level) > 0);
  const by = new Map<string, FlnRes[]>(); for (const r of eff) { const k = r.student_uuid + "|" + r.competency_code; (by.get(k) || by.set(k, []).get(k)!).push(r); }
  const rows: any[] = [];
  for (const cls of Object.keys(roster)) {
    const stu = roster[cls]; let assessed = 0, atLevel = 0, below = 0, gained = 0, notRechecked = 0, lastDate = "", baseline = 0;
    const supportList: any[] = [];
    for (const u of stu) {
      const mine = eff.filter((r) => r.student_uuid === u); if (!mine.length) continue;
      assessed++; if (mine.some((r) => r.cycle_kind === "BASELINE")) baseline++;
      const d = mine.map((r) => r.assessed_on).sort().pop()!; if (d > lastDate) lastDate = d;
      const lowDomains: string[] = [], lowDates: string[] = [];
      for (const code of FLN_BELOW_CODES) { const rs = (by.get(u + "|" + code) || []).sort((a, b) => a.assessed_on.localeCompare(b.assessed_on) || a.id - b.id); if (!rs.length) continue; if (lvN(rs[rs.length - 1].level) < exp(cls, code)) { lowDomains.push(code); lowDates.push(rs[rs.length - 1].assessed_on); } }
      for (const code of FLN_CODES) { const rs = (by.get(u + "|" + code) || []).sort((a, b) => a.assessed_on.localeCompare(b.assessed_on) || a.id - b.id); if (rs.length >= 2 && lvN(rs[rs.length - 1].level) > lvN(rs[0].level)) gained++; }
      if (lowDomains.length) { below++; const lastU = lowDates.sort()[0]; const stale = daysBetween(lastU, today) > CONFIG.flnRecheckDays; if (stale) notRechecked++; supportList.push({ studentUuid: u, domains: lowDomains, lastAssessed: lastU, notRechecked: stale }); }
      else atLevel++;
    }
    rows.push({ classCode: cls, students: stu.length, assessed, notAssessed: stu.length - assessed, baselineDone: baseline, atGradeLevel: atLevel, belowGradeLevel: below, competenciesImproved: gained, belowNotRechecked: notRechecked, lastAssessment: lastDate || null, supportList });
  }
  return { rows, definition: "Below grade level = the latest Reading or Arithmetic step is lower than the expected step for the class (five-step ladder; expected steps are the school's own proposal and can be changed by Management). Students not yet assessed are 'not assessed', never counted as below level." };
}

// ------------------------------------------------------------------ home
export function homeCards(p: { attendance: any; marks: any; syllabus: any; fees: any; fln: any; today: string }) {
  const card = (id: string, label: string, value: number | null, detail: string, available = true, reason = "") => ({ id, label, value, detail, available, reason });
  const a = p.attendance, m = p.marks, s = p.syllabus, f = p.fees, n = p.fln;
  const flnBelow = n ? n.rows.reduce((x: number, r: any) => x + r.belowGradeLevel, 0) : null, flnStale = n ? n.rows.filter((r: any) => r.assessed > 0 && r.belowNotRechecked > 0).length : 0, flnNone = n ? n.rows.filter((r: any) => r.assessed === 0).length : 0;
  return [
    a ? card("attendance", "Attendance not saved today", a.today.length, a.today.slice(0, 4).map((x: any) => `${x.classCode} ${x.session}`).join(", ") || "All due sessions are saved") : card("attendance", "Attendance not saved today", null, "", false, "Attendance data unavailable"),
    m && m.available ? card("marks", "Marks overdue (more than 7 days after exam)", m.totals.late, m.totals.missingEntirely ? `${m.totals.missingEntirely} class-subject(s) have no marks at all` : "No class-subject is missing entirely") : card("marks", "Marks overdue", null, "", false, m?.reason || "Exam mapping not confirmed"),
    s && s.available ? card("syllabus", "Subjects behind plan", s.totals.behind, s.rows.filter((r: any) => r.status === "BEHIND").slice(0, 3).map((r: any) => `${r.classCode} ${r.subject}`).join(", ") || "None behind") : card("syllabus", "Subjects behind plan", null, "", false, s?.reason || "Syllabus targets unavailable"),
    f ? card("fees", "Fee cases for management", f.totals.needsManagement, `${f.totals.neverContacted} never contacted · ${f.totals.overduePromises} promise(s) overdue`) : card("fees", "Fee cases for management", null, "", false, "Fee data unavailable"),
    n ? card("fln", "Children below grade level (FLN)", flnBelow, flnNone ? `${flnNone} of ${n.rows.length} FLN classes not assessed yet` : flnStale ? `${flnStale} class(es) not re-checked for 30+ days` : "Re-checks are up to date") : card("fln", "FLN", null, "", false, "FLN data unavailable"),
  ];
}
export { CLASSES };
