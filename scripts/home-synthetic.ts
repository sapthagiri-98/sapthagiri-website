// SYNTHETIC DATA ONLY for the Management home dashboard (local preview + tests). Never a real person, student or record.
// Answers the same read-only APIs the real dashboard calls, in the same response shapes.
const CLASSES = ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10']
const SUBJECTS = ['Telugu', 'English', 'Maths', 'Science', 'Social', 'Hindi', 'EVS', 'Drawing']
const STAFF = ['Anil Kumar', 'Bhavani Devi', 'Chandra Sekhar', 'Divya Reddy', 'Eswar Rao', 'Farida Begum', 'Gopal Reddy', 'Haritha Rani', 'Indira Devi', 'Jagan Mohan', 'Kavitha Rao', 'Lakshmi Prasanna', 'Madhavi Latha', 'Naresh Goud']
const hash = (s: string) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h }
const isoDow = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay()

export function classAttendanceSummary(date: string, isToday: boolean) {
  return CLASSES.map((c, i) => {
    const total = 14 + (i % 5) * 2
    const past = (n: number) => Math.max(total - 4, total - 1 - (hash(date + c + n) % 4))
    const morning = isToday ? (c === '3' || c === '8' ? { total, present: 0, status: 'Pending' } : { total, present: past(1), status: 'Completed' }) : { total, present: past(1), status: 'Completed' }
    const afternoon = isToday ? (i < 2 ? { total, present: past(2), status: 'Completed' } : { total, present: 0, status: 'Pending' }) : { total, present: past(2), status: 'Completed' }
    return { className: c, morning, afternoon }
  })
}

/* shape of getManagementMonthlyBulkPayload().calendarMap[today]: the server judges the day as if it were already over */
export function staffToday() {
  const row = (name: string, extra: any = {}) => ({ name, designation: 'Teacher', shiftType: 'SINGLE', s1In: '08:00', s1Out: '16:30', s2In: null, s2Out: null, in1: '-', out1: '-', in2: '-', out2: '-', lateByMinutes: 0, ...extra })
  const dual = { shiftType: 'DUAL', s1In: '08:00', s1Out: '12:30', s2In: '13:30', s2Out: '17:00' }
  return {
    Present: [0, 1, 2, 3, 4, 5, 6].map((i) => row(STAFF[i], { in1: '07:5' + (i % 10) })),
    Late: [row(STAFF[7], { in1: '08:25', lateByMinutes: 25, status: 'Late' }), row(STAFF[8], { in1: '08:40', lateByMinutes: 40, status: 'Late' }), row(STAFF[9], { in1: '08:20', lateByMinutes: 20, status: 'Late' })],
    // would be "Half Day" on the server (afternoon punches missing) — the dashboard must NOT call it a half day before 17:00
    HalfDay: [row(STAFF[10], { ...dual, in1: '07:58', out1: '12:35', status: 'Half Day' }), row(STAFF[11], { ...dual, in1: '08:05', out1: '12:40', status: 'Half Day' })],
    Absent: [row(STAFF[12], { status: 'Absent' }), row(STAFF[13], { status: 'Absent' })],
    Leave: [],
  }
}
export function staffPayload(date: string) {
  const dir = STAFF.map((n, i) => ({ userId: i + 1, name: n, designation: 'Teacher' }))
  return { success: true, calendarMap: { [date]: staffToday() }, summaryReport: [], staffDirectory: dir }
}

export function timetableGrid(campus: string) {
  const high = campus === 'High', cls = CLASSES.filter((c) => (['6', '7', '8', '9', '10'].includes(c)) === high), periods = high ? 9 : 8
  return { campus, periods, rows: cls.map((c, ci) => ({ class: c, cells: Array.from({ length: periods }, (_, p) => ({ period_no: p + 1, subject: SUBJECTS[(ci + p) % SUBJECTS.length], teacher: STAFF[(ci * 3 + p * 5 + (high ? 2 : 0)) % STAFF.length], phone: '', isActivity: false })) })) }
}

export function dailyCollection(date: string) {
  const rows = [['Nursery', 'Cash', 4000], ['2', 'UPI', 3500], ['4', 'UPI', 12000], ['6', 'Cash', 6500], ['9', 'Bank', 18000], ['10', 'UPI', 5000]].map((r, i) => ({ className: r[0], mode: r[1], amount: r[2], receiptId: 'R-' + (900 + i), name: 'Student ' + i }))
  return { date, rows }
}
export const examsFor = (_d: string) => [
  { gradeLabel: 'Class 4', grade: '4', subject: 'Maths', examName: 'FA-2', marks: 25 }, { gradeLabel: 'Class 4', grade: '4', subject: 'Telugu', examName: 'FA-2', marks: 25 },
  { gradeLabel: 'Class 8', grade: '8', subject: 'Science', examName: 'FA-2', marks: 50 }, { gradeLabel: 'Class 10', grade: '10', subject: 'Social', examName: 'Pre-Final', marks: 80 },
  { gradeLabel: 'UKG', grade: 'UKG', subject: 'English', examName: 'Oral Test', marks: 10 },
]
/* shape of getManagementTimelineAuditReport(): one row per class-subject, each with its lessons and target months */
const ACAD = ['June', 'July', 'August', 'September', 'October', 'November', 'December', 'January', 'February', 'March', 'April', 'May']
export function syllabusReport() {
  const plan: [string, string, string, number][] = [['10', 'Maths', STAFF[3], 5], ['9', 'Science', STAFF[5], 4], ['8', 'Social', STAFF[1], 3], ['7', 'English', STAFF[6], 2], ['5', 'EVS', STAFF[9], 2], ['4', 'Telugu', STAFF[2], 1], ['6', 'Maths', STAFF[3], 0], ['3', 'English', STAFF[0], 0]]
  return plan.map(([grade, subject, teacherName, late]) => {
    const lessonsList: any[] = []
    ACAD.forEach((m, mi) => [1, 2].forEach((k) => lessonsList.push({ type: 'Manual', name: m + ' ' + k, targetMonth: m, completed: !(mi < 6 && mi >= 6 - late && k === 1) && mi < 6 })))   // first lesson of the last `late` due months is not done; future months not done either
    lessonsList.push({ type: 'SpokenEnglish', name: 'Spoken 1', targetMonth: '', completed: false })
    return { grade, subject, teacherName, totalLessonsCount: lessonsList.length, completedLessonsCount: lessonsList.filter((l) => l.completed).length, lessonsList }
  })
}

export function homeHandle(fn: string, a: any[]): any | undefined {
  const real = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
  switch (fn) {
    case 'getClassAttendanceSummary': { const d = String(a[0]); return isoDow(d) === 0 ? [] : classAttendanceSummary(d, d === real) }
    case 'getHolidaysForDate': return { perClass: {} }
    case 'getManagementMonthlyBulkPayload': return staffPayload(real)
    case 'ttGetGrid': return timetableGrid(String(a[0]))
    case 'feeBootstrap': return { currentYear: '2026-27' }
    case 'feeDailyCollection': return dailyCollection(String(a[0]))
    case 'getAdminExamsForDate': return examsFor(String(a[0]))
    case 'getManagementTimelineAuditReport': return syllabusReport()
  }
  return undefined
}

/* ---- teacher home (synthetic): same shapes the real teacher APIs return ---- */
export function teacherHandle(fn: string, a: any[]): any | undefined {
  const real = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
  switch (fn) {
    case 'getClassAttendanceSummary': case 'getHolidaysForDate': return homeHandle(fn, a)
    case 'getTeacherAssignedExamsForSyllabus': {
      const inDays = (n: number) => new Date(Date.parse(real + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
      return [
        { rowId: 1, examName: 'FA-2', grade: '8', subject: 'Science', date: inDays(1), hasSyllabus: false, lessons: [] },
        { rowId: 2, examName: 'FA-2', grade: '10', subject: 'Maths', date: inDays(4), hasSyllabus: true, lessons: ['L1'] },
        { rowId: 3, examName: 'FA-2', grade: '10', subject: 'Maths', date: inDays(30), hasSyllabus: false, lessons: [] },
        { rowId: 4, examName: 'FA-2', grade: '6', subject: 'Maths', date: inDays(9), hasSyllabus: true, lessons: ['L1'] },
        { rowId: 5, examName: 'FA-1', grade: '7', subject: 'Maths', date: inDays(-5), hasSyllabus: false, lessons: [] }]
    }
    case 'getTeacherUpcomingExamsSummary': return [{ grade: '8', subject: 'Science', daysLeft: 1, allCompleted: false, dateStr: real }, { grade: '10', subject: 'Maths', daysLeft: 4, allCompleted: false, dateStr: real }]
    case 'getTeacherExamCalendarPayload': return { events: {} }
    case 'locksGetMatrix': return {}
    case 'marksGetTeacherExamOptions': return { classes: ['8', '9'], options: {
      '8': ['CT-1', 'CT-2', 'UT', 'HA'].map((component) => ({ className: '8', bucket: 'FA-1', subject: 'Science', component, label: 'FA-1 · Science · ' + component, locked: false })),
      '9': ['CT-1', 'CT-2', 'UT', 'HA'].map((component) => ({ className: '9', bucket: 'FA-1', subject: 'Maths', component, label: 'FA-1 · Maths · ' + component, locked: false })) } }
    case 'marksGetGrid': return { rows: String(a[0]) === '8' ? [{ id: 's1', scored: 17, absent: false }, { id: 's2', scored: '', absent: false }] : [{ id: 's1', scored: '', absent: false }, { id: 's2', scored: '', absent: false }] }
    case 'getTeacherExamsHome': {
      const marksOptions = teacherHandle('marksGetTeacherExamOptions', a), marksStatus: Record<string, boolean> = {}
      for (const o of Object.values<any>(marksOptions.options).flat()) marksStatus[[o.className, o.subject, o.bucket, o.component].join('|')] = teacherHandle('marksGetGrid', [o.className]).rows.some((r: any) => r.absent || r.scored !== '')
      return { assigned: teacherHandle('getTeacherAssignedExamsForSyllabus', a), upcoming: teacherHandle('getTeacherUpcomingExamsSummary', a), calendar: a[1] ? teacherHandle('getTeacherExamCalendarPayload', a) : null, locks: { buckets: [], rows: [] }, marksOptions, marksStatus }
    }
    case 'getTeacherSyllabusHome': { const pairs = teacherHandle('getTeacherClassSubjects', a); return { pairs, catalogs: pairs.map((p: any) => teacherHandle('getSyllabusAndPlansCatalog', [p.className, p.subject, a[0]])) } }
    case 'getTeacherClassSubjects': return [{ className: '8', subject: 'Science' }, { className: '9', subject: 'Maths' }, { className: '10', subject: 'Maths' }]
    case 'getSyllabusAndPlansCatalog': {
      const months = ['June', 'July', 'August', 'September', 'October', 'November', 'December', 'January', 'February', 'March', 'April', 'May']
      const late = String(a[0]) === '8' ? 3 : String(a[0]) === '9' ? 1 : 0
      return months.flatMap((m, mi) => [1, 2].map((k) => ({ type: 'Manual', name: m + ' ' + k, targetMonth: m, ...(mi === 0 && k === 1 ? { hasSessions: true } : {}), currentState: mi < 6 && !(mi >= 6 - late && k === 1) ? 'TRUE' : 'FALSE' })))
    }
  }
  return undefined
}
