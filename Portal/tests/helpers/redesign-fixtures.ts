// SYNTHETIC fixtures for the redesign pages / E2E (invented children incl. Telugu and Hindi names; no production data).
import { baseSeed, CLASSES, YEAR, uuidOf } from './fixtures'
export const RD_NOW = new Date('2026-12-04T10:30:00Z')      // Friday 16:00 IST
export const RD_TODAY = '2026-12-04'
export const RD_SESSIONS: Record<string, any> = {
  'tok-admin': { id: 1, name: 'Principal', role: 'Management', is_active: true },
  'tok-c1': { id: 5, name: 'Sanjana', role: 'Teacher', is_active: true },                 // Class 1 in-charge
  'tok-c2': { id: 6, name: 'Anusha', role: 'Teacher', is_active: true },                  // Class 2 in-charge; teaches Spoken English in Class 3
  'tok-pet': { id: 21, name: 'Spare Teacher', role: 'Teacher', is_active: true, permissions: { 'Activity Entry': true } },
  'tok-dtp': { id: 20, name: 'Operator', role: 'DTP', is_active: true },
}
const NAMES: Record<string, string[]> = { '5': ['అనన్య రెడ్డి', 'कार्तिक शर्मा', 'Zoya Khan', 'దీపిక', 'Rahul'], '1': ['సాయి కుమార్', 'आरव', 'Meena', 'Kabir', 'లక్ష్మి'], '3': ['Kavya', 'రవి కుమార్', 'Fatima', 'Aarav', 'సాయి'] }
export function redesignSeed() {
  const s: any = baseSeed(5)
  // rename a few children to Telugu / Hindi / English names (stored exactly like production: one Unicode name field)
  for (const [cl, names] of Object.entries(NAMES)) names.forEach((n, j) => { const st = s.students.find((x: any) => x.student_uuid === uuidOf(CLASSES.indexOf(cl), j)); if (st) st.name = n })
  const att: any[] = []; let id = 1
  const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']
  CLASSES.forEach((c, ci) => { for (const d of days) for (const ses of ['Morning', 'Afternoon']) {
    if ((c === '4' && d === '2026-12-04' && ses === 'Afternoon') || (c === '8' && d === '2026-12-04')) continue          // not saved today
    if (c === '6' && d === '2026-12-02' && ses === 'Morning') continue                                                   // an earlier miss
    att.push({ id: id++, student_uuid: uuidOf(ci, 0), class: c, att_date: d, session: ses, status: 'P', marked_at: d + 'T04:00:00Z', first_marked_at: ci % 3 === 0 ? d + 'T04:00:00Z' : null, entry_source: ci % 3 === 0 ? 'TEACHER' : null })
  } })
  const sid = (cl: string, j: number) => 'S' + CLASSES.indexOf(cl) + j
  const marks: any[] = []; let mid = 1
  for (const [cl, subj] of [['6', 'Maths'], ['7', 'Science'], ['8', 'Social']] as const) for (let j = 0; j < 5; j++) {
    const ent = cl === '7' ? (j < 3 ? '2026-12-02T05:00:00Z' : null) : cl === '8' ? null : '2026-11-24T05:00:00Z'
    marks.push({ id: mid++, class: cl, student_id: sid(cl, j), bucket: 'FA-3', subject: subj, scored: ent ? 12 + j : null, max: 20, absent: false, entered_at: ent, first_entered_at: ent })
  }
  marks.push({ id: mid++, class: '5', student_id: sid('5', 0), bucket: 'FA-1', subject: 'Maths', scored: 10, max: 20, absent: false, entered_at: '2026-08-10T05:00:00Z' }, { id: mid++, class: '5', student_id: sid('5', 0), bucket: 'FA-2', subject: 'Maths', scored: 16, max: 20, absent: false, entered_at: '2026-10-10T05:00:00Z' })
  const plan = [['6', 'Maths'], ['7', 'Science'], ['8', 'Social']].map(([c, sb]) => ({ exam_name: 'Formative Assessment 3', exam_date: '2026-11-20', class: c, subject: sb }))
  const lessons: any[] = [], prog: any[] = []
  ;[['6', 'Maths', 71], ['7', 'Science', 40], ['8', 'Social', 45]].forEach(([c, sb, p]: any) => { for (let i = 1; i <= 10; i++) { const month = ['June', 'July', 'August', 'September', 'October', 'November', 'December', 'January', 'February', 'March'][i - 1]; lessons.push({ class: c, subject: sb, name: `${sb} L${i}`, sort_order: i, target_month: month, item_type: 'Lesson' }); if (i <= Math.round(p / 10)) prog.push({ class: c, subject: sb, lesson_name: `${sb} L${i}`, state: 'TRUE', completed_on: '2026-11-0' + (i % 9 + 1), updated_at: '2026-11-0' + (i % 9 + 1) + 'T05:00:00Z' }) } })
  for (let i = 1; i <= 6; i++) lessons.push({ class: '3', subject: 'Spoken English', name: `SE ${i}`, sort_order: i, target_month: ['June', 'July', 'August', 'September', 'October', 'November'][i - 1], item_type: 'SpokenEnglish' })
  prog.push({ class: '3', subject: 'Spoken English', lesson_name: 'SE 1', state: 'TRUE', completed_on: '2026-06-20', updated_at: '2026-06-20T05:00:00Z' }, { class: '3', subject: 'Spoken English', lesson_name: 'SE 2', state: 'TRUE', completed_on: '2026-07-20', updated_at: '2026-07-20T05:00:00Z' })
  const fee_charges = [0, 1, 2].map((j) => ({ student_id: sid('5', j), academic_year: YEAR, amount: 6000 + j * 500 }))
  const fu_contacts = [{ student_uuid: uuidOf(CLASSES.indexOf('5'), 1), class_code: '5', academic_year: YEAR, contacted_on: '2026-11-21', outcome: 'PROMISED', promised_on: '2026-11-28', created_by: 'Sanjana' }]
  return { ...s, attendance_records: att, holidays: [], exam_marks: marks, exam_plan: plan, exam_bucket_map: [{ plan_exam_name: 'Formative Assessment 3', bucket: 'FA-3', confirmed: false }, { plan_exam_name: 'Summative Assessment 1', bucket: 'SA-1', confirmed: false }],
    exam_syllabus_scope: [], syllabus_lessons: lessons, syllabus_lesson_progress: prog, fee_charges, fee_payments: [], fu_contacts, homework_entries: [], payroll_monthly: [], se_checks: [], sg_results: [], sg_tasks: [], sg_cycles: [], sg_remarks: [], student_report_releases: [], student_activities: [], holistic_marks: [],
    hw_timetable: [{ class: '6', weekday: 'Mon', subject: 'Maths', teacher_name: 'Padmini', is_activity: false }, { class: '7', weekday: 'Mon', subject: 'Science', teacher_name: 'Ramana Prasad', is_activity: false }, { class: '8', weekday: 'Mon', subject: 'Social', teacher_name: 'Venkatesh', is_activity: false }, { class: '3', weekday: 'Mon', subject: 'Spoken English', teacher_name: 'Anusha', is_activity: false }],
    teacher_aliases: [], sg_settings: [{ key: 'config', value: { yearStart: '2026-11-30', yearEnd: '2027-03-31', termEnds: ['2026-09-30', '2027-01-31'] } }],
    sg_competencies: ['FLN-READ', 'FLN-WRITE', 'FLN-SENT', 'FLN-NUM', 'FLN-ARITH'].map((code, i) => ({ id: 101 + i, code, area_code: 'FLN', name: ['Reading', 'Writing', 'Sentence formation', 'Number recognition', 'Arithmetic'][i] })),
    sg_competency_grades: [101, 102, 103, 104, 105].flatMap((cid) => ['1', '2', '3', '4', '5'].map((cl) => ({ competency_id: cid, class_code: cl, l1: 'Step 1 description', l2: 'Step 2 description', l3: 'Step 3 description', l4: 'Step 4 description', l5: 'Step 5 description', expected_level: null }))),
    student_activity_types: [['DRAWING', 'Drawing', 'CREATIVE'], ['DANCE', 'Dance', 'CREATIVE'], ['MARTIAL', 'Martial arts / karate', 'SPORTS'], ['ATHLETICS', 'Athletics', 'SPORTS'], ['ASSEMBLY', 'Assembly participation', 'SCHOOL']].map(([code, label, strand], i) => ({ code, label, strand, sort_order: i + 1, active: true })) }
}
export const RD_UNIQUE = {
  student_activities: [['student_uuid', 'activity_code', 'activity_date', 'event_name']], se_checks: [['student_uuid', 'check_month', 'supersedes_id|0']], sg_cycles: [['academic_year', 'kind', 'period_key']], sg_tasks: [['cycle_id', 'student_uuid', 'competency_id']],
  sg_results: [['task_id', 'supersedes_id|0']], sg_remarks: [['academic_year', 'student_uuid']], student_report_releases: [['academic_year', 'student_uuid']], exam_bucket_map: [['plan_exam_name']],
}
/** Synthetic stand-in for staff-attendance-api (DEV ONLY): one late arrival with a punch, one absence (no punches), one leave. */
export const devStaffFetch = async (_fn: string, args: any[]) => {
  const mo = String(args[0] || '2026-12'), d = (n: number) => `${mo}-${String(n).padStart(2, '0')}`
  return { calendarMap: { [d(1)]: { Present: [], Late: [{ userId: 6, name: 'Anusha (demo)', in1: '08:35', lateByMinutes: 25 }], Absent: [{ userId: 8, name: 'Padmini (demo)', in1: '', lateByMinutes: 0 }], HalfDay: [], Leave: [] }, [d(2)]: { Present: [], Late: [], Absent: [], HalfDay: [], Leave: [{ userId: 6, name: 'Anusha (demo)' }] }, [d(8)]: { Present: [], Late: [], Absent: [{ userId: 8, name: 'Padmini (demo)', in1: '' }], HalfDay: [], Leave: [] }, [d(15)]: { Present: [], Late: [], Absent: [{ userId: 8, name: 'Padmini (demo)', in1: '' }], HalfDay: [], Leave: [] } }, unresolvedPunches: [] }
}
