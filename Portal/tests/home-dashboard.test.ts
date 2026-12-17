// Management home dashboard: pure rules + the mounted page, over SYNTHETIC data only (no network, no writes).
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { homeHandle, staffToday, classAttendanceSummary, timetableGrid, syllabusRows } from '../../scripts/home-synthetic.ts'

const root = path.resolve(__dirname, '..')
const w: any = window
new Function('window', fs.readFileSync(path.join(root, 'home-dashboard-logic.js'), 'utf8'))(w)
const L = w.HomeLogic
const min = (h: number, m = 0) => h * 60 + m

describe('campuses and time', () => {
  it('Nursery–Class 5 are Primary, Class 6–10 are High School', () => {
    expect(['Nursery', 'LKG', 'UKG', '1', '5', 'Class 3'].map(L.campusOf)).toEqual(Array(6).fill('Primary'))
    expect(['6', '9', '10', 'Class 8'].map(L.campusOf)).toEqual(Array(4).fill('High School'))
  })
  it('India time is used, whatever the device clock says', () => {
    const t = L.istNow(new Date('2026-12-16T19:00:00Z'))        // 00:30 IST next day
    expect(t).toMatchObject({ date: '2026-12-17', minutes: 30, weekday: 4, month: '2026-12' })
  })
})

describe('student attendance: which classes are pending', () => {
  const s = classAttendanceSummary('2026-12-17', true)
  it('lists pending classes per campus once the session has started, never before', () => {
    const early = L.attendanceView(s, { perClass: {} }, min(8), true), late = L.attendanceView(s, { perClass: {} }, min(14), true)
    expect(early.campuses.Primary.morning.pending).toEqual([]); expect(early.campuses.Primary.morning.notStarted).toBe(false)   // some already entered
    expect(late.campuses.Primary.morning.pending).toEqual(['3']); expect(late.campuses['High School'].morning.pending).toEqual(['8'])
    expect(late.campuses.Primary.afternoon.pending).toEqual(['UKG', '1', '2', '3', '4', '5'])
    expect(late.campuses['High School'].afternoon.pending).toEqual(['6', '7', '8', '9', '10'])
  })
  it('percent present counts only saved sessions; morning and afternoon are separate', () => {
    const v = L.attendanceView(s, { perClass: {} }, min(14), true), m = s.filter((r: any) => r.morning.status === 'Completed')
    expect(v.total.morning.present).toBe(m.reduce((n: number, r: any) => n + r.morning.present, 0))
    expect(v.total.morning.students).toBe(m.reduce((n: number, r: any) => n + r.morning.total, 0))
    expect(v.total.all.pct).toBeGreaterThan(70)
  })
  it('a holiday session is not expected, so its classes are never "pending"', () => {
    const v = L.attendanceView(s, { perClass: { ALL: { blocksAfternoon: true } } }, min(16), true)
    expect(v.campuses.Primary.afternoon.classes).toBe(0); expect(v.campuses.Primary.afternoon.pending).toEqual([])
  })
})

describe('staff attendance: Absent and Leave are one group; Half day only once the day is over', () => {
  const m = staffToday()
  it('at 11:00 nobody is a half day yet (the afternoon has not happened)', () => {
    const v = L.staffView(m, min(11)); expect(v.halfDay).toHaveLength(0)
    expect(v.onTime).toHaveLength(9); expect(v.late).toHaveLength(3); expect(v.absent).toHaveLength(2); expect(v.total).toBe(14)
  })
  it('after the last scheduled out-time (17:00) the afternoon no-shows become half days', () => {
    const v = L.staffView(m, min(17, 5)); expect(v.halfDay).toHaveLength(2); expect(v.onTime).toHaveLength(7); expect(v.total).toBe(14)
  })
  it('between sessions the person is still not a half day', () => { expect(L.staffView(m, min(15)).halfDay).toHaveLength(0) })
  it('no punch is "not due" until 30 minutes after the shift starts, then absent', () => {
    expect(L.staffView(m, min(7, 40)).notDue).toHaveLength(2); expect(L.staffView(m, min(7, 40)).absent).toHaveLength(0)
    expect(L.staffView(m, min(8, 31)).absent).toHaveLength(2)
  })
  it('a leave entry is counted with absent (one group)', () => {
    const v = L.staffView({ ...m, Leave: [{ name: 'X Leave', s1In: '08:00' }] }, min(11)); expect(v.absent).toHaveLength(3)
  })
})

describe('classes needing cover', () => {
  const grids = { Primary: timetableGrid('Primary').rows, High: timetableGrid('High').rows }
  it('lists each absent teacher\'s classes and periods from today\'s timetable', () => {
    const v = L.coverView(staffToday().Absent, grids, [])
    expect(v.map((x: any) => x.teacher).sort()).toEqual(['Madhavi Latha', 'Naresh Goud'])
    for (const t of v) { expect(t.periods).toBeGreaterThan(3); expect(t.items.every((i: any) => i.periods.length > 0)).toBe(true) }
  })
  it('a short name matches a full name only when it is unambiguous', () => {
    const g = { Primary: [{ class: '1', cells: [{ period_no: 2, subject: 'Maths', teacher: 'Anil' }] }], High: [] }
    expect(L.coverView([{ name: 'Anil Kumar' }], g, ['Anil Kumar', 'Bhavani'])).toHaveLength(1)
    expect(L.coverView([{ name: 'Anil Kumar' }], g, ['Anil Kumar', 'Anil Reddy'])).toHaveLength(0)
  })
  it('nobody absent => nothing to cover', () => { expect(L.coverView([], grids, [])).toEqual([]) })
})

describe('fees, exams and syllabus reshaping', () => {
  it('fee view counts groups, overdue follow-ups, contacts today and today\'s payments (count, amount, by mode)', () => {
    const ov = [{ code: '1', label: 'Class 1', rows: [{ workflow: { group: 'CALL', overdue: true }, lastContactOn: '2026-12-17' }, { workflow: { group: 'HOLD' } }, { workflow: { group: 'MET' } }, { workflow: { group: 'ADMIN' } }, { workflow: { group: 'CALL', dueToday: true } }] }]
    const v = L.feeView(ov, { rows: [{ amount: 1000, mode: 'Cash' }, { amount: 500, mode: 'UPI' }, { amount: 250, mode: 'Cash' }] }, '2026-12-17')
    expect(v).toMatchObject({ call: 2, hold: 1, met: 1, admin: 1, overdue: 1, dueToday: 1, contactedToday: 1 })
    expect(v.payments).toMatchObject({ count: 3, amount: 1750 }); expect(v.payments.modes[0]).toEqual({ mode: 'Cash', amount: 1250 })
  })
  it('exams are grouped by class and exam name', () => {
    const v = L.examsView([{ gradeLabel: 'Class 4', subject: 'Maths', examName: 'FA-2' }, { gradeLabel: 'Class 4', subject: 'Telugu', examName: 'FA-2' }, { gradeLabel: 'UKG', subject: 'English', examName: 'Oral' }])
    expect(v.map((x: any) => x.cls)).toEqual(['UKG', 'Class 4']); expect(v[1].subjects).toEqual(['Maths', 'Telugu'])
  })
  it('syllabus lists only clearly-behind class-subjects, most behind first', () => {
    const v = L.syllabusView(syllabusRows()); expect(v.rows.every((r: any) => r.status === 'BEHIND')).toBe(true)
    expect(v.rows[0].gapPts).toBeLessThanOrEqual(v.rows[1].gapPts); expect(v.rows.some((r: any) => r.subject === 'Maths' && r.classCode === '9')).toBe(false)
  })
})

describe('mounted page', () => {
  const READ_ONLY = new Set(['getClassAttendanceSummary', 'getHolidaysForDate', 'getManagementMonthlyBulkPayload', 'ttGetGrid', 'feeBootstrap', 'feeDailyCollection', 'getAdminExamsForDate', 'rdSyllabus', 'fuAdminOverview'])
  let calls: string[], fail: Set<string>, now: Date
  const settle = () => new Promise((r) => setTimeout(r, 60))
  async function mount() {
    document.body.innerHTML = '<div id="view"></div>'; calls = []
    w.Portal = { esc: (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]),
      api: async (fn: string, a: any[]) => { calls.push(fn); if (fail.has(fn)) throw new Error('boom ' + fn); if (fn === 'fuAdminOverview') return [{ code: '1', label: 'Class 1', rows: [{ workflow: { group: 'CALL', overdue: true } }, { workflow: { group: 'HOLD' } }] }]; return homeHandle(fn, a) } }
    const RealDate = Date; w.Date = class extends RealDate { constructor(...x: any[]) { super(...(x.length ? x : [now.getTime()] as any)) } static now() { return now.getTime() } } as any
    ;(globalThis as any).Date = w.Date
    new Function('window', 'document', fs.readFileSync(path.join(root, 'home-dashboard.js'), 'utf8'))(w, document)
    w.HomeDashboard.mount({ name: 'Admin Person', role: 'Management' }); await settle(); await settle()
    ;(globalThis as any).Date = RealDate
  }
  beforeEach(() => { fail = new Set(); now = new Date('2026-12-17T05:30:00Z') })   // 11:00 IST, Thursday
  it('shows every section and calls only read-only APIs', async () => {
    await mount()
    const t = document.body.textContent || ''
    for (const h of ['Student attendance', 'Staff today', 'Fees & follow-up', 'Exams today', 'Classes needing cover', 'Syllabus behind plan']) expect(t).toContain(h)
    expect(new Set(calls).size).toBeGreaterThan(5); expect(calls.every((c) => READ_ONLY.has(c))).toBe(true)
    expect(document.querySelector('#hd-staff-b')!.textContent).toMatch(/On time\s*9/); expect(document.querySelector('#hd-staff-b')!.textContent).toMatch(/Half day\s*0/)
    expect(t).toContain('Madhavi Latha'); expect(t).toContain('Follow-up overdue')
  })
  it('one failing source shows a retry in its own card and leaves the rest intact', async () => {
    fail.add('rdSyllabus'); await mount()
    expect(document.querySelector('#hd-syl-b')!.textContent).toContain('boom rdSyllabus'); expect(document.querySelector('#hd-syl-b [data-retry]')).toBeTruthy()
    expect(document.querySelector('#hd-exams-b')!.textContent).toContain('Oral Test')
  })
  it('a failing staff source also explains the cover card instead of leaving it blank', async () => {
    fail.add('getManagementMonthlyBulkPayload'); await mount()
    expect(document.querySelector('#hd-staff-b')!.textContent).toContain('boom'); expect(document.querySelector('#hd-cover-b')!.textContent).toMatch(/staff attendance|Retry/)
  })
  it('on a Sunday the attendance card says there are no classes', async () => {
    now = new Date('2026-12-20T05:30:00Z'); await mount()
    expect(document.querySelector('#hd-att-b')!.textContent).toContain('No classes today'); expect(document.querySelector('#hd-att-b')!.textContent).toContain('Sunday')
  })
})
