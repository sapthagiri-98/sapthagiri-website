import { describe, it, expect, beforeEach } from 'vitest'
import { makeMemDb } from './helpers/memdb.ts'
import { baseSeed, SESSIONS, SG_UNIQUE, uuidOf, YEAR } from './helpers/fixtures.ts'
import { createStudentGrowthService } from '../../supabase/functions/student-growth-api/sg-service.ts'

const TODAY = '2026-12-05'
const admin = SESSIONS['tok-admin'], t2 = SESSIONS['tok-t2'], t3 = SESSIONS['tok-t3'], dtp = SESSIONS['tok-dtp'], off = SESSIONS['tok-off']
let T: ReturnType<typeof makeMemDb>, h: any, svc: any
async function boot(today = TODAY) {
  const seed: any = baseSeed(); seed.sg_settings = [{ key: 'config', value: { rolloutStart: '2026-11-30', yearStart: '2026-06-15', yearEnd: '2027-03-31', termEnds: ['2027-01-31'], rotationGroups: 3, windowDays: 14, monthlyEnabled: true } }]
  T = makeMemDb(seed, { unique: SG_UNIQUE as any, appendOnly: ['sg_results'] })
  svc = createStudentGrowthService(T.db, { today: () => today }); h = svc.handlers
  await h.sgSeedLibrary([], admin)
}
beforeEach(async () => { await boot() })
const area = (code: string) => T.tables.sg_areas.find((a: any) => a.code === code)
const comp = (code: string) => T.tables.sg_competencies.find((c: any) => c.code === code)

describe('seeding + generation', () => {
  it('seeds the library once and only for Management', async () => {
    expect(T.tables.sg_competencies.length).toBeGreaterThan(40)
    expect((await h.sgSeedLibrary([], admin)).seeded).toBe(false)
    await expect(h.sgSeedLibrary([], t2)).rejects.toThrow(/Management only/)
  })
  it('generates baseline tasks for ACTIVE enrolments of the current year only, and is idempotent', async () => {
    const r1 = await h.sgGenerateTasks([], admin); expect(r1.tasksCreated).toBeGreaterThan(0)
    const n = T.tables.sg_tasks.length
    const r2 = await h.sgGenerateTasks([], admin); expect(r2.tasksCreated).toBe(0); expect(T.tables.sg_tasks.length).toBe(n)
    const nurseryStudents = new Set(T.tables.sg_tasks.filter((k: any) => k.class_code === 'Nursery').map((k: any) => k.student_uuid))
    expect(nurseryStudents.has(uuidOf(0, 3))).toBe(false)        // left on 2026-09-01
    expect(nurseryStudents.size).toBe(3)
    expect(T.tables.sg_cycles.filter((c: any) => c.kind === 'BASELINE').length).toBe(1)
  })
  it('does not generate anything before the configured rollout (no fabricated baseline for past months)', async () => {
    await boot('2026-11-20'); const r = await h.sgGenerateTasks([], admin)
    expect(r.tasksCreated).toBe(0); expect(T.tables.sg_cycles?.length || 0).toBe(0)
  })
  it('tasks only exist for grade-appropriate competencies', async () => {
    await h.sgGenerateTasks([], admin)
    const div = comp('MAT-DIV').id
    expect(T.tables.sg_tasks.some((k: any) => k.class_code === 'Nursery' && k.competency_id === div)).toBe(false)
    expect(T.tables.sg_tasks.some((k: any) => k.class_code === '5' && k.competency_id === div)).toBe(true)
  })
  it('teachers cannot trigger generation; cron entry requires the System identity', async () => {
    await expect(h.sgGenerateTasks([], t2)).rejects.toThrow(/Management only/)
    await expect(h.sgCronGenerate([], t2)).rejects.toThrow(/Not allowed/)
    expect((await h.sgCronGenerate([], { name: 'system-cron', role: 'System' })).tasksCreated).toBeGreaterThan(0)
  })
})

describe('assignment models', () => {
  beforeEach(async () => { await h.sgGenerateTasks([], admin) })
  it('without an assignment a teacher sees no task and cannot open the class', async () => {
    expect(await h.sgMyWork([], t2)).toEqual([])
    await expect(h.sgClassTasks(['Nursery', 'ENG'], t2)).rejects.toThrow(/no assessment responsibility/)
    expect((await h.sgWhoAmI([], t2)).canAssess).toBe(false)
  })
  it('Model A (distributed): each teacher sees only their own area', async () => {
    await h.sgSetAssignment([{ classCode: 'Nursery', areaCode: 'ENG', userId: 2 }], admin)
    await h.sgSetAssignment([{ classCode: 'Nursery', areaCode: 'MAT', userId: 3 }], admin)
    const a = await h.sgClassTasks(['Nursery', 'ENG'], t2); expect(a.competencies.every((c: any) => c.code.startsWith('ENG'))).toBe(true)
    await expect(h.sgClassTasks(['Nursery', 'MAT'], t2)).rejects.toThrow(/no assessment responsibility/)
    expect((await h.sgMyWork([], t3)).map((x: any) => x.areaCode)).toEqual(['MAT'])
  })
  it('Model B (single assessor): one teacher gets every area of the class', async () => {
    const r = await h.sgSetSingleAssessor([{ classCode: '5', userId: 2 }], admin); expect(r.areasAssigned).toBe(5)
    const w = await h.sgMyWork([], t2); expect(new Set(w.map((x: any) => x.areaCode)).size).toBe(5); expect(w.every((x: any) => x.classCode === '5')).toBe(true)
  })
  it('hybrid: a competency can be handed to a different teacher', async () => {
    await h.sgSetSingleAssessor([{ classCode: '5', userId: 2 }], admin)
    await h.sgSetAssignment([{ classCode: '5', areaCode: 'SPK', competencyId: comp('SPK-PRESENT').id, userId: 3 }], admin)
    const a = await h.sgClassTasks(['5', 'SPK'], t2), b = await h.sgClassTasks(['5', 'SPK'], t3)
    expect(a.competencies.map((c: any) => c.code)).not.toContain('SPK-PRESENT')
    expect(b.competencies.map((c: any) => c.code)).toEqual(['SPK-PRESENT'])
  })
  it('only active teachers can be assigned; DTP is rejected; unknown class/area rejected', async () => {
    await expect(h.sgSetAssignment([{ classCode: '5', areaCode: 'ENG', userId: 20 }], admin)).rejects.toThrow(/active teacher/)
    await expect(h.sgSetAssignment([{ classCode: '99', areaCode: 'ENG', userId: 2 }], admin)).rejects.toThrow(/Unknown class/)
    await expect(h.sgSetAssignment([{ classCode: '5', areaCode: 'XXX', userId: 2 }], admin)).rejects.toThrow(/Unknown development area/)
    await expect(h.sgSetAssignment([{ classCode: '5', areaCode: 'ENG', userId: 2 }], t2)).rejects.toThrow(/Management only/)
  })
  it('reassigning ENDS the old assignment (history kept) and moves access to the new teacher', async () => {
    await h.sgSetAssignment([{ classCode: '5', areaCode: 'ENG', userId: 2, validFrom: '2026-12-01' }], admin)
    await h.sgSetAssignment([{ classCode: '5', areaCode: 'ENG', userId: 3, validFrom: '2026-12-05' }], admin)
    const rows = T.tables.sg_assignments.filter((a: any) => a.class_code === '5' && a.area_code === 'ENG')
    expect(rows.length).toBe(2); expect(rows.find((a: any) => a.user_id === 2).valid_to).toBe('2026-12-04')
    expect((await h.sgMyWork([], t2)).length).toBe(0); expect((await h.sgMyWork([], t3)).length).toBe(1)
  })
  it('a user with the module switched off, or a DTP user, cannot assess even if assigned', async () => {
    await h.sgSetAssignment([{ classCode: '5', areaCode: 'ENG', userId: 4 }], admin)
    expect((await h.sgWhoAmI([], off)).canAssess).toBe(false)
    await expect(h.sgClassTasks(['5', 'ENG'], off)).rejects.toThrow(/no assessment responsibility/)
    expect((await h.sgWhoAmI([], dtp)).canAssess).toBe(false)
  })
})

describe('assessment entry', () => {
  let ui: any
  beforeEach(async () => {
    await h.sgGenerateTasks([], admin)
    await h.sgSetAssignment([{ classCode: '4', areaCode: 'ENG', userId: 2 }], admin)
    ui = await h.sgClassTasks(['4', 'ENG'], t2)
  })
  const entriesFor = (lvl: string) => ui.students.flatMap((s: any) => Object.values(s.cells).map((c: any) => ({ taskId: c.taskId, level: lvl })))
  it('bulk save records a result per student/competency with the assessor and date', async () => {
    const r = await h.sgSaveAssessments([{ entries: entriesFor('L2') }], t2)
    expect(r.saved).toBe(ui.students.length * ui.competencies.length)
    const x = T.tables.sg_results[0]; expect(x.assessor_name).toBe('Padmaja'); expect(x.assessed_on).toBe(TODAY); expect(x.level).toBe('L2')
    const again = await h.sgClassTasks(['4', 'ENG'], t2); expect(Object.values(again.students[0].cells).every((c: any) => c.status === 'DONE' && c.level === 'L2')).toBe(true)
  })
  it('absent students are marked ABSENT, never L1; untouched rows stay pending', async () => {
    const s0 = ui.students[0], cid = Object.keys(s0.cells)[0], s1 = ui.students[1]
    await h.sgSaveAssessments([{ entries: [{ taskId: s0.cells[cid].taskId, absent: true }, { taskId: s1.cells[cid].taskId, level: null }] }], t2)
    const task0 = T.tables.sg_tasks.find((k: any) => k.id === s0.cells[cid].taskId), task1 = T.tables.sg_tasks.find((k: any) => k.id === s1.cells[cid].taskId)
    expect(task0.status).toBe('ABSENT'); expect(task1.status).toBe('PENDING')
    expect(T.tables.sg_results.length).toBe(0)                          // no L1 was invented
  })
  it('correcting a level adds a NEW row that supersedes the old one; history is preserved', async () => {
    const c = ui.students[0].cells, id = (Object.values(c)[0] as any).taskId
    await h.sgSaveAssessments([{ entries: [{ taskId: id, level: 'L1', observation: 'first' }] }], t2)
    await h.sgSaveAssessments([{ entries: [{ taskId: id, level: 'L3' }] }], t2)
    const rows = T.tables.sg_results.filter((r: any) => r.task_id === id)
    expect(rows.map((r: any) => r.level)).toEqual(['L1', 'L3']); expect(rows[1].supersedes_id).toBe(rows[0].id)
    expect(rows[0].level).toBe('L1')                                    // original untouched
    const again = await h.sgClassTasks(['4', 'ENG'], t2); expect((Object.values(again.students[0].cells)[0] as any).level).toBe('L3')
  })
  it('result rows are append-only at the data layer', async () => {
    await h.sgSaveAssessments([{ entries: entriesFor('L3').slice(0, 1) }], t2)
    const r = await T.db.from('sg_results').update({ level: 'L4' }).eq('id', T.tables.sg_results[0].id)
    expect(r.error.message).toMatch(/append-only/)
  })
  it('rejects invalid levels and tasks outside the teacher\'s assignment (server-side)', async () => {
    const mine = (Object.values(ui.students[0].cells)[0] as any).taskId
    const other = T.tables.sg_tasks.find((k: any) => k.class_code === '4' && k.competency_id === comp('MAT-ADD').id).id
    const foreign = T.tables.sg_tasks.find((k: any) => k.class_code === '7').id
    const r = await h.sgSaveAssessments([{ entries: [{ taskId: mine, level: 'L9' }, { taskId: other, level: 'L3' }, { taskId: foreign, level: 'L3' }, { taskId: 999999, level: 'L3' }] }], t2)
    expect(r.saved).toBe(0); expect(r.skipped.map((s: any) => s.reason)).toEqual([expect.stringMatching(/L1, L2, L3 or L4/), 'Not assigned to you', 'Not assigned to you', 'Unknown task'])
    expect(T.tables.sg_results.length).toBe(0)
  })
  it('another teacher cannot save into my task', async () => {
    const id = (Object.values(ui.students[0].cells)[0] as any).taskId
    const r = await h.sgSaveAssessments([{ entries: [{ taskId: id, level: 'L4' }] }], t3)
    expect(r.saved).toBe(0); expect(r.skipped[0].reason).toBe('Not assigned to you')
  })
  it('a closed window blocks teachers but not Management', async () => {
    const id = (Object.values(ui.students[0].cells)[0] as any).taskId
    await boot('2026-12-05'); /* re-seed */ await h.sgGenerateTasks([], admin); await h.sgSetAssignment([{ classCode: '4', areaCode: 'ENG', userId: 2 }], admin)
    const ui2 = await h.sgClassTasks(['4', 'ENG'], t2), tid = (Object.values(ui2.students[0].cells)[0] as any).taskId
    const late = createStudentGrowthService(T.db, { today: () => '2027-02-20' }).handlers
    expect((await late.sgSaveAssessments([{ entries: [{ taskId: tid, level: 'L2' }] }], t2)).skipped[0].reason).toMatch(/closed/)
    expect((await late.sgSaveAssessments([{ entries: [{ taskId: tid, level: 'L2' }] }], admin)).saved).toBe(1)
    expect(id).toBeGreaterThan(0)
  })
  it('changing the assignment later does not alter past results', async () => {
    await h.sgSaveAssessments([{ entries: entriesFor('L2') }], t2)
    const before = JSON.stringify(T.tables.sg_results)
    await h.sgSetAssignment([{ classCode: '4', areaCode: 'ENG', userId: 3, validFrom: '2026-12-06' }], admin)
    expect(JSON.stringify(T.tables.sg_results)).toBe(before)
    expect(T.tables.sg_results.every((r: any) => r.assessor_name === 'Padmaja')).toBe(true)
  })
  it('writes are audited', async () => { await h.sgSaveAssessments([{ entries: entriesFor('L3').slice(0, 2) }], t2); expect(T.state.audits.some((a: any) => a.p_action === 'SAVE_ASSESSMENTS' && a.p_module === 'StudentGrowth')).toBe(true) })
})

describe('passport, overview and reports', () => {
  beforeEach(async () => {
    await h.sgGenerateTasks([], admin); await h.sgSetSingleAssessor([{ classCode: '4', userId: 2 }], admin)
    const ui = await h.sgClassTasks(['4', 'ENG'], t2)
    const entries = ui.students.flatMap((s: any, i: number) => Object.values(s.cells).map((c: any) => ({ taskId: c.taskId, level: i === 0 ? 'L1' : 'L3' })))
    await h.sgSaveAssessments([{ entries }], t2)
  })
  it('a teacher opens only students of classes they assess; Management opens anyone', async () => {
    const own = await h.sgStudentPassport([uuidOf(6, 0)], t2); expect(own.student.classCode).toBe('4')
    await expect(h.sgStudentPassport([uuidOf(9, 0)], t2)).rejects.toThrow(/only open students of classes you assess/)
    await expect(h.sgStudentPassport([uuidOf(6, 0)], t3)).rejects.toThrow(/only open students of classes you assess/)
    expect((await h.sgStudentPassport([uuidOf(9, 0)], admin)).student.classCode).toBe('7')
  })
  it('passport distinguishes Assessed / Pending / Not assessed and never turns missing data into L1', async () => {
    const p = await h.sgStudentPassport([uuidOf(6, 1)], admin)
    const eng = p.competencies.find((c: any) => c.code === 'ENG-WORD'), mat = p.competencies.find((c: any) => c.code === 'MAT-ADD')
    expect(eng.current).toBe('L3'); expect(eng.taskStatus).toBe('ASSESSED')
    expect(mat.current).toBeNull(); expect(mat.taskStatus).toBe('PENDING')
    expect(p.classIncharge).toBe('Ramya')
  })
  it('overview: completion, distribution, support, coverage; filters work; non-admins are refused', async () => {
    const o = await h.sgOverview([{ classCode: '4' }], admin)
    expect(o.completionByClass.length).toBe(1); expect(o.completionOverall.done).toBeGreaterThan(0); expect(o.completionOverall.pending).toBeGreaterThan(0)
    expect(o.areas.find((a: any) => a.area === 'ENG').distribution.L3).toBeGreaterThan(0)
    expect(o.support.students).toBe(1)                                   // the one L1 student
    expect(o.coverage.enrolledStudents).toBe(4); expect(o.coverage.studentsWithAnyAssessment).toBe(4)
    expect(o.note).toMatch(/not ranked/)
    const f = await h.sgOverview([{ classCode: '4', areaCode: 'MAT' }], admin); expect(f.completionOverall.done).toBe(0)
    await expect(h.sgOverview([{}], t2)).rejects.toThrow(/Management only/)
    expect(o.teachers.map((t: any) => t.name)).toEqual(['Padmaja'])
    const list = await h.sgSupportList([{ classCode: '4' }], admin); expect(list.length).toBe(1); expect(list[0].items[0].reason).toMatch(/L1/)
  })
  it('report data lists active students only, with remarks; log and remarks are Management-only', async () => {
    await h.sgSaveRemark([{ studentUuid: uuidOf(6, 1), teacherRemark: 'Reads well', principalRemark: 'Keep going' }], admin)
    const d = await h.sgReportData(['4'], admin); expect(d.students.length).toBe(4)
    expect(d.students.find((s: any) => s.student.uuid === uuidOf(6, 1)).remarks.teacher).toBe('Reads well')
    const n = await h.sgReportData(['Nursery'], admin); expect(n.students.length).toBe(3)      // the departed Nursery student is excluded
    await expect(h.sgReportData(['4'], t2)).rejects.toThrow(/Management only/)
    await expect(h.sgSaveRemark([{ studentUuid: uuidOf(6, 1) }], t2)).rejects.toThrow(/Management only/)
    expect((await h.sgLogReports([{ classCode: '4', items: [{ studentUuid: uuidOf(6, 1), sha256: 'ab' }] }], admin)).logged).toBe(1)
  })
  it('regression is flagged for review, not treated as failure', async () => {
    // second assessment lowers one student's level in a later monthly-style cycle: emulate with a TERM cycle result
    const first = T.tables.sg_results.find((r: any) => r.student_uuid === uuidOf(6, 1))
    const cy = { id: 777, academic_year: YEAR, kind: 'MONTHLY', period_key: '2027-01', label: 'm', opens_on: '2026-12-01', closes_on: '2026-12-31', rotation_index: 0 }
    T.tables.sg_cycles.push(cy)
    const task = { id: 8888, cycle_id: 777, academic_year: YEAR, student_uuid: first.student_uuid, class_code: '4', competency_id: first.competency_id, status: 'PENDING' }
    T.tables.sg_tasks.push(task)
    await h.sgSaveAssessments([{ entries: [{ taskId: 8888, level: 'L2' }] }], admin)
    const p = await h.sgStudentPassport([uuidOf(6, 1)], admin); const c = p.competencies.find((x: any) => x.id === first.competency_id)
    expect(c.trend).toBe('REGRESSED'); expect(c.regressed).toBe(true); expect(c.support.flag).toBe(true)
  })
})
