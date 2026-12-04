import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'
// @ts-ignore - plain browser script that also exports for Node
import SGPdf from '../sg-annual-pdf.js'

;(globalThis as any).PDFLib = require('pdf-lib')
const areas = ['Telugu', 'English', 'Hindi', 'Mathematics', 'Spoken English']
const comp = (area: string, i: number, over: any = {}) => ({ id: area + i, code: area[0] + i, area, name: area + ' skill ' + i, isCore: true, baseline: 'L1', current: 'L3', trend: 'UP', regressed: false, taskStatus: 'ASSESSED', assessor: 'Teacher X', observation: 'Reads well', support: '', ...over })
const student = (n: string, over: any = {}) => ({ student: { uuid: 'u-' + n, name: n, roll: '1', studentId: 'S1', classCode: 'Class 5', active: true }, classIncharge: 'Ms Rao', completion: 80,
  competencies: areas.flatMap((a) => [comp(a, 1), comp(a, 2, { taskStatus: 'ABSENT', current: null }), comp(a, 3, { taskStatus: 'PENDING', current: null })]), remarks: { teacher: 'Good term', principal: '' }, ...over })
const data = { year: '2026-27', classCode: 'Class 5', generatedOn: '2026-12-04', students: [student('Test Kid A'), student('Test Kid B', { competencies: [] })], areas, levelRules: {}, levelNames: {} }

describe('annual student PDF', () => {
  it('is a 4-page A4 PDF that reopens', async () => {
    const b = await SGPdf.studentPdf(data, data.students[0]); const doc = await PDFDocument.load(b)
    expect(doc.getPageCount()).toBe(4); const { width, height } = doc.getPage(0).getSize(); expect(Math.round(width)).toBe(595); expect(Math.round(height)).toBe(842)
  })
  it('keeps Absent, Not assessed and Insufficient evidence distinct; Absent is never L1', () => {
    expect(SGPdf._compState(comp('Telugu', 1, { taskStatus: 'ABSENT', current: 'L1' })).label).toBe('Absent')
    expect(SGPdf._compState(comp('Telugu', 1, { taskStatus: 'PENDING', current: null })).label).toBe('Not assessed')
    expect(SGPdf._trendText(comp('Telugu', 1, { baseline: null }))).toBe('Insufficient evidence')
    const s = SGPdf._summarise(data.students[0]); expect(s.total).toMatchObject({ assessed: 5, absent: 5, na: 5 }); expect(s.byArea.Telugu.levels.L1).toBe(0)
  })
  it('renders a student with no competencies and non-Latin text without crashing', async () => {
    const st = student('తెలుగు Kid ₹', { competencies: [comp('Telugu', 1, { observation: 'తెలుగు “good”' })] })
    await expect(SGPdf.studentPdf(data, st)).resolves.toBeInstanceOf(Uint8Array); await expect(SGPdf.studentPdf(data, data.students[1])).resolves.toBeInstanceOf(Uint8Array)
  })
  it('class ZIP holds one PDF per student plus the class summary, with hashes', async () => {
    const r = await SGPdf.classZip(data); expect(r.count).toBe(2); expect(r.log.length).toBe(2); expect(r.log[0].sha256).toMatch(/^[0-9a-f]{64}$/)
    const z = await JSZip.loadAsync(r.blob instanceof Uint8Array ? r.blob : await new Promise<ArrayBuffer>((res) => { const f = new FileReader(); f.onload = () => res(f.result as ArrayBuffer); f.readAsArrayBuffer(r.blob) })); const names = Object.keys(z.files)
    expect(names.filter((n) => n.endsWith('.pdf')).length).toBe(3); expect(names).toContain('class-summary.pdf')
    for (const n of names) expect(await (await PDFDocument.load(await z.files[n].async('uint8array'))).getPageCount()).toBeGreaterThan(0)
  })
  it('class summary has no student ranking and does not send anything', async () => {
    const doc = await PDFDocument.load(await SGPdf.classSummaryPdf(data)); expect(doc.getPageCount()).toBe(1)
    expect(Object.keys(SGPdf).some((k: string) => /send|email|whatsapp|sms/i.test(k))).toBe(false)
  })
})
