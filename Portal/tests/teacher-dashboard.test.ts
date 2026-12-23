// Teacher home dashboard: pure rules + the mounted page, over SYNTHETIC data only (no network, no writes).
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { homeHandle, teacherHandle, classAttendanceSummary, syllabusReport } from '../../scripts/home-synthetic.ts'

const root = path.resolve(__dirname, '..')
const w: any = window
const load = (f: string) => new Function('window', 'document', fs.readFileSync(path.join(root, f), 'utf8'))(w, document)
load('home-dashboard-logic.js'); load('followup-presentation.js'); load('teacher-dashboard-logic.js')
const TL = w.TeacherLogic
const min = (h: number, m = 0) => h * 60 + m

describe('teacher logic', () => {
  const sum = classAttendanceSummary('2026-12-17', true)
  it('names: honorifics are stripped like the other modules do', () => { expect(TL.cleanName('MRS. Padmaja')).toBe('Padmaja'); expect(TL.cleanName('Ravi Kumar SIR')).toBe('Ravi Kumar') })
  it('my class: morning marked/pending and afternoon not started are told apart by the clock', () => {
    const a = TL.classAttendance(sum, '3', { perClass: {} }, min(11), true)           // class 3: morning pending, afternoon pending (synthetic)
    expect(a.morning.state).toBe('pending'); expect(a.afternoon.state).toBe('later'); expect(a.pending).toBe(1)
    expect(TL.classAttendance(sum, '3', { perClass: {} }, min(14), true).pending).toBe(2)
    expect(TL.classAttendance(sum, 'Nursery', { perClass: {} }, min(11), true).morning.state).toBe('done')
  })
  it('holiday and Sunday are never "pending"', () => {
    const h = { perClass: { '3': { blocksMorning: true, blocksAfternoon: true, reason: 'TOUR' } } }
    const a = TL.classAttendance(sum, '3', h, min(14), true); expect(a.morning).toMatchObject({ state: 'holiday', reason: 'TOUR' }); expect(a.pending).toBe(0)
    expect(TL.classAttendance(sum, '3', { perClass: {} }, min(14), false).morning.state).toBe('closed')
  })
  it('a Primary-only holiday does not hide a High School class', () => {
    const h = { perClass: { ALL: undefined, '3': { blocksMorning: true, blocksAfternoon: true, reason: 'TOUR' } } }
    expect(TL.classAttendance(sum, '8', h, min(14), true).morning.state).toBe('pending')
  })
  it('teachers without a class see only their campus’s unmarked classes', () => {
    const l = TL.campusAttendance(sum, 'High School', { perClass: {} }, min(14), true)
    expect(l.every((x: any) => ['6', '7', '8', '9', '10'].includes(x.className))).toBe(true); expect(l.find((x: any) => x.className === '8').sessions).toEqual(['Morning', 'Afternoon'])
    expect(TL.campusAttendance(sum, 'High School', { perClass: {} }, min(8), true)).toEqual([])
    expect(TL.normCampus('Primary School')).toBe('Primary'); expect(TL.normCampus('High')).toBe('High School'); expect(TL.normCampus('')).toBe('')
  })
  it('fee calls: overdue first, then due today, then the rest; counts per group', () => {
    const FP = w.FollowupPresentation, t = '2026-12-17'
    const r = (name: string, group: string, code: string, extra: any = {}) => ({ name, studentUuid: name, workflow: { group, code, overdue: false, dueToday: false, ...extra }, lastContactOn: '2026-12-01' })
    const rows = [r('Zed', 'CALL', 'NO_ANSWER'), r('Bala', 'CALL', 'COMMITMENT_DUE', { overdue: true }), r('Chitra', 'CALL', 'COMMITMENT_DUE', { dueToday: true }), r('Dev', 'HOLD', 'ADMIN_HOLD', { until: '2026-12-30' }), r('Eli', 'ADMIN', 'REFERRED')]
    rows.forEach((x: any) => { x._p = FP.present(x, t) })
    const v = TL.feeView(rows)
    expect(v.list.map((x: any) => x.name + ':' + x.tag)).toEqual(['Bala:Overdue', 'Chitra:Due today', 'Zed:Call now'])
    expect(v.counts).toMatchObject({ call: 3, overdue: 1, dueToday: 1, admin: 1, hold: 1 }); expect(v.pending).toBe(3)
  })
  it('exams: syllabus status comes from the exam schedule; only the nearest upcoming exam of each class-subject counts', () => {
    const assigned = teacherHandle('getTeacherAssignedExamsForSyllabus', []).slice().reverse(); const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); const up = TL.upcomingExams(assigned, today)
    expect(up.map((e: any) => e.grade + e.subject + ':' + e.daysLeft + ':' + e.hasSyllabus)).toEqual(['8Science:1:false', '10Maths:4:true', '6Maths:9:true'])
    const v = TL.examsView(assigned, [], today); expect(v.syllabusMissing).toBe(1); expect(v.pending).toBe(1)
  })
  it('exams: two schedule rows on the same date count as having a syllabus if either has one', () => {
    const rows = [{ grade: '9', subject: 'Maths', date: '2026-12-28', hasSyllabus: false }, { grade: '9', subject: 'Maths', date: '2026-12-28', hasSyllabus: true }]
    expect(TL.upcomingExams(rows, '2026-12-18')).toMatchObject([{ daysLeft: 10, hasSyllabus: true }]); expect(TL.upcomingExams(rows.reverse(), '2026-12-18')[0].hasSyllabus).toBe(true)
  })
  it('marks: one target per assessment (not per component); entered marks, locked and unreadable grids are not pending', () => {
    const opts = teacherHandle('marksGetTeacherExamOptions', []), targets = TL.marksTargets(opts)
    expect(targets.length).toBe(2); expect(targets[0].components).toEqual(['CT-1', 'CT-2', 'UT', 'HA'])
    const grid = (cls: string) => teacherHandle('marksGetGrid', [cls]), four = (cls: string) => [grid(cls), grid(cls), grid(cls), grid(cls)]
    expect(TL.marksPending(targets, [four('8'), four('9')]).map((t: any) => t.className)).toEqual(['9'])
    expect(TL.marksPending(targets, [four('8'), [grid('9'), null, grid('9'), grid('9')]]).length).toBe(0)
    expect(TL.gridHasMarks({ rows: [{ scored: '', absent: true }] })).toBe(true); expect(TL.gridHasMarks({ rows: [{ scored: 0, absent: false }] })).toBe(true); expect(TL.gridHasMarks({ rows: [{ scored: '' }] })).toBe(false)
    const locked = { options: { '8': [{ className: '8', subject: 'Science', bucket: 'FA-1', component: 'CT-1', locked: true }] } }; expect(TL.marksTargets(locked).length).toBe(0)
  })
  it('syllabus: the Syllabus Tracker rule on the teacher’s own class-subjects, worst first', () => {
    const pairs = teacherHandle('getTeacherClassSubjects', []), cats = pairs.map((p: any) => teacherHandle('getSyllabusAndPlansCatalog', [p.className, p.subject, 'T']))
    const v = TL.syllabusView(pairs, cats, '2026-12-17')
    expect(v.rows.map((r: any) => r.classCode + r.subject)).toEqual(['8Science', '9Maths']); expect(v.rows[0]).toMatchObject({ overdue: 3, since: 'Sep' }); expect(v.overdue).toBe(4)
    expect(TL.syllabusView(pairs, [null, null, null], '2026-12-17').checked).toBe(0)
  })
})

describe('mounted teacher home', () => {
  let calls: string[], fail: Set<string>, mods: string[], gate: Promise<any> | null, now: Date
  const settle = () => new Promise((r) => setTimeout(r, 60))
  const READ_ONLY = new Set(['getClassAttendanceSummary', 'getHolidaysForDate', 'fuWhoAmI', 'fuMyClass', 'getTeacherExamsHome', 'getTeacherSyllabusHome'])
  const students = () => [{ name: 'Bala', studentUuid: 'u1', lastContactOn: '2026-12-01', workflow: { group: 'CALL', code: 'COMMITMENT_DUE', overdue: true } }, { name: 'Chitra', studentUuid: 'u2', workflow: { group: 'CALL', code: 'NO_ANSWER', dueToday: true } }, { name: 'Eli', studentUuid: 'u3', workflow: { group: 'ADMIN', code: 'REFERRED' } }]
  async function mount(inCharge = 'Nursery') {
    document.body.innerHTML = '<div id="host"></div>'; calls = []
    w.Portal = { esc: (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]),
      Session: { get: () => ({ name: 'MRS. Padmaja', role: 'Teacher', campus: 'Primary' }) }, getVisibleModules: () => mods.map((id) => ({ id })),
      api: async (fn: string, a: any[]) => { calls.push(fn); if (fail.has(fn)) throw new Error('boom ' + fn); if (gate && fn === 'getTeacherExamsHome') await gate
        if (fn === 'fuWhoAmI') return inCharge ? { classCode: inCharge } : { classCode: null }
        if (fn === 'fuMyClass') return { classLabel: 'Nursery', students: students() }
        return teacherHandle(fn, a) ?? homeHandle(fn, a) } }
    const RealDate = Date; w.Date = class extends RealDate { constructor(...x: any[]) { super(...(x.length ? x : [now.getTime()] as any)) } static now() { return now.getTime() } } as any
    ;(globalThis as any).Date = w.Date
    load('teacher-dashboard.js'); w.TeacherDashboard.mount(w.Portal.Session.get(), document.getElementById('host')); await settle(); await settle()
    ;(globalThis as any).Date = RealDate
  }
  beforeEach(() => { fail = new Set(); gate = null; mods = ['attendance', 'syllabus', 'examstrack']; now = new Date('2026-12-17T08:30:00Z') })   // 14:00 IST, Thursday
  const body = (id: string) => document.querySelector('#td-' + id + '-b')!.textContent || ''

  it('shows attendance, fee calls, exams and syllabus, and calls only read-only APIs', async () => {
    await mount()
    expect(body('att')).toContain('Nursery'); expect(body('fee')).toMatch(/Need a call\s*2|2\s*Need a call/); expect(body('fee')).toContain('Bala'); expect(body('fee')).toContain('Overdue')
    expect(body('exam')).toContain('Marks to enter'); expect(body('exam')).toContain('syllabus not added'); expect(body('syl')).toMatch(/3 overdue\s*since Sep/)
    expect(calls.every((c) => READ_ONLY.has(c))).toBe(true)
    expect(calls.filter((c) => /Exam|marks|Syllabus|Subjects/i.test(c)).sort()).toEqual(['getTeacherExamsHome', 'getTeacherSyllabusHome']) // one call per card, never one per class/subject
    expect(document.querySelector('#tdStrip')!.textContent).toMatch(/Fee calls.*2/)
  })
  it('each card has its own loading placeholder until its data arrives', async () => {
    let release: any; gate = new Promise((r) => { release = r }); await mount()
    expect(document.querySelector('#td-exam-b .td-skel')).toBeTruthy(); expect(body('exam')).not.toContain('No exams')
    expect(document.querySelector('#td-syl-b .td-skel')).toBeNull()
    release(); await settle(); expect(body('exam')).toContain('Upcoming')
  })
  it('one failing source shows a retry on its own card only', async () => {
    fail.add('getTeacherSyllabusHome'); await mount()
    expect(document.querySelector('#td-syl-b [data-retry]')).toBeTruthy(); expect(body('syl')).not.toContain('boom'); expect(body('exam')).toContain('Upcoming')
    expect(document.querySelector('#tdStrip')!.textContent).not.toContain('all caught up')
  })
  it('a teacher who is not a class in-charge gets no fee card; attendance lists the campus classes still to mark', async () => {
    await mount('')
    expect(document.querySelector('#td-fee')).toBeNull(); expect(body('att')).toContain('Classes still to mark')
  })
  it('only the modules the teacher can open get a card', async () => {
    mods = ['attendance']; await mount()
    expect(document.querySelector('#td-syl')).toBeNull(); expect(document.querySelector('#td-exam')).toBeNull(); expect(document.querySelector('#td-att')).toBeTruthy()
  })
  it('Sunday: attendance says no school, nothing pending', async () => {
    now = new Date('2026-12-20T08:30:00Z'); await mount()
    expect(body('att')).toContain('No school today')
  })
})
