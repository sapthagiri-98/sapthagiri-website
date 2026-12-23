// Synthetic school for the FLN Audit (no production data).
import { makeMemDb } from './memdb'
export const uuid = (c: string, i: number) => `00000000-0000-4000-8000-${c.padStart(4, '0').slice(0, 4).replace(/[^0-9a-f]/gi, 'a').toLowerCase()}${String(c.length)}${String(i).padStart(7, '0')}`
const SIZE: Record<string, number> = { Nursery: 17, LKG: 14, UKG: 16, 1: 16, 2: 11, 3: 15, 4: 21, 5: 12, 6: 10, 7: 14, 8: 18, 9: 15, 10: 16 }
const FIRST = ['Aarav', 'Bhavya', 'Charan', 'Divya', 'Eshwar', 'Fathima', 'Ganesh', 'Harini', 'Indu', 'Jagan', 'Kavya', 'Lokesh', 'Manasa', 'Naveen', 'Omkar', 'Pooja', 'Rahul', 'Sahithi', 'Tarun', 'Uma', 'Varun']
export function flnDb() {
  const students: any[] = [], student_enrollments: any[] = []; let id = 0
  for (const [c, n] of Object.entries(SIZE)) for (let i = 1; i <= n; i++) {
    const u = uuid(c, i); students.push({ student_uuid: u, name: `${FIRST[i - 1]} Sample` })
    student_enrollments.push({ id: ++id, student_uuid: u, class: c, roll_number: i, academic_year: '2026-27', leaving_date: null })
  }
  student_enrollments.push({ id: ++id, student_uuid: 'left', class: '3', roll_number: 99, academic_year: '2026-27', leaving_date: '2026-10-01' }, { id: ++id, student_uuid: uuid('3', 1), class: '2', roll_number: 1, academic_year: '2025-26', leaving_date: null })
  students.push({ student_uuid: 'left', name: 'Left Sample' })
  return makeMemDb({
    students, student_enrollments, system_settings: [{ id: 1, key: 'CurrentYear', value: '2026-27' }],
    users: [{ id: 1, name: 'Sathish' }, { id: 2, name: 'Santosh' }, { id: 3, name: 'Padma' }, { id: 4, name: 'Class Ten Teacher' }],
    teacher_aliases: [{ id: 1, alias_name: 'KNR', user_id: 2 }],
    hw_timetable: [{ id: 1, class: '6', teacher_name: 'Satish', is_activity: false }, { id: 2, class: 'Class 8', teacher_name: 'KNR', is_activity: false }, { id: 3, class: '5', teacher_name: 'Padma', is_activity: true }],
    fln_rounds: [{ id: 1, name: 'December 2026', academic_year: '2026-27', created_by: 'Setup' }], fln_results: [],
  }, { unique: { fln_results: [['round_id', 'student_uuid', 'part']], fln_rounds: [['name']] } })
}
