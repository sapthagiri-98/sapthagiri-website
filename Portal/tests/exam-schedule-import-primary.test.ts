// Nursery to Class 5 in the exam schedule import: match exams already in the portal and set only their dates.
import { describe, it, expect, beforeEach } from 'vitest'
import * as XLSX from 'xlsx'
import Parser from '../exam-schedule-import-parser.js'
import { workbook, dbRows, sheetRows, SUBJECTS, dateOf } from './helpers/primary-schedule'
const g = globalThis as any
g.ExamScheduleImportParser = Parser
const parse = (rows: any[][], cls = '3', merges?: any[]) => { const ws = XLSX.utils.aoa_to_sheet(rows); if (merges) ws['!merges'] = merges; return (Parser as any).parseScheduleWorkbook({ SheetNames: [cls], Sheets: { [cls]: ws } }) }
const H = ['Exam Name', 'Maximum Marks', 'Date', 'Day', 'Subject']
const total = Object.values(SUBJECTS).reduce((n, s) => n + s.length * 3, 0)

describe('reading the workbook', () => {
  it('finds every class sheet, however it is named', () => {
    const c = (Parser as any).classFromSheetName
    for (const [n, want] of Object.entries({ Nursery: 'Nursery', NUR: 'Nursery', 'L.K.G': 'LKG', 'LKG Class': 'LKG', 'U K G': 'UKG', '1': 'Grade 1', 'Class - 2': 'Grade 2', '3rd Class': 'Grade 3', 'Std 4': 'Grade 4', 'Class V': 'Grade 5', X: 'Grade 10', '10': 'Grade 10' })) expect([n, c(n)]).toEqual([n, want])
    for (const n of ['Teachers', '11', 'LKG & UKG', '1 to 5', 'Sheet1']) expect([n, c(n)]).toEqual([n, null])
    expect((Parser as any).parseScheduleWorkbook(workbook()).classSheetsFound.map((x: any) => x.className)).toHaveLength(9)
  })
  it('accepts only FA 1-4 and SA 1-2 below Class 6', () => {
    const r = parse([H, ['FA 1', 50, '2027-01-04', 'Monday', 'Maths'], ['CT 1', 20, '2027-01-04', 'Monday', 'Maths'], ['Mid Term', 50, '2027-01-04', 'Monday', 'Maths']]).records
    expect(r.map((x: any) => x.isValid)).toEqual([true, false, false]); expect(r[1].errors[0]).toContain('not used for Nursery to Class 5')
    expect(parse([H, ['CT 1', 20, '2027-01-04', 'Monday', 'Maths']], '8').records[0].isValid).toBe(true)
  })
  it('understands merged cells, blank marks, no marks column, two subjects in one paper and short years', () => {
    const m = parse([H, ['FA 3', null, '2027-01-04', 'Monday', 'E.V.S'], [null, null, null, null, 'General Knowledge'], [null, null, null, null, 'Computer']], '3', [0, 2, 3].map((c) => ({ s: { r: 1, c }, e: { r: 3, c } })))
    expect(m.records.map((x: any) => [x.examName, x.date, x.subject, x.isValid])).toEqual(['EVS', 'GK', 'CS'].map((s) => ['Formative Assessment 3', '2027-01-04', s, true]))
    const n = parse([['Exam', 'Date', 'Day', 'Subject'], ['SA-2', '07.01.27', 'Thursday', 'GK & CS'], ['SA-2', '8th Jan 2027', 'Friday', 'Coloring']]).records
    expect(n.map((x: any) => [x.date, x.subject, x.isValid, x.dayWarning])).toEqual([['2027-01-07', 'GK', true, ''], ['2027-01-07', 'CS', true, ''], ['2027-01-08', 'Colouring', true, '']])
  })
})
describe('matching with the portal', () => {
  it('sets only dates: different marks in the sheet never replace the portal marks', () => {
    const r = (Parser as any).reconcileSchedule((Parser as any).parseScheduleWorkbook(workbook()).records.filter((x: any) => x.grade !== 'Grade 8'), dbRows())
    expect(r.summary).toEqual({ total, newCount: 0, changedCount: total, unchangedCount: 0, invalidCount: 0 })
    expect(r.changedRecords.every((c: any) => c.dateOnly && c.diffs.length === 1 && c.diffs[0].field === 'Date')).toBe(true)
    const again = dbRows().map((row) => ({ ...row, date: r.changedRecords.find((c: any) => c.rowId === row.rowId).record.date }))
    expect((Parser as any).reconcileSchedule(parse(sheetRows('3')).records, again).summary.unchangedCount).toBe(21)
  })
  it('never guesses: conflicting dates, missing dates and unknown subjects are held back', () => {
    const rows = [H, ['FA 3', 50, '2027-01-04', 'Monday', 'Maths'], ['FA 3', 50, '2027-01-05', 'Tuesday', 'Mathematics'], ['FA 4', 50, '', '', 'Maths'], ['FA 3', 50, '2027-01-06', 'Wednesday', 'Mathss'], ['FA 1', '', '2027-01-06', 'Wednesday', 'Maths']]
    const r = (Parser as any).reconcileSchedule(parse(rows).records, dbRows())
    expect(r.changedRecords.map((c: any) => c.record.date)).toEqual(['2027-01-04']); expect(r.newRecords.map((x: any) => [x.record.subject, x.unsure])).toEqual([['Mathss', true]])
    expect(r.invalidRecords.map((x: any) => x.errors.join()).join('\n')).toMatch(/another date[\s\S]*|Missing date/); expect(r.summary.invalidCount).toBe(3)
  })
})
describe('the whole import', () => {
  let calls: [string, any[]][]
  beforeEach(async () => {
    document.body.innerHTML = ''; calls = []; window.alert = (m: any) => { throw new Error('alert: ' + m) }
    g.Portal = (window as any).Portal = { esc: (s: any) => String(s ?? ''), api: async (fn: string, args: any[]) => { calls.push([fn, args]); return fn === 'examGetScheduleTable' ? dbRows() : fn === 'examBulkSaveSchedule' ? { success: true, saved: args[0].length } : { success: true } } }
    ;(window as any).XLSX = g.XLSX = (XLSX as any).read ? XLSX : (XLSX as any).default
    ;(window as any).ExamScheduleImportUI = undefined
    const fs = await import('node:fs'), path = await import('node:path'); (0, eval)(fs.readFileSync(path.resolve(__dirname, '../exam-schedule-import-ui.js'), 'utf8'))
  })
  const until = async (f: () => any) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); return f() }
  it('uploads, reviews and saves dates only, leaving a doubtful subject unticked', async () => {
    const data = XLSX.write(workbook({ 5: sheetRows('5').concat([['FA 3', 50, '2027-01-20', 'Wednesday', 'Abacuss']]) }), { type: 'array', bookType: 'xlsx' })
    ;(window as any).FileReader = g.FileReader = class { onload: any; readAsArrayBuffer() { setTimeout(() => this.onload({ target: { result: data } })) } }
    let done: any; (window as any).ExamScheduleImportUI.open((r: any) => { done = r })
    const input = document.getElementById('exWizFileInput')!; Object.defineProperty(input, 'files', { value: [new File([data], 'All classes.xlsx')] }); input.dispatchEvent(new Event('change'))
    expect(await until(() => document.querySelectorAll('.ex-class-card').length)).toBe(9); document.getElementById('exWizProceedToReview')!.click()
    await until(() => document.getElementById('exWizConfirmImport')); expect(document.querySelectorAll('.ex-changed-chk')).toHaveLength(total); expect(document.querySelectorAll('.ex-new-chk')).toHaveLength(2)
    expect(document.getElementById('exWizStepReview')!.textContent).toContain('Grade 5 has no exams in this subject'); document.getElementById('exWizConfirmImport')!.click(); await until(() => done)
    const saves = calls.filter((c) => c[0] === 'examBulkSaveSchedule').flatMap((c) => c[1][0]); expect(saves).toHaveLength(total); expect(new Set(saves.map((u: any) => u.rowId)).size).toBe(total)
    expect(saves.every((u: any) => Object.keys(u).sort().join() === 'date,rowId')).toBe(true) // never marks, never syllabus
    const nursery = dbRows().find((r) => r.grade === 'NURSERY' && r.subject === 'Maths' && r.examName === 'Formative Assessment 4'); expect(saves.find((u: any) => u.rowId === nursery.rowId).date).toBe(dateOf('2027-02-15', 1))
    expect(calls.filter((c) => c[0] === 'createAdminExam').map((c) => c[1][0].subject)).toEqual(['Maths-1']); expect(done.message).toContain('updated ' + total)
  })
})
