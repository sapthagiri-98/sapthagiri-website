// SYNTHETIC DATA ONLY for the Student / Parent portal (local preview + tests). Every name, mark and amount here is made up.
// Dates follow the real calendar so the preview always looks like "today".
import { pbkdf2Sync } from 'node:crypto'
export const STUDENT_ACCOUNTS = [
  { id: 'S202600091', phone: '9000000091', password: 'family-91', first: false, note: 'two children: Class 9 and Nursery' },
  { id: 'P20260031', phone: '9000000031', password: '482913', first: true, note: 'first time: must choose a password' },
  { id: 'T20101', phone: '9000000101', password: 'family-101', first: false, note: 'Class 10, fee due' },
  { id: 'S202600099', phone: '9000000099', password: 'family-99', first: false, note: 'left the school, must be refused' },
]
const hash = (pw: string) => '1000:salt:' + pbkdf2Sync(pw, 'salt', 1000, 32, 'sha256').toString('hex')
const add = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const dow = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay()
const rnd = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822507) >>> 0; return ((h ^ (h >>> 13)) >>> 0) / 4294967296 }
const pick = <T,>(a: T[], k: string) => a[Math.floor(rnd(k) * a.length)]

export function studentSeed(today: string) {
  const sy = Number(today.slice(5, 7)) >= 6 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1
  const Y = sy + '-' + String((sy + 1) % 100).padStart(2, '0'), PY = (sy - 1) + '-' + String(sy % 100).padStart(2, '0')
  const people: any[] = [
    ['u-p3', 'P20260031', 'Aarav Sample', '3', '2', '12'], ['u-s9', 'S202600091', 'Meghana Sample', '9', '8', '7'], ['u-t10', 'T20101', 'Charan Sample', '10', '9', '4'],
    ['u-n1', 'P20260001', 'Diya Sample', 'Nursery', '', '3'], ['u-left', 'S202600099', 'Left Sample', '9', '8', '18'], ['u-s9b', 'S202600092', 'Other Sample', '9', '8', '8'],
  ]
  const t: Record<string, any[]> = { academic_years: [{ year_code: PY, is_current: false }, { year_code: Y, is_current: true }], fee_settings: [{ key: 'CurrentYear', value: Y }],
    parent_logins: STUDENT_ACCOUNTS.map((a) => ({ phone: a.phone, pass_hash: hash(a.password), must_change: a.first, temp_expires: a.first ? add(today, 7) + 'T00:00:00Z' : null, version: 1, fails: 0, locked_until: null, students: people.filter((p) => p[1] === a.id).map((p) => p[0]), issued_at: today + 'T03:00:00Z', issued_by: 'Admin' })),
    parent_feedback: [], students: [], student_enrollments: [], attendance_records: [], exam_plan: [], exam_marks: [], holistic_parameters: [], holistic_marks: [], homework_entries: [], hw_timetable: [], holidays: [], fee_charges: [], fee_payments: [], fee_payment_allocations: [],
    fee_types: [['OLD_DUE', 'Old Due (Opening Balance)', 0], ['STUDY_MAT', 'Study Materials Fee', 10], ['MISC', 'Miscellaneous Fee', 20], ['TUITION', 'Tuition Fee', 30], ['TRANSPORT', 'Transport Fee', 40]].map(([code, name, sort_order]) => ({ code, name, sort_order })) }
  t.holidays = [
    { date_from: sy + '-08-15', date_to: sy + '-08-15', classes: 'ALL', session: 'Full Day', reason: 'INDEPENDENCE DAY' }, { date_from: sy + '-10-10', date_to: sy + '-10-22', classes: 'ALL', session: 'Full Day', reason: 'DASARA HOLIDAYS' },
    { date_from: sy + '-12-25', date_to: sy + '-12-25', classes: 'ALL', session: 'Full Day', reason: 'CHRISTMAS' }, { date_from: (sy + 1) + '-01-13', date_to: (sy + 1) + '-01-16', classes: 'ALL', session: 'Full Day', reason: 'SANKRANTHI HOLIDAYS' },
    { date_from: (sy + 1) + '-01-26', date_to: (sy + 1) + '-01-26', classes: 'ALL', session: 'Full Day', reason: 'REPUBLIC DAY' }, { date_from: add(today, 9), date_to: add(today, 9), classes: '3,4,5', session: 'Afternoon', reason: 'PRIMARY SPORTS MEET' }]
  const off = (d: string) => dow(d) === 0 || t.holidays.some((h) => h.classes === 'ALL' && h.date_from <= d && h.date_to >= d)

  for (const [uuid, id, name, cls, prev, roll] of people) {
    const left = uuid === 'u-left'
    t.students.push({ student_uuid: uuid, student_id: id, admission_number: 'ADM-' + id.slice(-3), name, father_name: 'Father ' + (id === 'P20260001' ? 'Meghana' : name.split(' ')[0]), mother_name: 'Mother ' + name.split(' ')[0], phone1: id === 'P20260001' ? '9000000091' : STUDENT_ACCOUNTS.find((a) => a.id === id)?.phone || '9000000000', is_active: !left })
    t.student_enrollments.push({ student_uuid: uuid, academic_year: Y, class: cls, roll_number: roll, leaving_date: left ? sy + '-09-01' : null })
    if (prev) t.student_enrollments.push({ student_uuid: uuid, academic_year: PY, class: prev, roll_number: roll, leaving_date: null })
    for (let d = sy + '-06-12'; d <= today; d = add(d, 1)) {
      if (off(d)) continue
      const r = rnd(uuid + d), full = r < 0.05, half = r > 0.965
      t.attendance_records.push({ student_uuid: uuid, class: cls, att_date: d, session: 'Morning', status: full ? 'A' : 'P' }, { student_uuid: uuid, class: cls, att_date: d, session: 'Afternoon', status: full || half ? 'A' : 'P' })
    }
  }

  /* examinations */
  const PRIM = ['Telugu', 'Hindi', 'English', 'Maths', 'EVS', 'GK', 'CS'], HIGH = ['Telugu', 'Hindi', 'English', 'Maths', 'Physics', 'Biology', 'Social'], NUR = ['Telugu', 'English', 'Maths', 'Colouring']
  const SYL: Record<string, string> = { Telugu: 'పద్య రత్నాలు; మా ఊరు; లేఖ', Hindi: 'बरसते बादल (कविता); ईदगाह (कहानी)', English: 'The Friendly Whale; Grammar: Tenses; Letter writing', Maths: 'Fractions; Measurement; Word problems', EVS: 'Our Body; Plants Around Us', GK: 'Units 4 to 6', CS: 'Parts of a Computer; Using a Mouse', Physics: 'Force and Pressure; Friction', Biology: 'Cell Structure; Tissues', Social: 'Our Earth; The Mughal Empire; Local Government', Colouring: 'Fruits and shapes' }
  const plan = (cls: string, exam: string, start: string, subjects: string[], max: number | ((s: string) => number), perDay = 1) => { let d = start; subjects.forEach((s, i) => { if (i && i % perDay === 0) d = add(d, 1); while (off(d)) d = add(d, 1); t.exam_plan.push({ class: cls, exam_name: exam, subject: s, exam_date: d, syllabus: SYL[s] || '', max_marks: typeof max === 'number' ? max : max(s) }) }) }
  const small = (s: string) => ['GK', 'CS'].includes(s) ? 25 : 50
  for (const [c, subs] of [['3', PRIM], ['NURSERY', NUR]] as any) { plan(c, 'Formative Assessment 1', sy + '-08-04', subs, small, 2); plan(c, 'Summative Assessment 1', sy + '-11-04', subs, 100, 2); plan(c, 'Formative Assessment 3', add(today, 12), subs, small, 2); t.exam_plan.push({ class: c, exam_name: 'Formative Assessment 4', subject: 'English', exam_date: null, syllabus: '', max_marks: 50 }) }
  for (const c of ['9', '10']) {
    plan(c, 'Class Test 1', sy + '-07-08', HIGH, 20); plan(c, 'Class Test 2', sy + '-07-20', HIGH, 20); plan(c, 'Formative Assessment 1', sy + '-08-04', HIGH, 25, 2); plan(c, 'Class Test 3', sy + '-08-18', HIGH, 20)
    plan(c, 'SA-1', sy + '-10-01', HIGH, 80); plan(c, c === '9' ? 'Class Test 6' : 'Revision Test 2', add(today, 1), HIGH.slice(0, 4), 20); plan(c, c === '9' ? 'Mid Term Examination' : 'Revision Test 3', add(today, 14), HIGH, (s) => s === 'Physics' || s === 'Biology' ? 25 : 50, 2)
  }
  const mark = (cls: string, id: string, bucket: string, component: string, subject: string, max: number, extra: any = {}) => t.exam_marks.push({ class: cls, student_id: id, student_name: '', bucket, component, subject, max, scored: Math.round(max * (0.58 + 0.4 * rnd(id + bucket + component + subject))), absent: false, entered_at: sy + '-11-20T10:00:00Z', ...extra })
  for (const s of PRIM) { mark('3', 'P20260031', 'FA-1', 'DIRECT', s, small(s)); mark('3', 'P20260031', 'SA-1', 'DIRECT', s, 100) }
  for (const [c, id] of [['9', 'S202600091'], ['10', 'T20101'], ['9', 'S202600092']]) {
    for (const s of HIGH) { mark(c, id, 'FA-1', 'CT-1', s, 20); mark(c, id, 'FA-1', 'CT-2', s, 20); mark(c, id, 'FA-1', 'UT', s, 25); mark(c, id, 'FA-1', 'HA', s, 5); mark(c, id, 'FA-2', 'CT-1', s, 20, s === 'Hindi' ? { absent: true, scored: null } : {}); mark(c, id, 'SA-1', 'SA', s, 80) }
    for (const s of HIGH.slice(0, 5)) mark(c, id, 'FA-3', 'CT-1', s, 20)
    for (const [i, p] of ['Attendance & Punctuality', 'Handwriting & Notes', 'Sports & Physical Activity'].entries()) { if (id !== 'S202600092') t.holistic_parameters.push({ class: c, bucket: 'SA-1', parameter: p, max_marks: 10, sort_order: i }); t.holistic_marks.push({ class: c, bucket: 'SA-1', parameter: p, student_id: id, scored: 7 + Math.floor(rnd(id + p) * 4) }) }
  }

  /* timetable and diary */
  const teachers = ['Ms Lakshmi (sample)', 'Mr Ravi (sample)', 'Ms Anitha (sample)', 'Mr Kiran (sample)', 'Ms Swapna (sample)', 'Mr Naveen (sample)']
  const TT: any = { '3': ['English', 'Maths', 'EVS', 'Telugu', 'Hindi', 'GK', 'Games', 'CS'], Nursery: ['Rhymes', 'English', 'Maths', 'Colouring', 'Telugu', 'Stories', 'Games', 'Art Zone'], '9': ['Telugu', 'English', 'Maths', 'Physics', 'Social', 'Hindi', 'Biology', 'Spoken Skills', 'Sports'], '10': ['Maths', 'Physics', 'English', 'Biology', 'Telugu', 'Social', 'Hindi', 'Maths', 'Sports'] }
  const HW = ['Learn and write the classwork as homework.', 'Complete the exercise on page {n} of the workbook.', 'Read the lesson aloud twice and underline the new words.\nWrite 10 new words in the notebook.', 'Learn the first two questions and answers for tomorrow’s slip test.', 'No Homework', 'Solve problems 1 to 5 from exercise {n}.']
  for (const cls of Object.keys(TT)) {
    for (let w = 1; w <= 6; w++) TT[cls].forEach((_: any, i: number) => { const subject = TT[cls][(i + w * 2) % TT[cls].length]; t.hw_timetable.push({ class: cls, weekday: w, period_no: i + 1, period_label: 'Period ' + (i + 1), subject, teacher_name: teachers[TT[cls].indexOf(subject) % 6], is_activity: /games|sports|art zone/i.test(subject) }) })
    for (let d = add(today, -75); d <= add(today, 1); d = add(d, 1)) { if (off(d)) continue; for (const s of [...new Set<string>(TT[cls])].slice(0, 7)) if (rnd(cls + d + s) > 0.25) t.homework_entries.push({ entry_date: d, class: cls, subject: s, homework: pick(HW, d + s + cls).replace('{n}', String(12 + Math.floor(rnd(d + s) * 60))), author: 'sample' }) }
  }

  /* fees */
  let pid = 1
  const charge = (id: string, y: string, o: Record<string, number>) => Object.entries(o).forEach(([fee_type_code, amount]) => t.fee_charges.push({ student_id: id, academic_year: y, fee_type_code, amount }))
  const pay = (id: string, ry: string, date: string, mode: string, parts: Record<string, number>, isVoid = false) => { const k = pid++; t.fee_payments.push({ id: k, receipt_id: 'TEST-' + ry.slice(2, 4) + '-' + String(k).padStart(4, '0'), student_id: id, receipt_year: ry, pay_date: date, mode, amount: Object.values(parts).reduce((a, b) => a + b, 0), void: isVoid }); Object.entries(parts).forEach(([fee_type_code, amount]) => t.fee_payment_allocations.push({ payment_id: k, academic_year: ry, fee_type_code, amount })) }
  charge('P20260031', PY, { STUDY_MAT: 3000, TUITION: 16000 }); pay('P20260031', PY, (sy - 1) + '-06-20', 'Cash', { STUDY_MAT: 3000, TUITION: 7000 }); pay('P20260031', PY, sy + '-01-12', 'UPI', { TUITION: 9000 })
  charge('P20260031', Y, { STUDY_MAT: 3500, TUITION: 18000, TRANSPORT: 0 }); pay('P20260031', Y, sy + '-06-15', 'UPI', { STUDY_MAT: 3500, TUITION: 8500 }); pay('P20260031', Y, sy + '-09-08', 'Cash', { TUITION: 9500 })
  for (const id of ['S202600091', 'T20101', 'S202600092', 'S202600099']) {
    charge(id, PY, { STUDY_MAT: 4000, MISC: 500, TUITION: 24000 }); pay(id, PY, (sy - 1) + '-06-18', 'Cash', { STUDY_MAT: 4000, MISC: 500, TUITION: 5500 }); pay(id, PY, (sy - 1) + '-11-02', 'UPI', { TUITION: 12500 })
    charge(id, Y, { ...(id === 'T20101' ? {} : { OLD_DUE: 6000 }), STUDY_MAT: 4500, MISC: 500, TUITION: 27000, TRANSPORT: 6000 }); pay(id, Y, sy + '-06-22', 'UPI', id === 'T20101' ? { STUDY_MAT: 4000 } : { OLD_DUE: 6000, STUDY_MAT: 4000 }); pay(id, Y, sy + '-08-10', 'Cash', { STUDY_MAT: 500, MISC: 500, TUITION: 9000 }); pay(id, Y, sy + '-08-11', 'Cash', { TUITION: 777 }, true)
  }
  charge('P20260001', Y, { STUDY_MAT: 3000, TUITION: 14000 }); pay('P20260001', Y, sy + '-06-25', 'Cash', { STUDY_MAT: 3000, TUITION: 4000 })
  return t
}
