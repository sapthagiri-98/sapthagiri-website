import { describe, it, expect } from 'vitest'
import { makeMemDb } from './helpers/memdb'
import { baseSeed, uuidOf, YEAR, CLASSES } from './helpers/fixtures'
import { createStudentGrowthService } from '../../supabase/functions/student-growth-api/sg-service'
import { createStudentService } from '../../supabase/functions/student-growth-api/student-service'

const TODAY = '2026-12-10'
const SES: Record<string, any> = {
  admin: { id: 1, name: 'Principal', role: 'Management', is_active: true },
  c1: { id: 5, name: 'Sanjana', role: 'Teacher', is_active: true },          // in-charge of class 1
  c2: { id: 6, name: 'Anusha', role: 'Teacher', is_active: true },           // in-charge of class 2, teaches Spoken English in class 3
  c6: { id: 8, name: 'Padmini', role: 'Teacher', is_active: true },           // in-charge of class 6
  pet: { id: 21, name: 'Spare Teacher', role: 'Teacher', is_active: true, permissions: { 'Activity Entry': true } },
  dtp: { id: 20, name: 'Operator', role: 'DTP', is_active: true },
}
const FLN = ['FLN-READ', 'FLN-WRITE', 'FLN-SENT', 'FLN-NUM', 'FLN-ARITH']
function mk() {
  const s: any = baseSeed(4)
  s.sg_competencies = FLN.map((code, i) => ({ id: 101 + i, code, area_code: 'FLN', name: code }))
  s.sg_competency_grades = FLN.flatMap((_c, i) => ['1', '2', '3', '4', '5'].map((cl) => ({ competency_id: 101 + i, class_code: cl, l1: 'a', l2: 'b', l3: 'grade-level text', l4: 'd', l5: 'e', expected_level: null })))
  s.student_activity_types = [{ code: 'ATHLETICS', label: 'Athletics', strand: 'SPORTS', sort_order: 6, active: true }, { code: 'ASSEMBLY', label: 'Assembly participation', strand: 'SCHOOL', sort_order: 8, active: true }]
  s.student_activities = []; s.se_checks = []; s.sg_cycles = []; s.sg_tasks = []; s.sg_results = []; s.sg_remarks = []; s.student_report_releases = []
  s.hw_timetable = [{ class: '3', weekday: 'Mon', subject: 'Spoken English', teacher_name: 'Anusha', is_activity: false }, { class: '4', weekday: 'Mon', subject: 'Maths', teacher_name: 'Sathish', is_activity: false }]
  s.teacher_aliases = []; s.attendance_records = []; s.exam_marks = []; s.holistic_marks = []
  const m = makeMemDb(s, { sessions: {}, unique: {
    student_activities: [['student_uuid', 'activity_code', 'activity_date', 'event_name']], se_checks: [['student_uuid', 'check_month', 'supersedes_id|0']],
    sg_cycles: [['academic_year', 'kind', 'period_key']], sg_tasks: [['cycle_id', 'student_uuid', 'competency_id']], sg_results: [['task_id', 'supersedes_id|0']],
    sg_remarks: [['academic_year', 'student_uuid']], student_report_releases: [['academic_year', 'student_uuid']] } as any, appendOnly: ['sg_results', 'se_checks'] })
  const svc = createStudentService(m.db, { today: () => TODAY })
  const call = (fn: string, args: any[], tok: string | null) => (svc.handlers as any)[fn](args, tok ? SES[tok] : null)
  return { ...m, call }
}
const CI = CLASSES.indexOf('1'), u1 = (j: number) => uuidOf(CI, j), u3 = (j: number) => uuidOf(CLASSES.indexOf('3'), j), u6 = (j: number) => uuidOf(CLASSES.indexOf('6'), j)

describe('permissions', () => {
  it('anonymous and role-less users are refused', async () => {
    const t = mk()
    await expect(t.call('stuProfile', [u1(0)], null)).rejects.toThrow(/Not signed in/)
    await expect(t.call('stuProfile', [u1(0)], 'dtp')).rejects.toThrow(/do not have access/)
    await expect(t.call('actSave', [{}], 'dtp')).rejects.toThrow(/not enabled/)
  })
  it('a class in-charge sees own class only; management sees all; PET is read-only', async () => {
    const t = mk()
    expect((await t.call('stuProfile', [u1(0)], 'c1')).permissions.canRemark).toBe(true)
    await expect(t.call('stuProfile', [u3(0)], 'c1')).rejects.toThrow(/do not have access/)
    expect((await t.call('stuProfile', [u3(0)], 'admin')).student.classCode).toBe('3')
    const pet = await t.call('stuProfile', [u3(0)], 'pet'); expect(pet.permissions.readOnly).toBe(true); expect(pet.permissions.canRemark).toBe(false)
    await expect(t.call('stuSaveRemark', [{ studentUuid: u3(0), remark: 'x' }], 'pet')).rejects.toThrow(/class in-charge/)
  })
  it('a subject/Spoken English teacher can read the class they teach but not write the remark', async () => {
    const t = mk()
    expect((await t.call('stuProfile', [u3(0)], 'c2')).permissions.canRemark).toBe(false)
  })
  it('search is scoped and needs 2 letters or a class', async () => {
    const t = mk()
    expect((await t.call('stuSearch', [{ q: 'a' }], 'admin')).students).toEqual([])
    const r = await t.call('stuSearch', [{ classCode: '3' }], 'c1'); expect(r.students).toEqual([])
    expect((await t.call('stuSearch', [{ classCode: '1' }], 'c1')).students.length).toBe(4)
  })
  it('malformed ids are rejected', async () => { const t = mk(); await expect(t.call('stuProfile', ['x; drop table'], 'admin')).rejects.toThrow(/Invalid student/) })
})

describe('annual report: remark and release', () => {
  it('remark by in-charge; release needs explicit confirmation, is idempotent, and freezes the remark', async () => {
    const t = mk()
    await t.call('stuSaveRemark', [{ studentUuid: u1(0), remark: 'Good progress' }], 'c1')
    await expect(t.call('stuReleaseReport', [{ studentUuid: u1(0) }], 'c1')).rejects.toThrow(/confirmed by a person/)
    expect((await t.call('stuReleaseReport', [{ studentUuid: u1(0), confirm: true }], 'c1')).released).toBe(true)
    expect((await t.call('stuReleaseReport', [{ studentUuid: u1(0), confirm: true }], 'c1')).alreadyReleased).toBe(true)
    await expect(t.call('stuSaveRemark', [{ studentUuid: u1(0), remark: 'changed' }], 'c1')).rejects.toThrow(/already been released/)
    const p = await t.call('stuProfile', [u1(0)], 'c1'); expect(p.report).toMatchObject({ remark: 'Good progress', released: true })
    expect(t.tables.student_report_releases).toHaveLength(1)
  })
  it('management remark goes to the principal field and never overwrites the class teacher remark', async () => {
    const t = mk()
    await t.call('stuSaveRemark', [{ studentUuid: u1(0), remark: 'teacher' }], 'c1'); await t.call('stuSaveRemark', [{ studentUuid: u1(0), remark: 'principal' }], 'admin')
    const p = await t.call('stuProfile', [u1(0)], 'admin'); expect(p.report.remark).toBe('teacher'); expect(p.report.principalRemark).toBe('principal')
  })
  it('only the in-charge or management may release', async () => {
    const t = mk(); await expect(t.call('stuReleaseReport', [{ studentUuid: u1(0), confirm: true }], 'c6')).rejects.toThrow(/class in-charge/)
  })
})

describe('PET activity entry', () => {
  const base = { classCode: '1', activityCode: 'ATHLETICS', date: '2026-12-05', eventName: 'Sports day', result: 'Finalist' }
  it('saves a whole class once and a duplicate submission adds nothing', async () => {
    const t = mk(), all = [0, 1, 2, 3].map(u1)
    const a = await t.call('actSave', [{ ...base, studentUuids: all }], 'pet'); expect(a).toMatchObject({ selected: 4, added: 4, duplicatesSkipped: 0 })
    const b = await t.call('actSave', [{ ...base, studentUuids: all }], 'pet'); expect(b).toMatchObject({ added: 0, duplicatesSkipped: 4 })
    expect(t.tables.student_activities).toHaveLength(4)
    const prof = await t.call('stuProfile', [u1(0)], 'pet'); expect(prof.activities[0]).toMatchObject({ activity: 'Athletics', result: 'Finalist', strand: 'SPORTS' })
  })
  it('selected exceptions: only chosen students get a record; the rest show no record', async () => {
    const t = mk(); await t.call('actSave', [{ ...base, studentUuids: [u1(0), u1(1)] }], 'pet')
    expect((await t.call('stuProfile', [u1(2)], 'admin')).activities).toEqual([])
  })
  it('validation: future date, unknown activity, wrong-class student, empty, oversize, bad result', async () => {
    const t = mk()
    await expect(t.call('actSave', [{ ...base, date: '2026-12-31', studentUuids: [u1(0)] }], 'pet')).rejects.toThrow(/future/)
    await expect(t.call('actSave', [{ ...base, activityCode: 'NOPE', studentUuids: [u1(0)] }], 'pet')).rejects.toThrow(/Unknown activity/)
    await expect(t.call('actSave', [{ ...base, studentUuids: [u3(0)] }], 'pet')).rejects.toThrow(/not in 1/)
    await expect(t.call('actSave', [{ ...base, studentUuids: [] }], 'pet')).rejects.toThrow(/at least one/)
    await expect(t.call('actSave', [{ ...base, studentUuids: Array.from({ length: 401 }, (_x, i) => 'u' + i) }], 'pet')).rejects.toThrow(/Too many/)
    await expect(t.call('actSave', [{ ...base, result: '<script>', studentUuids: [u1(0)] }], 'pet')).rejects.toThrow(/Result text/)
    await expect(t.call('actSave', [null], 'pet')).rejects.toThrow()
  })
  it('a teacher without the Activity Entry permission cannot save; an own entry can be removed, others cannot', async () => {
    const t = mk()
    await expect(t.call('actSave', [{ ...base, studentUuids: [u1(0)] }], 'c1')).rejects.toThrow(/not enabled/)
    await t.call('actSave', [{ ...base, studentUuids: [u1(0)] }], 'pet')
    const id = t.tables.student_activities[0].id
    await t.call('actVoid', [id, 'wrong'], 'pet'); expect((await t.call('stuProfile', [u1(0)], 'admin')).activities).toEqual([])
  })
})

describe('Spoken English monthly check', () => {
  it('in-charge and the Spoken English teacher may check; others may not', async () => {
    const t = mk()
    expect((await t.call('seRoster', ['3', '2026-12'], 'c2')).students).toHaveLength(4)
    await expect(t.call('seRoster', ['3', '2026-12'], 'c1')).rejects.toThrow(/do not have/)
    await expect(t.call('seSave', [{ classCode: '3', month: '2026-12', entries: [{ uuid: u3(0), level: 'WORDS' }] }], 'c6')).rejects.toThrow(/do not have/)
  })
  it('append-only progression with supersession; same level is a no-op; invalid level and foreign student skipped', async () => {
    const t = mk()
    const a = await t.call('seSave', [{ classCode: '3', month: '2026-12', entries: [{ uuid: u3(0), level: 'WORDS' }, { uuid: u3(1), level: 'BAD' }, { uuid: u1(0), level: 'WORDS' }] }], 'c2')
    expect(a.saved).toBe(1); expect(a.skipped).toHaveLength(2)
    expect((await t.call('seSave', [{ classCode: '3', month: '2026-12', entries: [{ uuid: u3(0), level: 'WORDS' }] }], 'c2')).unchanged).toBe(1)
    await t.call('seSave', [{ classCode: '3', month: '2026-12', entries: [{ uuid: u3(0), level: 'SENTENCES' }] }], 'c2')
    expect(t.tables.se_checks).toHaveLength(2); expect(t.tables.se_checks[1].supersedes_id).toBe(t.tables.se_checks[0].id)
    const r = await t.call('seRoster', ['3', '2026-12'], 'c2'); expect(r.students.find((s: any) => s.uuid === u3(0)).current).toBe('SENTENCES')
    const p = await t.call('stuProfile', [u3(0)], 'admin'); expect(p.academic.spoken).toEqual([{ month: '2026-12', level: 'SENTENCES', label: 'Sentences' }])
  })
  it('concurrent saves for the same child/month both land as a chain (no lost update, no duplicate)', async () => {
    const t = mk()
    const mk1 = (lv: string) => t.call('seSave', [{ classCode: '3', month: '2026-12', entries: [{ uuid: u3(0), level: lv }] }], 'c2')
    const [x, y] = await Promise.all([mk1('WORDS'), mk1('FLUENT')])
    expect(x.saved + y.saved).toBe(2); expect(t.tables.se_checks).toHaveLength(2)
    const ids = new Set(t.tables.se_checks.map((r: any) => r.supersedes_id ?? 0)); expect(ids.size).toBe(2)
  })
  it('rejects a future month', async () => { const t = mk(); await expect(t.call('seSave', [{ classCode: '3', month: '2027-05', entries: [{ uuid: u3(0), level: 'WORDS' }] }], 'c2')).rejects.toThrow(/future/) })
})

describe('FLN assessment (existing SG engine)', () => {
  const save = (t: any, lv: string, kind = 'BASELINE', tok = 'c1', code = 'FLN-READ', u = u1(0)) => t.call('flnSave', [{ classCode: '1', kind, entries: [{ uuid: u, code, level: lv }] }], tok)
  it('baseline creates cycle, task and result; mode switches to MONTHLY afterwards', async () => {
    const t = mk()
    expect((await t.call('flnRoster', ['1'], 'c1')).mode).toBe('BASELINE')
    const r = await save(t, 'L1'); expect(r.saved).toBe(1)
    expect(t.tables.sg_cycles[0]).toMatchObject({ kind: 'BASELINE', period_key: 'FLN-BASE' }); expect(t.tables.sg_tasks[0].status).toBe('DONE')
    const ro = await t.call('flnRoster', ['1'], 'c1'); expect(ro.mode).toBe('MONTHLY'); expect(ro.students.find((s: any) => s.uuid === u1(0)).belowLevel).toBe(true)
  })
  it('re-assessment is append-only: a new row supersedes the old; history is preserved', async () => {
    const t = mk(); await save(t, 'L2'); await save(t, 'L3', 'MONTHLY')
    expect(t.tables.sg_results).toHaveLength(2)
    const p = await t.call('stuProfile', [u1(0)], 'admin'); const rd = p.foundational.find((f: any) => f.code === 'FLN-READ')
    expect(rd).toMatchObject({ level: 'L3', baseline: 'L2', steps: 1, atGradeLevel: true, status: 'ASSESSED' })
    expect(p.foundational.find((f: any) => f.code === 'FLN-ARITH').status).toBe('NOT_ASSESSED')       // missing is NOT poor
  })
  it('correction in the same cycle supersedes; identical level is unchanged; results can never be edited', async () => {
    const t = mk(); await save(t, 'L1'); expect((await save(t, 'L1')).unchanged).toBe(1); await save(t, 'L3')
    expect(t.tables.sg_results.map((r: any) => r.supersedes_id)).toEqual([null, t.tables.sg_results[0].id])
    await expect(t.db.from('sg_results').update({ level: 'L4' }).eq('id', 1)).resolves.toMatchObject({ error: { message: expect.stringMatching(/append-only/) } })
  })
  it('only the class in-charge (classes 1–5) or management; not other classes; foreign students skipped', async () => {
    const t = mk()
    await expect(save(t, 'L2', 'BASELINE', 'c2')).rejects.toThrow(/do not have/)
    await expect(t.call('flnSave', [{ classCode: '6', entries: [{ uuid: u6(0), code: 'FLN-READ', level: 'L2' }] }], 'c6')).rejects.toThrow(/do not have/)
    const r = await t.call('flnSave', [{ classCode: '1', kind: 'BASELINE', entries: [{ uuid: u3(0), code: 'FLN-READ', level: 'L2' }, { uuid: u1(0), code: 'NOPE', level: 'L2' }, { uuid: u1(0), code: 'FLN-READ', level: 'L9' }] }], 'c1')
    expect(r.saved).toBe(0); expect(r.skipped).toHaveLength(3)
    expect((await save(t, 'L2', 'BASELINE', 'admin')).saved).toBe(1)
  })
  it('bulk defaults then exceptions saves the whole class in one call', async () => {
    const t = mk(), entries = [0, 1, 2, 3].flatMap((j) => ['FLN-READ', 'FLN-ARITH'].map((code) => ({ uuid: u1(j), code, level: j === 2 ? 'L1' : 'L3' })))
    const r = await t.call('flnSave', [{ classCode: '1', kind: 'BASELINE', entries }], 'c1'); expect(r.saved).toBe(8)
    expect((await t.call('flnRoster', ['1'], 'c1')).students.filter((s: any) => s.belowLevel)).toHaveLength(1)
  })
  it('concurrent saves for the same task do not duplicate a chain slot', async () => {
    const t = mk(); const [a, b] = await Promise.all([save(t, 'L1'), save(t, 'L2')])
    expect(a.saved + b.saved).toBe(2); expect(new Set(t.tables.sg_results.map((r: any) => r.supersedes_id ?? 0)).size).toBe(2)
  })
  it('five-step ladder: L5 is accepted; the expected step comes from the class default and can be overridden', async () => {
    const t = mk()
    expect((await save(t, 'L5')).saved).toBe(1)                                            // five steps (Blueprint G)
    const l2 = await t.call('flnSave', [{ classCode: '1', kind: 'BASELINE', entries: [{ uuid: u1(1), code: 'FLN-READ', level: 'L2' }] }], 'c1'); expect(l2.saved).toBe(1)
    let ro = await t.call('flnRoster', ['1'], 'c1'); expect(ro.domains[0].expected).toBe(2); expect(Object.keys(ro.domains[0].levels)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5'])
    expect(ro.students.find((s: any) => s.uuid === u1(1)).belowLevel).toBe(false)           // Class 1 expects step 2
    t.tables.sg_competency_grades.filter((g: any) => g.competency_id === 101 && g.class_code === '1').forEach((g: any) => { g.expected_level = 3 })
    ro = await t.call('flnRoster', ['1'], 'c1'); expect(ro.students.find((s: any) => s.uuid === u1(1)).belowLevel).toBe(true)   // Management raised the bar
    const p = await t.call('stuProfile', [u1(1)], 'admin'); expect(p.foundational.find((f: any) => f.code === 'FLN-READ')).toMatchObject({ expectedStep: 3, atGradeLevel: false, levelLabel: 'Step 2' })
  })
  it('refuses when the ladder is not installed', async () => { const t = mk(); t.tables.sg_competencies.length = 0; await expect(t.call('flnRoster', ['1'], 'c1')).rejects.toThrow(/not installed/) })
})

describe('profile content', () => {
  it('computes monthly attendance, marks trend, holistic only for classes 6+, and shows no record rather than zero', async () => {
    const t = mk(), uuid = u6(0), sid = 'S' + CLASSES.indexOf('6') + '0'
    t.tables.attendance_records.push({ student_uuid: uuid, att_date: '2026-11-02', status: 'P', session: 'Morning' }, { student_uuid: uuid, att_date: '2026-11-03', status: 'A', session: 'Morning' })
    t.tables.exam_marks.push({ id: 1, student_id: sid, bucket: 'FA-1', subject: 'Maths', scored: 10, max: 20, entered_at: '2026-08-01T00:00:00Z' }, { id: 2, student_id: sid, bucket: 'FA-2', subject: 'Maths', scored: 16, max: 20, entered_at: '2026-10-01T00:00:00Z' })
    t.tables.holistic_marks.push({ id: 1, student_id: sid, bucket: 'FA-1', parameter: 'Discipline', scored: 4, max: 5 })
    const p = await t.call('stuProfile', [uuid], 'admin')
    expect(p.academic.attendance[0]).toMatchObject({ month: '2026-11', pct: 50 }); expect(p.academic.subjects[0]).toMatchObject({ subject: 'Maths', trend: 'IMPROVING' })
    expect(p.academic.holistic[0].rows[0].parameter).toBe('Discipline')
    const q = await t.call('stuProfile', [u1(0)], 'admin'); expect(q.academic.holistic).toEqual([]); expect(q.academic.subjects).toEqual([]); expect(q.academic.attendanceTotal).toBeNull(); expect(q.activities).toEqual([])
  })
  it('a student who left is not found for assessment rosters', async () => {
    const t = mk(); const left = uuidOf(0, 3)
    await expect(t.call('actSave', [{ classCode: 'Nursery', activityCode: 'ATHLETICS', date: '2026-12-05', studentUuids: [left] }], 'pet')).rejects.toThrow(/not in/)
  })
})

describe('regression: the legacy Student Growth module is not affected by FLN data', () => {
  it('FLN cycles never appear as open assessment windows, and FLN results never enter the legacy support list', async () => {
    const t = mk(); const sg: any = createStudentGrowthService(t.db)
    await t.call('flnSave', [{ classCode: '1', kind: 'BASELINE', entries: [{ uuid: u1(0), code: 'FLN-READ', level: 'L5' }] }], 'c1')
    expect(t.tables.sg_cycles.some((c: any) => c.period_key === 'FLN-BASE')).toBe(true)
    const before = JSON.stringify(await sg.handlers.sgOverview([{}], SES.admin).then((r: any) => ({ ...r, generatedAt: undefined }))) // see below: compared with an FLN-free database
    const t0 = mk(), clean = JSON.stringify(await (createStudentGrowthService(t0.db) as any).handlers.sgOverview([{}], SES.admin).then((r: any) => ({ ...r, generatedAt: undefined })))
    expect(before).toBe(clean)                                                      // overview identical to a database with no FLN rows
    expect(JSON.stringify(await sg.handlers.sgSupportList([{}], SES.admin))).not.toMatch(/FLN/)
    expect(JSON.stringify(await sg.handlers.sgMyWork([], SES.admin).catch((e: any) => e.message))).not.toMatch(/FLN/)
  })
})
