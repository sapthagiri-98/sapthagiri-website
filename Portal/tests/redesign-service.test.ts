import { describe, it, expect } from 'vitest'
import { makeMemDb } from './helpers/memdb'
import { baseSeed, uuidOf, CLASSES } from './helpers/fixtures'
import { createRedesignService } from '../../supabase/functions/mi-api/redesign-service'

const NOW = new Date('2026-12-04T10:30:00Z')       // 16:00 IST Friday
const SES: Record<string, any> = { admin: { id: 1, name: 'Principal', role: 'Management', is_active: true, _token: 'tok' }, t4: { id: 5, name: 'Sanjana', role: 'Teacher', is_active: true }, t2: { id: 3, name: 'Neelima', role: 'Teacher', is_active: true }, dtp: { id: 20, name: 'Operator', role: 'DTP', is_active: true } }
function mk(over: any = {}, staffFetch?: any) {
  const s: any = baseSeed(4)
  Object.assign(s, { attendance_records: [], holidays: [], exam_plan: [], exam_marks: [], exam_bucket_map: [], exam_syllabus_scope: [], syllabus_lessons: [], syllabus_lesson_progress: [], fee_charges: [], fee_payments: [], fu_contacts: [],
    hw_timetable: [{ class: '1', weekday: 'Mon', subject: 'Maths', teacher_name: 'Sanjana', is_activity: false }], homework_entries: [{ entry_date: '2026-12-01', class: '1', subject: 'Maths' }], teacher_aliases: [], se_checks: [], sg_results: [], sg_competencies: [], sg_settings: [], payroll_monthly: [] }, over)
  const m = makeMemDb(s, { sessions: {}, unique: { exam_bucket_map: [['plan_exam_name']] } as any })
  const touched = new Set<string>(); const from = m.db.from; m.db.from = (t: string) => { touched.add(t); return from(t) }
  const svc = createRedesignService(m.db, { now: () => NOW, staffFetch })
  return { ...m, touched, call: (fn: string, args: any[], tok: string) => (svc.handlers as any)[fn](args, SES[tok]) }
}
describe('authorisation', () => {
  it('every school-wide handler refuses teachers, DTP and anonymous', async () => {
    const t = mk()
    for (const fn of ['rdHome', 'rdAttendance', 'rdMarks', 'rdSyllabus', 'rdFees', 'rdSpokenFln', 'rdTeachers', 'rdExamMapGet', 'rdExamMapConfirm', 'rdScopeGet', 'rdScopeSave', 'rdFlnLadder', 'rdFlnExpectSave'])
      for (const tok of ['t4', 'dtp']) await expect(t.call(fn, [{ items: [{ plan_exam_name: 'x', bucket: 'y' }] }], tok), fn + ' ' + tok).rejects.toThrow(/Management only/)
    await expect((createRedesignService(t.db) as any).handlers.rdHome([], null)).rejects.toThrow(/Management only/)
  })
  it('module switch-off is honoured', async () => { const t = mk(); SES.off = { id: 1, name: 'Principal', role: 'Management', permissions: { 'Management Intelligence': false } }; await expect(t.call('rdHome', [], 'off')).rejects.toThrow(/switched off/) })
})
describe('empty production-like state', () => {
  it('Management Home returns cards (never crashes, never zero-fills unknowns) with empty tables', async () => {
    const t = mk(), h = await t.call('rdHome', [], 'admin')
    expect(h.cards).toHaveLength(5); const marks = h.cards.find((c: any) => c.id === 'marks'); expect(marks.available).toBe(false); expect(marks.value).toBeNull()
    expect(h.cards.find((c: any) => c.id === 'attendance').available).toBe(true)
  })
  it('homework is never read by any redesign handler', async () => {
    const t = mk(); for (const fn of ['rdHome', 'rdAttendance', 'rdMarks', 'rdSyllabus', 'rdFees', 'rdSpokenFln', 'rdTeachers']) await t.call(fn, [], 'admin'); await t.call('rdMyWork', [], 't4')
    expect(t.touched.has('homework_entries')).toBe(false)
  })
})
describe('attendance audit via the service', () => {
  it('finds a missing session today after the cut-off, with the in-charge as responsible; holidays and unmarked classes behave', async () => {
    const rows: any[] = []; CLASSES.forEach((c, ci) => { for (const d of ['2026-12-03', '2026-12-04']) for (const ses of ['Morning', 'Afternoon']) { if (c === '1' && d === '2026-12-04' && ses === 'Afternoon') continue; rows.push({ student_uuid: uuidOf(ci, 0), class: c, att_date: d, session: ses, status: 'P' }) } })
    const t = mk({ attendance_records: rows, sg_settings: [{ key: 'config', value: { yearStart: '2026-12-03', termEnds: ['2026-09-30', '2027-01-31'] } }] })
    const a = await t.call('rdAttendance', [], 'admin')
    expect(a.today).toEqual([{ classCode: '1', date: '2026-12-04', session: 'Afternoon', responsible: 'Sanjana', term: 1 }])
    expect(a.byClass.find((c: any) => c.classCode === '1')).toMatchObject({ missing: 1, incharge: 'Sanjana' })
  })
})
describe('exam mapping', () => {
  it('confirm writes mapping + audit; rejects empty; marks monitoring then becomes available', async () => {
    const t = mk({ exam_plan: [{ exam_name: 'Formative Assessment 1', exam_date: '2026-08-07', class: '6', subject: 'Maths' }], exam_marks: [{ id: 1, class: '6', student_id: 'S60', bucket: 'FA-1', subject: 'Maths', scored: 5, absent: false, entered_at: '2026-08-10T05:00:00Z' }],
      exam_bucket_map: [{ plan_exam_name: 'Formative Assessment 1', bucket: 'FA-1', confirmed: false }] })
    expect((await t.call('rdMarks', [], 'admin')).available).toBe(false)
    await expect(t.call('rdExamMapConfirm', [{ items: [] }], 'admin')).rejects.toThrow(/Nothing/)
    await expect(t.call('rdExamMapConfirm', [{ items: [{ plan_exam_name: '', bucket: 'x' }] }], 'admin')).rejects.toThrow(/required/)
    expect((await t.call('rdExamMapConfirm', [{ items: [{ plan_exam_name: 'Formative Assessment 1', bucket: 'FA-1' }] }], 'admin')).confirmed).toBe(1)
    expect(t.state.audits.some((a: any) => a.p_action === 'CONFIRM_EXAM_MAP')).toBe(true)
    const m = await t.call('rdMarks', [], 'admin'); expect(m.available).toBe(true); expect(m.rows[0]).toMatchObject({ turnaroundDays: 3, classCode: '6' })
  })
})
describe('fees via the service', () => {
  it('reads follow-up with names (Management only) and flags never-contacted', async () => {
    const t = mk({ fee_charges: [{ student_id: 'S10', academic_year: '2026-27', amount: 500 }], fee_payments: [] })
    const f = await t.call('rdFees', [], 'admin'); expect(f.totals.neverContacted).toBe(1); expect(f.cases[0].reasons).toContain('NEVER_CONTACTED')
  })
})
describe('teachers + external service failure', () => {
  it('biometric failure → staff unavailable (never present/late), responsibilities still returned', async () => {
    const t = mk({}, async () => { throw new Error('TeamOffice timeout') })
    const r = await t.call('rdTeachers', [], 'admin'); expect(r.staff.available).toBe(false); expect(r.staff.reason).toMatch(/unavailable/); expect(r.staff.rows).toBeUndefined(); expect(Array.isArray(r.responsibilities.rows)).toBe(true)
  })
  it('no staff service configured → unavailable', async () => { const r = await mk().call('rdTeachers', [], 'admin'); expect(r.staff.available).toBe(false) })
  it('uses the biometric calendar; forwards the caller token; absent ≠ late', async () => {
    let seen: any[] = []
    const cal = { calendarMap: { '2026-12-01': { Present: [], Late: [{ userId: 9, name: 'T9', in1: '08:30', lateByMinutes: 25 }], Absent: [{ userId: 8, name: 'T8', in1: '', lateByMinutes: 0 }], HalfDay: [], Leave: [] } }, unresolvedPunches: [] }
    const t = mk({}, async (fn: string, args: any[], token: string) => { seen.push([fn, args[0], token]); return cal })
    const r = await t.call('rdTeachers', [{ months: 2 }], 'admin')
    expect(seen.map((x) => x[0])).toEqual(['getManagementMonthlyBulkPayload', 'getManagementMonthlyBulkPayload']); expect(seen[0][2]).toBe('tok'); expect(seen.map((x) => x[1])).toEqual(['2026-12', '2026-11'])
    const t9 = r.staff.rows.find((x: any) => x.userId === 9), t8 = r.staff.rows.find((x: any) => x.userId === 8); expect(t9.late).toBe(2); expect(t8.late).toBe(0); expect(t8.absent).toBe(2)
  })
})
describe('My Work is scoped to the caller', () => {
  it('a class in-charge sees only their own class; a non-assigned teacher sees nothing; anonymous refused', async () => {
    const t = mk()
    const mine = await t.call('rdMyWork', [], 't4'); expect(mine.inChargeOf).toEqual(['1']); expect(mine.tasks.map((x: any) => x.classCode)).toEqual(['1'])
    const none = await t.call('rdMyWork', [], 't2'); expect(none.inChargeOf).toEqual(['LKG']); expect(none.subjects).toEqual([])
    await expect((createRedesignService(t.db) as any).handlers.rdMyWork([], null)).rejects.toThrow(/Not allowed/)
  })
})

describe('exam syllabus scope (configuration workflow)', () => {
  const setup = (t: any) => {
    t.tables.exam_plan.push({ exam_name: 'FA-3', exam_date: '2026-12-20', class: '4', subject: 'Maths' }, { exam_name: 'FA-3', exam_date: '2026-12-21', class: '4', subject: 'Science' })
    for (let i = 1; i <= 5; i++) t.tables.syllabus_lessons.push({ class: '4', subject: 'Maths', name: 'M' + i, sort_order: i, target_month: 'July', item_type: 'Lesson' })
    t.tables.syllabus_lessons.push({ class: '4', subject: 'Maths', name: 'SE', sort_order: 9, target_month: 'July', item_type: 'SpokenEnglish' })
  }
  it('lists exams, then subjects with lessons (spoken English excluded) and the current scope', async () => {
    const t = mk(); setup(t)
    expect((await t.call('rdScopeGet', [{}], 'admin')).exams).toEqual(['FA-3'])
    const g = await t.call('rdScopeGet', [{ examName: 'FA-3', classCode: '4' }], 'admin')
    expect(g.subjects.map((s: any) => s.subject)).toEqual(['Maths', 'Science']); expect(g.subjects[0].lessons).toHaveLength(5); expect(g.subjects[0].lastLessonSort).toBeNull()
  })
  it('saves, updates, clears; rejects invalid lesson / subject not in exam; audits; changes the readiness result', async () => {
    const t = mk(); setup(t)
    await t.call('rdScopeSave', [{ examName: 'FA-3', classCode: '4', items: [{ subject: 'Maths', lastLessonSort: 3 }] }], 'admin')
    expect(t.tables.exam_syllabus_scope).toEqual([expect.objectContaining({ subject: 'Maths', last_lesson_sort: 3, set_by: 'Principal' })])
    await t.call('rdScopeSave', [{ examName: 'FA-3', classCode: '4', items: [{ subject: 'Maths', lastLessonSort: 4 }] }], 'admin'); expect(t.tables.exam_syllabus_scope).toHaveLength(1); expect(t.tables.exam_syllabus_scope[0].last_lesson_sort).toBe(4)
    await expect(t.call('rdScopeSave', [{ examName: 'FA-3', classCode: '4', items: [{ subject: 'Maths', lastLessonSort: 99 }] }], 'admin')).rejects.toThrow(/Pick a lesson/)
    await expect(t.call('rdScopeSave', [{ examName: 'FA-3', classCode: '4', items: [{ subject: 'Telugu', lastLessonSort: 1 }] }], 'admin')).rejects.toThrow(/not part of/)
    await expect(t.call('rdScopeSave', [{ examName: '', classCode: '4', items: [{ subject: 'Maths', lastLessonSort: 1 }] }], 'admin')).rejects.toThrow(/Choose an exam/)
    await t.call('rdScopeSave', [{ examName: 'FA-3', classCode: '4', items: [{ subject: 'Maths', lastLessonSort: null }] }], 'admin'); expect(t.tables.exam_syllabus_scope).toHaveLength(0)
  })
})
describe('FLN ladder configuration', () => {
  it('shows five steps and saves expected steps with validation', async () => {
    const t = mk(); t.tables.sg_competencies = []; t.tables.sg_competency_grades = []; t.tables.sg_results = t.tables.sg_results || []; t.tables.sg_competencies.push({ id: 101, code: 'FLN-READ', name: 'Reading' }); t.tables.sg_competency_grades.push({ competency_id: 101, class_code: '2', l1: 'a', l2: 'b', l3: 'c', l4: 'd', l5: 'e', expected_level: null })
    const g = await t.call('rdFlnLadder', [], 'admin'); expect(g.available).toBe(true); expect(g.domains[0].byClass['2']).toMatchObject({ steps: ['a', 'b', 'c', 'd', 'e'], expected: 3 }); expect(g.note).toMatch(/not been checked against SCERT/)
    await t.call('rdFlnExpectSave', [{ items: [{ classCode: '2', code: 'FLN-READ', expected: 4 }] }], 'admin'); expect(t.tables.sg_competency_grades[0].expected_level).toBe(4)
    await expect(t.call('rdFlnExpectSave', [{ items: [{ classCode: '2', code: 'FLN-READ', expected: 6 }] }], 'admin')).rejects.toThrow(/Invalid/)
    await expect(t.call('rdFlnExpectSave', [{ items: [{ classCode: '9', code: 'FLN-READ', expected: 2 }] }], 'admin')).rejects.toThrow(/Invalid/)
    await expect(t.call('rdFlnExpectSave', [{ items: [{ classCode: '3', code: 'FLN-READ', expected: 2 }] }], 'admin')).rejects.toThrow(/No ladder row/)
  })
})
describe('roster consistency (found by SQL reconciliation)', () => {
  it('students switched off in the student master are not counted anywhere: a class with only inactive pupils is not expected to mark attendance', async () => {
    const t = mk(); const before = (await t.call('rdAttendance', [{ from: '2026-12-01' }], 'admin')).byClass.map((c: any) => c.classCode)
    expect(before).toContain('1')
    t.tables.students.filter((s: any) => String(s.student_uuid) === uuidOf(CLASSES.indexOf('1'), 0) || t.tables.student_enrollments.some((e: any) => e.student_uuid === s.student_uuid && e.class === '1')).forEach((s: any) => { s.is_active = false })
    const after = (await t.call('rdAttendance', [{ from: '2026-12-01' }], 'admin')).byClass.map((c: any) => c.classCode)
    expect(after).not.toContain('1'); expect(after).toContain('2')
  })
})
