// Synthetic fixtures for ALL 13 classes (no production data). Used by mi-* and sg-* tests.
export const CLASSES = ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10']
export const YEAR = '2026-27'
const FIRST = ['Aarav', 'Diya', 'Kabir', 'Meera', 'Rohan', 'Isha', 'Vihaan', 'Anaya', 'Arjun', 'Kavya', 'Neel', 'Sara', 'Tejas', 'Riya', 'Yash', 'Zoya']
const TEACHERS = ['Padmaja', 'Neelima', 'Padma', 'Sanjana', 'Anusha', 'Shirisha', 'Ramya', 'Padmini', 'Ramana Prasad', 'Venkatesh', 'Sathish', 'Thirupathi', 'Santosh']

export const uuidOf = (ci: number, j: number) => `00000000-0000-4000-8000-${String(ci).padStart(4, '0')}0000${String(j).padStart(4, '0')}`

export function baseSeed(perClass = 4) {
  const users: any[] = [{ id: 1, name: 'Principal', role: 'Management', is_active: true }]
  CLASSES.forEach((_c, i) => users.push({ id: 2 + i, name: TEACHERS[i], role: 'Teacher', is_active: true }))
  users.push({ id: 20, name: 'Operator', role: 'DTP', is_active: true }, { id: 21, name: 'Spare Teacher', role: 'Teacher', is_active: true })
  const students: any[] = [], student_enrollments: any[] = []
  CLASSES.forEach((c, ci) => {
    for (let j = 0; j < perClass; j++) {
      const uuid = uuidOf(ci, j)
      students.push({ student_uuid: uuid, student_id: `S${ci}${j}`, name: `${FIRST[(ci + j) % FIRST.length]} ${c}${String.fromCharCode(65 + j)}`, is_active: true, roll_no: String(j + 1) })
      student_enrollments.push({ id: ci * 10 + j + 1, student_uuid: uuid, academic_year: YEAR, class: c, enrollment_type: 'Regular', leaving_date: null, roll_number: String(j + 1) })
    }
  })
  // last student of Nursery has left; a 2025-26 enrolment of the first student must be ignored for 2026-27
  student_enrollments.find((e) => e.student_uuid === uuidOf(0, perClass - 1))!.leaving_date = '2026-09-01'
  student_enrollments.push({ id: 9001, student_uuid: uuidOf(0, 0), academic_year: '2025-26', class: 'Nursery', enrollment_type: 'Regular', leaving_date: null, roll_number: '1' })
  const class_incharge = CLASSES.map((c, i) => ({ id: i + 1, class_code: c, user_id: 2 + i, user_name: TEACHERS[i], is_primary: true, active: true }))
  return { users, students, student_enrollments, class_incharge, fee_settings: [{ key: 'CurrentYear', value: YEAR }], audit_logs: [] as any[] }
}
export const SESSIONS: Record<string, any> = {
  'tok-admin': { id: 1, name: 'Principal', role: 'Management', is_active: true },
  'tok-t2': { id: 2, name: TEACHERS[0], role: 'Teacher', is_active: true },
  'tok-t3': { id: 3, name: TEACHERS[1], role: 'Teacher', is_active: true },
  'tok-dtp': { id: 20, name: 'Operator', role: 'DTP', is_active: true },
  'tok-off': { id: 4, name: TEACHERS[2], role: 'Teacher', is_active: true, permissions: { 'Student Growth': false } },
}
export const who = (token: string) => SESSIONS[token]
export const SG_UNIQUE = {
  sg_cycles: [['academic_year', 'kind', 'period_key']],
  sg_tasks: [['cycle_id', 'student_uuid', 'competency_id']],
  sg_assignments: [] as string[][],
  sg_competencies: [['code']],
  sg_competency_grades: [['competency_id', 'class_code']],
  sg_remarks: [['academic_year', 'student_uuid']],
  sg_areas: [['code']],
}
