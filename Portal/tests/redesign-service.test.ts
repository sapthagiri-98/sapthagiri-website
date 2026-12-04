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
    for (const fn of ['rdHome', 'rdAttendance', 'rdMarks', 'rdSyllabus', 'rdFees', 'rdSpokenFln', 'rdTeachers', 'rdExamMapGet', 'rdExamMapConfirm'])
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
