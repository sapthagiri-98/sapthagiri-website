import { describe, it, expect } from 'vitest'
import { attendanceYearAudit, marksMonitoring, syllabusVsExams, feeFollowUp, staffEvidence, spokenEnglish, flnStatus, homeCards, CUTOFF } from '../../supabase/functions/mi-api/redesign-engine'

const att = (cls: string, date: string, session: string, extra: any = {}) => ({ student_uuid: 's1', class: cls, att_date: date, session, status: 'P', ...extra })
const base = { classes: ['4'], incharge: { '4': 'Ms. L' }, termEnds: ['2026-09-30', '2027-01-31'], nowTime: '18:00' }

describe('A — attendance audit', () => {
  // 2026-11-02 Mon … 2026-11-07 Sat ; 2026-11-08 is Sunday
  const o = { ...base, from: '2026-11-02', to: '2026-11-08', today: '2026-11-08' }
  it('counts working days only and ignores Sundays', () => {
    const r = attendanceYearAudit([], [], o)
    expect(r.expected).toBe(12)                       // 6 working days x 2 sessions; Sunday excluded
    expect(r.byClass[0].missing).toBe(12)
  })
  it('a full-day holiday removes both sessions; an afternoon-only holiday removes just one', () => {
    const hs = [{ date_from: '2026-11-03', date_to: '2026-11-03', classes: 'All', session: 'Full Day', reason: 'x' }, { date_from: '2026-11-04', date_to: '2026-11-04', classes: 'All', session: 'Afternoon', reason: 'y' }]
    const r = attendanceYearAudit([], hs, o)
    expect(r.expected).toBe(12 - 2 - 1)
  })
  it('a session that is not yet due today is not missing', () => {
    const r = attendanceYearAudit([], [], { ...o, from: '2026-11-04', to: '2026-11-04', today: '2026-11-04', nowTime: '10:00' })
    expect(r.expected).toBe(0)
    const r2 = attendanceYearAudit([], [], { ...o, from: '2026-11-04', to: '2026-11-04', today: '2026-11-04', nowTime: '12:00' })
    expect(r2.expected).toBe(1); expect(r2.today[0].session).toBe('Morning')
  })
  it('legacy rows (no first_marked_at) are unclassified and never counted as late', () => {
    const rows = [att('4', '2026-11-02', 'Morning', { marked_at: '2026-11-16T05:00:00Z' })]
    const r = attendanceYearAudit(rows, [], { ...o, from: '2026-11-02', to: '2026-11-02', today: '2026-11-08' })
    expect(r.byClass[0].unclassified).toBe(1); expect(r.byClass[0].genuineLate).toBe(0); expect(r.byClass[0].bulkOrCorrection).toBe(0)
  })
  it('splits genuine late from bulk/import using entry_source', () => {
    const late = '2026-11-05T05:00:00Z'      // 10:30 IST on 5th, after attendance date 2nd
    const rows = [att('4', '2026-11-02', 'Morning', { first_marked_at: late, entry_source: 'TEACHER' }), att('4', '2026-11-02', 'Afternoon', { first_marked_at: late, entry_source: 'OFFICE_BULK' }),
      att('4', '2026-11-03', 'Morning', { first_marked_at: '2026-11-03T03:30:00Z', entry_source: 'TEACHER' })]      // 09:00 IST same day: on time
    const r = attendanceYearAudit(rows, [], { ...o, from: '2026-11-02', to: '2026-11-03', today: '2026-11-08' })
    expect(r.byClass[0].genuineLate).toBe(1); expect(r.byClass[0].bulkOrCorrection).toBe(1)
  })
  it('same-day entry after the cut-off is late; before is on time', () => {
    const rows = [att('4', '2026-11-02', 'Morning', { first_marked_at: '2026-11-02T07:00:00Z', entry_source: 'TEACHER' })]     // 12:30 IST > 11:00
    const r = attendanceYearAudit(rows, [], { ...o, from: '2026-11-02', to: '2026-11-02', today: '2026-11-08' })
    expect(r.byClass[0].genuineLate).toBe(1); expect(CUTOFF.Morning).toBe('11:00')
  })
  it('repeated omissions only for the current term and ≥3', () => {
    const r = attendanceYearAudit([], [], { ...o, from: '2026-11-02', to: '2026-11-08', today: '2026-11-08' })
    expect(r.repeated[0].person).toBe('Ms. L'); expect(r.repeated[0].count).toBe(12)
    const r2 = attendanceYearAudit([att('4', '2026-11-02', 'Morning'), att('4', '2026-11-02', 'Afternoon'), att('4', '2026-11-03', 'Morning'), att('4', '2026-11-03', 'Afternoon'), att('4', '2026-11-04', 'Morning'), att('4', '2026-11-04', 'Afternoon'), att('4', '2026-11-05', 'Morning'), att('4', '2026-11-05', 'Afternoon'), att('4', '2026-11-06', 'Morning'), att('4', '2026-11-06', 'Afternoon'), att('4', '2026-11-07', 'Morning')], [], o)
    expect(r2.repeated).toHaveLength(0)       // only 1 missing
  })
})

describe('B — marks monitoring', () => {
  const plan = [{ exam_name: 'Formative Assessment 1', exam_date: '2026-08-07', class: '6', subject: 'Maths' }, { exam_name: 'Formative Assessment 1', exam_date: '2026-08-07', class: '6', subject: 'Chemistry' }, { exam_name: 'Class Test 1', exam_date: '2026-08-01', class: '6', subject: 'Maths' }]
  const marks = [{ class: '6', student_id: 'a', bucket: 'FA-1', subject: 'Maths', scored: 8, entered_at: '2026-08-20T05:00:00Z' }, { class: '6', student_id: 'b', bucket: 'FA-1', subject: 'Maths', scored: null, absent: true, entered_at: '2026-08-20T05:00:00Z' }]
  it('is unavailable until the mapping is confirmed', () => {
    const r: any = marksMonitoring(plan, marks, [{ plan_exam_name: 'Formative Assessment 1', bucket: 'FA-1', confirmed: false }], { '6': 2 }, () => 'T', '2026-09-01')
    expect(r.available).toBe(false); expect(r.needsMapping).toBe(true)
  })
  it('computes turnaround and completeness; ignores unmapped exams and subjects not tracked in marks', () => {
    const r: any = marksMonitoring(plan, marks, [{ plan_exam_name: 'Formative Assessment 1', bucket: 'FA-1', confirmed: true }], { '6': 4 }, () => 'T', '2026-09-01')
    expect(r.rows).toHaveLength(1); const x = r.rows[0]
    expect(x.turnaroundDays).toBe(13); expect(x.completeness).toBe(50); expect(x.late).toBe(true); expect(r.totals.notTrackedSubjects).toBe(1)
  })
  it('flags marks missing entirely after a week but not before', () => {
    const m = [{ class: '6', student_id: 'a', bucket: 'SA-1', subject: 'Maths', scored: null, entered_at: null }]
    const p = [{ exam_name: 'SA-1', exam_date: '2026-12-01', class: '6', subject: 'Maths' }]
    const map = [{ plan_exam_name: 'SA-1', bucket: 'SA-1', confirmed: true }]
    expect((marksMonitoring(p, m, map, { '6': 1 }, () => 'T', '2026-12-04') as any).rows[0].missingEntirely).toBe(false)
    expect((marksMonitoring(p, m, map, { '6': 1 }, () => 'T', '2026-12-10') as any).rows[0].missingEntirely).toBe(true)
  })
  it('prefers first_entered_at over entered_at', () => {
    const m2 = [{ ...marks[0], first_entered_at: '2026-08-08T05:00:00Z' }]
    const r: any = marksMonitoring(plan, m2, [{ plan_exam_name: 'Formative Assessment 1', bucket: 'FA-1', confirmed: true }], { '6': 1 }, () => 'T', '2026-09-01')
    expect(r.rows[0].turnaroundDays).toBe(1)
  })
  it('does not call a future exam overdue', () => {
    const r: any = marksMonitoring([{ exam_name: 'SA-1', exam_date: '2027-01-01', class: '6', subject: 'Maths' }], marks, [{ plan_exam_name: 'SA-1', bucket: 'SA-1', confirmed: true }], { '6': 2 }, () => 'T', '2026-12-04')
    expect(r.rows).toHaveLength(0)
  })
})

describe('C — syllabus vs exams', () => {
  const L = (n: string, m: string | null, so: number, it = 'Lesson') => ({ class: '7', subject: 'Science', name: n, sort_order: so, target_month: m, item_type: it })
  const lessons = [L('a', 'June', 1), L('b', 'July', 2), L('c', 'August', 3), L('d', 'December', 4), L('e', null, 5), L('se', 'June', 6, 'SpokenEnglish')]
  const done = (n: string, on: string) => ({ class: '7', subject: 'Science', lesson_name: n, state: 'TRUE', completed_on: on, updated_at: on + 'T05:00:00Z' })
  it('ignores lessons without a target month and Spoken English; behind when under expected by >10 pts', () => {
    const r: any = syllabusVsExams(lessons, [done('a', '2026-06-20')], [], [], [], () => 'Mr. R', '2026-12-31')
    const x = r.rows[0]; expect(x.lessonsWithTarget).toBe(4); expect(x.expectedPct).toBeCloseTo(100, 0); expect(x.actualPct).toBe(25); expect(x.status).toBe('BEHIND')
  })
  it('is "not available" when no lesson has a target month', () => {
    const r: any = syllabusVsExams([L('x', null, 1)], [], [], [], [], () => null, '2026-12-04'); expect(r.available).toBe(false); expect(r.totals.withoutTargets).toBe(1)
  })
  it('July/August is due in August (later month) so it is not blamed early', () => {
    const r: any = syllabusVsExams([L('x', 'July/August', 1), L('y', 'June', 2)], [done('y', '2026-06-10')], [], [], [], () => null, '2026-07-31')
    expect(r.rows[0].expectedPct).toBeLessThan(100)
  })
  it('on-track when actual ≥ expected', () => {
    const r: any = syllabusVsExams(lessons.slice(0, 3), [done('a', '2026-06-20'), done('b', '2026-07-10'), done('c', '2026-08-10')], [], [], [], () => null, '2026-09-05'); expect(r.rows[0].status).toBe('ON_TRACK')
  })
  it('exam readiness requires completion ≥7 days before the exam (uses scope when present)', () => {
    const map = [{ plan_exam_name: 'FA1', bucket: 'FA-1', confirmed: true }], plan = [{ exam_name: 'FA1', exam_date: '2026-08-10', class: '7', subject: 'Science' }]
    const ready: any = syllabusVsExams(lessons, [done('a', '2026-08-01'), done('b', '2026-08-02'), done('c', '2026-08-02')], plan, map, [], () => null, '2026-09-01')
    expect(ready.finishedBeforeExam[0]).toMatchObject({ total: 1, ready: 1 })
    const late: any = syllabusVsExams(lessons, [done('a', '2026-08-01'), done('b', '2026-08-02'), done('c', '2026-08-08')], plan, map, [], () => null, '2026-09-01')
    expect(late.finishedBeforeExam[0].ready).toBe(0)
    const scoped: any = syllabusVsExams(lessons, [done('a', '2026-08-01')], plan, map, [{ exam_name: 'FA1', class_code: '7', subject: 'Science', last_lesson_sort: 1 }], () => null, '2026-09-01')
    expect(scoped.finishedBeforeExam[0].ready).toBe(1)
  })
})

describe('D — fee follow-up', () => {
  const stu = [{ uuid: 'u1', student_id: 'A', name: 'A', classCode: '5' }, { uuid: 'u2', student_id: 'B', name: 'B', classCode: '5' }, { uuid: 'u3', student_id: 'C', name: 'C', classCode: '5' }]
  const charges = [{ student_id: 'A', amount: 100 }, { student_id: 'B', amount: 100 }, { student_id: 'C', amount: 100 }]
  it('never contacted, 3x no answer, refused, referred and overdue promise need management; paid-up students are not cases', () => {
    const contacts = [{ student_uuid: 'u2', contacted_on: '2026-11-01', outcome: 'NO_ANSWER' }, { student_uuid: 'u2', contacted_on: '2026-11-03', outcome: 'NO_ANSWER' }, { student_uuid: 'u2', contacted_on: '2026-11-05', outcome: 'NO_ANSWER' },
      { student_uuid: 'u3', contacted_on: '2026-11-01', outcome: 'PROMISED', promised_on: '2026-11-10' }]
    const r = feeFollowUp(stu, charges, [], contacts, '2026-12-04', '2026-12-01')
    const by = Object.fromEntries(r.cases.map((c: any) => [c.name, c]))
    expect(by.A.reasons).toContain('NEVER_CONTACTED'); expect(by.B.reasons).toContain('NO_ANSWER_X3'); expect(by.C.reasons).toContain('PROMISE_OVERDUE')
    expect(r.totals.needsManagement).toBe(3)
    const paid = feeFollowUp(stu, charges, [{ student_id: 'C', pay_date: '2026-11-08', amount: 100 }], contacts, '2026-12-04', '2026-12-01')
    expect(paid.cases.find((c: any) => c.name === 'C')).toBeUndefined()
  })
  it('a payment after the promise means the promise is not overdue; voided payments do not count', () => {
    const c = [{ student_uuid: 'u3', contacted_on: '2026-11-01', outcome: 'PROMISED', promised_on: '2026-11-10' }]
    const part = feeFollowUp(stu, charges, [{ student_id: 'C', pay_date: '2026-11-08', amount: 40 }], c, '2026-12-04', '2026-12-01')
    expect(part.cases.find((x: any) => x.name === 'C').promiseState).toBe('PAID_AFTER_PROMISE')
    const voided = feeFollowUp(stu, charges, [{ student_id: 'C', pay_date: '2026-11-08', amount: 100, void: true }], c, '2026-12-04', '2026-12-01')
    expect(voided.cases.find((x: any) => x.name === 'C').outstanding).toBe(100)
  })
  it('handles empty inputs', () => { const r = feeFollowUp([], [], [], [], '2026-12-04', '2026-12-01'); expect(r.cases).toEqual([]); expect(r.totals.needsManagement).toBe(0) })
})

describe('E — staff evidence', () => {
  const m = (userId: number, status: string, extra: any = {}) => ({ userId, name: 'T' + userId, status, ...extra })
  it('late counts only with a real punch and positive minutes; absent is never late', () => {
    const cal: any = { '2026-11-02': { Present: [], Late: [m(1, 'Late', { in1: '08:20', lateByMinutes: 20 })], Absent: [m(2, 'Absent', { in1: '', lateByMinutes: 0 })], HalfDay: [], Leave: [] },
      '2026-11-03': { Present: [], Late: [m(1, 'Late', { in1: '', lateByMinutes: 30 })], Absent: [], HalfDay: [], Leave: [m(2, 'Leave')] } }
    const r = staffEvidence([{ calendarMap: cal }])
    const t1: any = r.rows.find((x: any) => x.userId === 1), t2: any = r.rows.find((x: any) => x.userId === 2)
    expect(t1.late).toBe(1); expect(t1.lateMinutes).toBe(20); expect(t2.late).toBe(0); expect(t2.absent).toBe(1); expect(t2.leave).toBe(1)
    expect((r.plannedVsUnplanned as any).available).toBe(false)
  })
  it('repeated weekday gaps are surfaced at 3+', () => {
    const cal: any = {}; for (const d of ['2026-11-02', '2026-11-09', '2026-11-16']) cal[d] = { Present: [], Late: [], Absent: [m(3, 'Absent')], HalfDay: [], Leave: [] }
    expect((staffEvidence([{ calendarMap: cal }]).rows[0] as any).repeatedGap).toMatch(/3 Mondays/)
  })
  it('handles an empty month', () => { expect(staffEvidence([{ calendarMap: {} }]).rows).toEqual([]) })
})

describe('F/G — Spoken English and FLN', () => {
  it('speaking progression and staleness', () => {
    const checks = [{ id: 1, student_uuid: 'a', check_month: '2026-10', class_code: '3', level: 'WORDS' }, { id: 2, student_uuid: 'a', check_month: '2026-11', class_code: '3', level: 'SENTENCES' }, { id: 3, student_uuid: 'b', check_month: '2026-11', class_code: '3', level: 'SILENT' },
      { id: 4, student_uuid: 'b', check_month: '2026-11', class_code: '3', level: 'WORDS', supersedes_id: 3 }]
    const r = spokenEnglish([], [], checks, { '3': ['a', 'b', 'c'] }, '2026-12-04').rows[0]
    expect(r.checked).toBe(2); expect(r.notChecked).toBe(1); expect(r.rose).toBe(1); expect(r.comparable).toBe(1); expect(r.distribution.WORDS).toBe(1)
    expect(spokenEnglish([], [], [], { '3': ['a'] }, '2026-12-04').rows[0].stale).toBe(true)
  })
  it('FLN: below grade level, not assessed, baseline and improvement', () => {
    const R = (id: number, u: string, code: string, level: string, on: string, kind = 'MONTHLY', sup: number | null = null) => ({ id, student_uuid: u, competency_code: code, level, assessed_on: on, cycle_kind: kind, supersedes_id: sup })
    const res = [R(1, 'a', 'FLN-READ', 'L1', '2026-08-10', 'BASELINE'), R(2, 'a', 'FLN-READ', 'L3', '2026-11-10'), R(3, 'a', 'FLN-ARITH', 'L2', '2026-08-10', 'BASELINE'), R(4, 'b', 'FLN-READ', 'L3', '2026-08-10', 'BASELINE'), R(5, 'b', 'FLN-ARITH', 'L3', '2026-08-10', 'BASELINE'), R(6, 'b', 'FLN-ARITH', 'L4', '2026-08-11', 'BASELINE', 5)]
    const x = flnStatus(res, { '2': ['a', 'b', 'c'] }, '2026-12-04').rows[0]
    expect(x.assessed).toBe(2); expect(x.notAssessed).toBe(1); expect(x.belowGradeLevel).toBe(1); expect(x.atGradeLevel).toBe(1); expect(x.competenciesImproved).toBe(1)
    expect(x.belowNotRechecked).toBe(1); expect(x.supportList[0].domains).toEqual(['FLN-ARITH'])
  })
})

describe('FLN five-step expected step', () => {
  const R = (id: number, u: string, code: string, level: string) => ({ id, student_uuid: u, competency_code: code, level, assessed_on: '2026-12-01', cycle_kind: 'BASELINE', supersedes_id: null as number | null })
  it('expected step differs by class and is overridable; L5 counts; unassessed never below', () => {
    const res = [R(1, 'a', 'FLN-READ', 'L3'), R(2, 'b', 'FLN-READ', 'L5')]
    expect(flnStatus(res, { '1': ['a', 'b', 'c'] }, '2026-12-04').rows[0]).toMatchObject({ belowGradeLevel: 0, atGradeLevel: 2, notAssessed: 1 })   // Class 1 expects step 2
    expect(flnStatus(res, { '3': ['a', 'b'] }, '2026-12-04').rows[0]).toMatchObject({ belowGradeLevel: 1, atGradeLevel: 1 })                       // Class 3 expects step 4
    expect(flnStatus(res, { '3': ['a', 'b'] }, '2026-12-04', { '3|FLN-READ': 3 }).rows[0]).toMatchObject({ belowGradeLevel: 0 })                   // override
  })
})

describe('home cards', () => {
  it('shows Not available instead of guessing', () => {
    const c: any = homeCards({ attendance: null, marks: { available: false, reason: 'map' }, syllabus: null, fees: null, fln: null, today: '2026-12-04' })
    expect(c.every((x: any) => x.available === false && x.value === null)).toBe(true)
  })
})
