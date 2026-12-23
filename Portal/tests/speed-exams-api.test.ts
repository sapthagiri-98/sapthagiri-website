// @vitest-environment node
// getTeacherExamsHome (one call) must give exactly the same answers as the separate calls it replaces. Synthetic data only.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { transformSync } from 'esbuild'
import { makeMemDb } from './helpers/memdb'

/* ---- exams-api: one call must say exactly what opening every mark sheet says ---- */
function examsApi(db: any) {
  let h: any
  const src = fs.readFileSync(path.resolve(__dirname, '../../supabase/functions/exams-api/index.ts'), 'utf8').replace(/^import .*$/m, '')
  new Function('createClient', 'Deno', transformSync(src, { loader: 'ts' }).code)(() => db, { env: { get: () => 'x' }, serve: (f: any) => { h = f } })
  return async (fn: string, args: any[]) => { const r = JSON.parse(await (await h(new Request('http://x', { method: 'POST', headers: { 'x-session-token': 't' }, body: JSON.stringify({ fn, args }) }))).text()); if (!r.ok) throw new Error(r.error); return r.data }
}
function withFilters(db: any, count: { n: number }) {
  // adds ilike / or / not to the shared in-memory database, and counts the reads
  const like = (v: any, p: string) => v != null && new RegExp('^' + p.replace(/%/g, '.*') + '$', 'i').test(String(v))
  return { rpc: db.rpc, from: (t: string) => { count.n++; const q = db.from(t)
    q.ilike = (k: string, p: string) => { q.f.push((r: any) => like(r[k], p)); return q }
    q.not = (k: string) => { q.f.push((r: any) => r[k] != null); return q }
    q.or = (s: string) => { const parts = s.split(',').map((x) => /^(\w+)\.ilike\.(.*)$/.exec(x)!).map((m) => [m[1], m[2].replace(/"/g, '')]); q.f.push((r: any) => parts.some(([k, p]) => like(r[k], p))); return q }
    return q } }
}
describe('exams-api getTeacherExamsHome', () => {
  const plan = (id: number, cls: string, exam_name: string, subject: string, exam_date: string, max_marks: any = 20) => ({ id, class: cls, exam_name, subject, exam_date, max_marks, syllabus: null, day: null })
  const mark = (id: number, cls: string, student_id: string, bucket: string, component: string, subject: string, scored: any, absent = false) => ({ id, class: cls, student_id, bucket, component, subject, scored, absent })
  const seed = () => ({
    users: [{ id: 1, name: 'Asha' }], teacher_aliases: [], system_settings: [{ key: 'CurrentYear', value: '2026-27' }], holistic_parameters: [],
    hw_timetable: [{ id: 1, class: '8', subject: 'Mathematics', teacher_name: 'Asha', is_activity: false }, { id: 2, class: '3', subject: 'Maths', teacher_name: 'Asha', is_activity: false }, { id: 3, class: '9', subject: 'Maths', teacher_name: 'Ravi', is_activity: false }],
    exam_plan: [plan(1, '8', 'Class Test 1', 'Maths', '2020-01-05'), plan(2, '8', 'SA-1', 'Maths', '2020-02-05', 80), plan(3, '8', 'Mid Term Examination', 'Maths', '2020-03-05', 50), plan(4, '3', 'Formative Assessment 1', 'Maths', '2020-01-05'), plan(5, '3', 'Formative Assessment 2', 'Maths', '2020-04-05'), plan(6, '8', 'SA-2', 'Maths', '2999-01-01', 80), plan(7, '9', 'SA-1', 'Maths', '2020-01-01', 80)],
    exam_locks: [{ class: '3', bucket: 'FA-2', locked: true }, { class: '8', bucket: 'FA-1', locked: false }],
    student_enrollments: [{ student_uuid: 'a', class: '8', academic_year: '2026-27', leaving_date: null, roll_number: 1 }, { student_uuid: 'b', class: '3', academic_year: '2026-27', leaving_date: null, roll_number: 1 }, { student_uuid: 'left', class: '8', academic_year: '2026-27', leaving_date: '2026-08-01', roll_number: 2 }],
    students: [{ student_uuid: 'a', student_id: 'A1', name: 'A' }, { student_uuid: 'b', student_id: 'B1', name: 'B' }, { student_uuid: 'left', student_id: 'L1', name: 'L' }],
    exam_marks: [mark(1, '8', 'A1', 'FA-1', 'CT-1', 'Mathematics', 12), mark(2, '8', 'A1', 'FA-1', 'CT-2', 'Maths', null), mark(3, '8', 'L1', 'FA-1', 'UT', 'Maths', 20), mark(4, '8', 'A1', 'SA-1', 'SA', 'Maths', null, true), mark(5, '3', 'B1', 'FA-1', 'DIRECT', 'Maths', 0)],
  })
  it('matches every single mark sheet: real mark, zero, absent, blank placeholder, student who left', async () => {
    const count = { n: 0 }, m = makeMemDb(seed(), { sessions: { t: { name: 'Asha', role: 'Teacher' } } }), call = examsApi(withFilters(m.db, count))
    const home = await call('getTeacherExamsHome', ['Asha', '2020-01']), used = count.n
    expect(home.marksStatus).toEqual({ '8|Maths|MT|MT': false, '8|Maths|FA-1|CT-1': true, '8|Maths|FA-1|CT-2': false, '8|Maths|FA-1|UT': false, '8|Maths|FA-1|HA': false, '8|Maths|SA-1|SA': true, '3|Maths|FA-1|DIRECT': true })
    for (const [k, v] of Object.entries(home.marksStatus)) { const g = await call('marksGetGrid', k.split('|')); expect([k, g.rows.some((r: any) => r.absent || (r.scored !== '' && r.scored != null))]).toEqual([k, v]) }
    expect(home.assigned).toEqual(await call('getTeacherAssignedExamsForSyllabus', ['Asha'])); expect(home.upcoming).toEqual(await call('getTeacherUpcomingExamsSummary', ['Asha']))
    expect(home.calendar).toEqual(await call('getTeacherExamCalendarPayload', ['Asha', '2020-01'])); expect(home.marksOptions).toEqual(await call('marksGetTeacherExamOptions', ['Asha']))
    expect(home.assigned.some((e: any) => e.grade === '9')).toBe(false) // another teacher's class never appears
    expect(used).toBeLessThanOrEqual(11); expect(m.state.writes).toEqual([])
  })
  it('refuses without a login', async () => { const call = examsApi(makeMemDb(seed(), { sessions: {} }).db); await expect(call('getTeacherExamsHome', ['Asha', ''])).rejects.toThrow(/Not signed in/) })
})

