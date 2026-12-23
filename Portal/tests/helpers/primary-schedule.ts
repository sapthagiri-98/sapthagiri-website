// Synthetic full-school schedule workbook + matching portal rows (Nursery to 10).
import * as XLSX from 'xlsx'
const P = ['Telugu', 'Hindi', 'English', 'Maths', 'EVS', 'GK', 'CS']
export const SUBJECTS: Record<string, string[]> = { NURSERY: ['English', 'Maths', 'EVS', 'Colouring'], LKG: ['Telugu', 'English', 'Maths', 'EVS', 'Colouring'], UKG: ['Telugu', 'Hindi', 'English', 'Maths', 'EVS', 'Colouring'], 1: P, 2: P, 3: P, 4: P, 5: P }
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const EXAMS: [string, string, string, number][] = [['FA 3', 'Formative Assessment 3', '2027-01-04', 50], ['FA-4', 'Formative Assessment 4', '2027-02-15', 50], ['SA 2', 'Summative Assessment 2', '2027-04-05', 100]]
const plus = (iso: string, n: number) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10)
const serial = (iso: string) => Date.parse(iso) / 864e5 + 25569
export const dateOf = (start: string, i: number) => plus(start, i)
export function dbRows() {
  const rows: any[] = []; let id = 1000
  for (const [c, subs] of Object.entries(SUBJECTS)) for (const [, name, , max] of EXAMS) for (const s of subs) rows.push({ rowId: id++, grade: c, gradeLabel: c, subject: s, examName: name, date: '', marks: ['GK', 'CS'].includes(s) && max === 50 ? 25 : max, syllabus: 'Lesson 1; Lesson 2' })
  return rows
}
export function sheetRows(cls: string) {
  const out: any[][] = [['SAPTHAGIRI HIGH SCHOOL'], ['Class ' + cls + ' schedule'], ['Exam Name', 'Maximum Marks', 'Date', 'Day', 'Subject', 'Syllabus']]
  for (const [short, , start, max] of EXAMS) SUBJECTS[cls].forEach((s, i) => { const d = plus(start, i); out.push([short, max, serial(d), DAYS[new Date(d).getUTCDay()], s, 'ignored text']) })
  return out
}
export function workbook(extra: Record<string, any[][]> = {}) {
  const wb = XLSX.utils.book_new()
  for (const c of Object.keys(SUBJECTS).sort((a, b) => (+a || 0) - (+b || 0))) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(extra[c] || sheetRows(c)), c === 'NURSERY' ? 'Nursery' : c)
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Exam Name', 'Maximum Marks', 'Date', 'Day', 'Subject'], ['CT 5', 20, '2026-12-28', 'Monday', 'Maths-1']]), '8')
  return wb
}
