// Regression tests for defects found in the professional QA pass (see PROFESSIONAL_QA_FINAL_REPORT.md).
import { describe, it, expect, beforeEach } from 'vitest'
import { makeMemDb } from './helpers/memdb.ts'
import { baseSeed, SESSIONS, SG_UNIQUE, uuidOf, YEAR } from './helpers/fixtures.ts'
import { createStudentGrowthService } from '../../supabase/functions/student-growth-api/sg-service.ts'

const TODAY = '2026-12-05'
const admin = SESSIONS['tok-admin'], t2 = SESSIONS['tok-t2']
let T: ReturnType<typeof makeMemDb>, h: any
async function boot(mut?: (seed: any) => void) {
  const seed: any = baseSeed(); seed.sg_settings = [{ key: 'config', value: { rolloutStart: '2026-11-30', yearStart: '2026-06-15', yearEnd: '2027-03-31', termEnds: ['2027-01-31'], rotationGroups: 3, windowDays: 30, monthlyEnabled: true } }]
  mut?.(seed); T = makeMemDb(seed, { unique: SG_UNIQUE as any, appendOnly: ['sg_results'] })
  h = createStudentGrowthService(T.db, { today: () => TODAY }).handlers; await h.sgSeedLibrary([], admin)
}
const firstTask = async () => { await h.sgGenerateTasks([], admin); await h.sgSetAssignment([{ classCode: '4', areaCode: 'ENG', userId: 2 }], admin); const ui = await h.sgClassTasks(['4', 'ENG'], t2); return { cls: '4', taskId: (Object.values(ui.students[0].cells)[0] as any).taskId } }

describe('D-010 a task that already holds two un-superseded results (duplicates) can still be saved', () => {
  beforeEach(async () => { await boot() })
  it('does not throw "reading localeCompare of undefined": the prior-results query must carry assessed_on', async () => {
    const { cls, taskId } = await firstTask()
    await h.sgSaveAssessments([{ classCode: cls, entries: [{ taskId, level: 'L1' }] }], t2)
    const dup = { ...T.tables.sg_results.find((r: any) => r.task_id === taskId) }; dup.id = 99999; T.tables.sg_results.push(dup)     // what concurrent duplicates left behind
    const r = await h.sgSaveAssessments([{ classCode: cls, entries: [{ taskId, level: 'L3' }] }], t2); expect(r.saved).toBe(1)
  })
})
describe('a task can be corrected repeatedly', () => {
  beforeEach(async () => { await boot() })
  it('third and fourth saves of the same task succeed (priors query must carry assessed_on)', async () => {
    const { cls, taskId } = await firstTask()
    for (const lv of ['L1', 'L2', 'L3', 'L4']) { const r = await h.sgSaveAssessments([{ classCode: cls, entries: [{ taskId, level: lv }] }], t2); expect(r.saved).toBe(1) }
    const rows = T.tables.sg_results.filter((r: any) => r.task_id === taskId)
    expect(rows.map((r: any) => r.level)).toEqual(['L1', 'L2', 'L3', 'L4'])
    expect(rows.map((r: any) => r.supersedes_id)).toEqual([null, rows[0].id, rows[1].id, rows[2].id])
  })
})
describe('D-006 a student moved to another class during the year appears only in the latest class', () => {
  it('latest enrolment row decides the class, not the class being asked about', async () => {
    await boot((seed) => { const u = uuidOf(1, 0); const first = seed.student_enrollments.find((e: any) => e.student_uuid === u && e.academic_year === YEAR); seed.student_enrollments.push({ id: 9100, student_uuid: u, academic_year: YEAR, class: '3', enrollment_type: 'Promotion', leaving_date: null, roll_number: '9' }); expect(first.class).not.toBe('3') })
    const u = uuidOf(1, 0); const oldCls = T.tables.student_enrollments.find((e: any) => e.student_uuid === u && e.id !== 9100).class
    const inOld = (await h.sgReportData([oldCls, ''], admin)).students.map((p: any) => p.student.uuid), inNew = (await h.sgReportData(['3', ''], admin)).students.map((p: any) => p.student.uuid)
    expect(inOld).not.toContain(u); expect(inNew).toContain(u)
    await h.sgGenerateTasks([], admin); expect(T.tables.sg_tasks.filter((k: any) => k.student_uuid === u).every((k: any) => k.class_code === '3')).toBe(true)
  })
})
describe('D-008 two active class in-charges do not break the passport', () => {
  it('passport and report data still load; primary in-charge is shown', async () => {
    await boot((seed) => seed.class_incharge.push({ id: 99, class_code: seed.class_incharge[0].class_code, user_id: 5, user_name: 'Second Incharge', is_primary: false, active: true }))
    const cls = T.tables.class_incharge[0].class_code, first = T.tables.class_incharge[0].user_name
    const rep = await h.sgReportData([cls, ''], admin); expect(rep.students.length).toBeGreaterThan(0); expect(rep.students[0].classIncharge).toBe(first)
    expect((await h.sgStudentPassport([rep.students[0].student.uuid, ''], admin)).classIncharge).toBe(first)
  })
})
describe('D-007 duplicate concurrent submission', () => {
  it('a unique violation on (task_id, supersedes_id) is swallowed and the task still ends DONE with one row', async () => {
    await boot(); const { cls, taskId } = await firstTask()
    const real = T.db.from.bind(T.db); let first = true
    ;(T.db as any).from = (t: string) => { const q: any = real(t); if (t === 'sg_results' && q.insert) { const ins = q.insert.bind(q); q.insert = (p: any) => { if (first && Array.isArray(p)) { first = false; return { then: (res: any) => res({ data: null, error: { code: '23505', message: 'duplicate key' } }) } } return ins(p) }; } return q }
    const r = await h.sgSaveAssessments([{ classCode: cls, entries: [{ taskId, level: 'L3' }] }], t2); expect(r.saved).toBe(1)
    expect(T.tables.sg_results.filter((x: any) => x.task_id === taskId).length).toBe(1)
  })
})
