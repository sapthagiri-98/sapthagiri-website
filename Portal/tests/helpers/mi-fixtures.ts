import { makeMemDb } from './memdb'
import { baseSeed, SESSIONS, CLASSES, YEAR, uuidOf } from './fixtures'
import { createMiService } from '../../../supabase/functions/mi-api/mi-service.ts'
export const MI_UNIQUE = { mi_runs: [['week_start', 'run_type']], mi_snapshots: [['run_id', 'metric_key', 'scope', 'scope_id']], mi_findings: [['run_id', 'rule_key', 'scope', 'scope_id']], mi_verifications: [['week_start', 'teacher_id', 'class_code', 'area']], mi_reports: [['week_start', 'kind']], mi_settings: [['key']] }
export const WK = '2026-11-23'                       // Monday; Saturday = 2026-11-28
export const DAYS = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28']
export const prior = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-09', '2026-11-10', '2026-11-11']
export const SAT_2205 = new Date('2026-11-28T16:35:00Z'), SAT_2100 = new Date('2026-11-28T15:30:00Z'), SAT_2200 = new Date('2026-11-28T16:30:00Z'), SUN = new Date('2026-11-29T05:00:00Z'), MON = new Date('2026-11-30T05:00:00Z')

export function seed(over: any = {}) {
  const s: any = baseSeed(4)
  s.attendance_records = []; let id = 1
  for (const [ci, c] of CLASSES.entries()) for (const d of [...prior, ...DAYS]) for (const ses of ['Morning', 'Afternoon']) for (let j = 0; j < 4; j++) {
    if (c === '3' && d === '2026-11-25' && ses === 'Afternoon') continue                // class 3 afternoon not marked on Wed
    const absent = c === '7' && DAYS.includes(d) && j < 2                             // class 7: 2 of 4 absent all week -> low %
    s.attendance_records.push({ id: id++, student_uuid: uuidOf(ci, j), class: c === '7' ? 'Class 7' : c.toUpperCase() === 'NURSERY' ? 'NURSERY' : c, att_date: d, session: ses, status: absent ? 'A' : 'P', marked_at: d + 'T04:00:00Z' })
  }
  s.holidays = [{ id: 1, reason: 'Local holiday', date_from: '2026-11-26', date_to: '2026-11-26', classes: 'ALL', session: 'Full Day' }]
  s.exam_marks = [
    { class: '5', student_id: 'S50', student_name: 'Kid A', bucket: 'FA-1', component: 'CT', subject: 'Maths', scored: 18, max: 20, absent: false, entered_at: '2026-08-01T00:00:00Z' },
    { class: '5', student_id: 'S50', student_name: 'Kid A', bucket: 'FA-1', component: 'CT', subject: 'English', scored: 18, max: 20, absent: false, entered_at: '2026-08-01T00:00:00Z' },
    { class: '5', student_id: 'S50', student_name: 'Kid A', bucket: 'FA-2', component: 'CT', subject: 'Maths', scored: 8, max: 20, absent: false, entered_at: '2026-10-01T00:00:00Z' },
    { class: '5', student_id: 'S50', student_name: 'Kid A', bucket: 'FA-2', component: 'CT', subject: 'English', scored: 9, max: 20, absent: false, entered_at: '2026-10-01T00:00:00Z' },
    { class: '5', student_id: 'S51', student_name: 'Kid B', bucket: 'FA-2', component: 'CT', subject: 'Maths', scored: null, max: 20, absent: false, entered_at: '2026-10-01T00:00:00Z' },
    { class: '5', student_id: 'S52', student_name: 'Kid C', bucket: 'FA-2', component: 'CT', subject: 'Maths', scored: null, max: 20, absent: true, entered_at: '2026-10-01T00:00:00Z' },
  ]
  s.syllabus_lessons = [{ class: '5', item_type: 'lesson' }, { class: '5', item_type: 'lesson' }]
  s.syllabus_lesson_progress = [{ class: '5', state: 'TRUE', completed_on: '2026-11-24', updated_at: '2026-11-24T10:00:00Z' }]
  s.hw_timetable = [
    { class: '4', weekday: 'Monday', subject: 'Maths', teacher_name: 'Anusha', is_activity: false },
    { class: '4', weekday: 'Tuesday', subject: 'English', teacher_name: 'Mystery Person', is_activity: false },
    { class: '4', weekday: 'Monday', subject: 'Games', teacher_name: 'Anusha', is_activity: true },
  ]
  s.homework_entries = [{ entry_date: '2026-11-23', class: '4', subject: 'Maths' }]
  s.teacher_aliases = []
  s.fee_charges = [{ student_id: 'F1', academic_year: YEAR, amount: 10000 }, { student_id: 'F2', academic_year: YEAR, amount: 5000 }]
  s.fee_payments = [{ id: 1, student_id: 'F1', receipt_year: YEAR, pay_date: '2026-11-24', amount: 4000, void: false }, { id: 2, student_id: 'F2', receipt_year: YEAR, pay_date: '2026-11-25', amount: 5000, void: true }]
  s.fee_payment_allocations = [{ payment_id: 1, amount: 3000 }]
  s.fu_contacts = [{ contacted_on: '2026-11-25', outcome: 'PROMISED', promised_on: '2026-11-27' }]
  return { ...s, ...over }
}
export const SES = { ...SESSIONS }
export function mk(now: Date, sOver: any = {}, render?: any) {
  const m = makeMemDb(seed(sOver), { unique: MI_UNIQUE as any, appendOnly: ['mi_snapshots', 'mi_action_history'], sessions: SES })
  const svc = createMiService(m.db, { now: () => now, render })
  const call = (fn: string, args: any[], tok: string) => (svc.handlers as any)[fn](args, SES[tok])
  return { ...m, svc, call }
}
export const fakeRender = async (model: any) => ({ pdf: new TextEncoder().encode('%PDF-fake ' + model.week.start), pptx: new Uint8Array([80, 75, 3, 4]) })

