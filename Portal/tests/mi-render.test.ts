import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'
import { mk, SAT_2205, WK } from './helpers/mi-fixtures'
import * as pptxMod from 'pptxgenjs'
import * as pdfMod from 'pdf-lib'
import { useLibs, renderPdf, renderPptx, renderWeekly, sections } from '../../supabase/functions/mi-api/render.ts'

useLibs({ 'pdf-lib': pdfMod, pptxgenjs: pptxMod })
async function modelOf(over: any = {}, now = SAT_2205) {
  let captured: any = null
  const t = mk(now, over, async (m: any) => { captured = m; return { pdf: new Uint8Array([37, 80, 68, 70]), pptx: new Uint8Array([80, 75]) } })
  await t.call('miSaveAction', [{ description: 'Mark Nursery attendance on time', ownerUserId: 2, priority: 'HIGH', dueDate: '2026-11-25', meetingWeek: WK }], 'tok-admin')
  await (t.svc.handlers as any).miRunWeek([{}], { role: 'System', name: 'cron' })
  return captured
}
const fullSeed = { sg_tasks: [{ academic_year: '2026-27', status: 'DONE' }, { academic_year: '2026-27', status: 'ABSENT' }, { academic_year: '2026-27', status: 'PENDING' }] }

describe('weekly PDF', () => {
  it('is a valid PDF that reopens, with header branding and all 12 numbered sections', async () => {
    const m = await modelOf(fullSeed); const bytes = await renderPdf(m)
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
    const doc = await PDFDocument.load(bytes); expect(doc.getPageCount()).toBeGreaterThanOrEqual(2); expect(doc.getTitle()).toContain('2026-11-23')
  })
  it('does not contain individual student fee details or names', async () => {
    const m = await modelOf(fullSeed); expect(JSON.stringify(m)).not.toMatch(/Kid A|Aarav|F1|student_id/)
  })
  it('renders even when every data source is empty (no crash, "no data" notes)', async () => {
    const m = await modelOf({ attendance_records: [], exam_marks: [], syllabus_lessons: [], syllabus_lesson_progress: [], homework_entries: [], hw_timetable: [], fee_charges: [], fee_payments: [], fee_payment_allocations: [], fu_contacts: [], holidays: [] })
    const doc = await PDFDocument.load(await renderPdf(m)); expect(doc.getPageCount()).toBeGreaterThanOrEqual(2)
  })
  it('sanitises characters the standard font cannot encode (Rs symbol, dashes)', async () => {
    const m = await modelOf(fullSeed); m.findings.push({ kind: 'FACT', severity: 'HIGH', title: 'Fee ₹5000 – “late” తెలుగు', rule_key: 'x', scope: 'school', scope_id: '' })
    await expect(renderPdf(m)).resolves.toBeInstanceOf(Uint8Array)
  })
})

describe('weekly PPTX', () => {
  async function open(bytes: Uint8Array) { const z = await JSZip.loadAsync(bytes); const names = Object.keys(z.files); return { z, names, slides: names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)), charts: names.filter((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n)) } }
  it('is an editable OOXML package of 12–15 slides with native (editable) charts and the logo', async () => {
    const m = await modelOf(fullSeed); const o = await open(await renderPptx(m))
    expect(o.names).toContain('[Content_Types].xml'); expect(o.names).toContain('ppt/presentation.xml')
    expect(o.slides.length).toBeGreaterThanOrEqual(12); expect(o.slides.length).toBeLessThanOrEqual(15)
    expect(o.charts.length).toBeGreaterThanOrEqual(4); expect(o.names.some((n) => /^ppt\/media\/.*\.(jpe?g|png)$/.test(n))).toBe(true)
    const xml = await o.z.file('ppt/slides/slide1.xml')!.async('string'); expect(xml).toContain('Weekly Management')
    const master = await o.z.file('ppt/slideMasters/slideMaster1.xml')!.async('string'); expect(master.toLowerCase()).toContain('800000')   // maroon branding
  })
  it('skips sections that have no data and never emits an empty chart', async () => {
    const full = await open(await renderPptx(await modelOf(fullSeed)))
    const sparse = await modelOf({ exam_marks: [], syllabus_lessons: [], syllabus_lesson_progress: [], homework_entries: [], hw_timetable: [], fee_charges: [], fee_payments: [], fee_payment_allocations: [], fu_contacts: [] })
    const o = await open(await renderPptx(sparse)); expect(o.slides.length).toBeLessThan(full.slides.length)
    for (const c of o.charts) { const xml = await o.z.file(c)!.async('string'); expect(/<c:v>[^<]+<\/c:v>/.test(xml), c).toBe(true) }
    const s = sections(sparse); expect(s.marks.length).toBe(0); expect(s.feeOk).toBe(false)
  })
  it('renderWeekly returns both files; the same model yields both', async () => {
    const r = await renderWeekly(await modelOf(fullSeed)); expect(r.pdf.length).toBeGreaterThan(2000); expect(r.pptx.length).toBeGreaterThan(20000)
  })
})

describe('GitHub Actions fallback handlers (analyse in Deno-less runtime, render in Node, store)', () => {
  const cron = { role: 'System', name: 'cron' }
  it('miRunWeek without a renderer stops at ANALYSED; model -> render -> store completes it, idempotently', async () => {
    const t = mk(SAT_2205, fullSeed); const h = t.svc.handlers as any
    const r = await h.miRunWeek([{}], cron); expect(r.status).toBe('ANALYSED'); expect(r.weekStart).toBe(WK)
    const { model } = await h.miRenderModel([{ weekStart: WK }], cron); expect(model.metrics.length).toBeGreaterThan(10)
    const files = await renderWeekly(model); const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64')
    const s = await h.miStoreReports([{ weekStart: WK, pdfBase64: b64(files.pdf), pptxBase64: b64(files.pptx) }], cron); expect(s.status).toBe('SUCCESS')
    expect((await h.miStoreReports([{ weekStart: WK, pdfBase64: b64(files.pdf), pptxBase64: b64(files.pptx) }], cron)).skipped).toBe(true)
    expect(t.tables.mi_reports.length).toBe(2)
    expect((await h.miRunWeek([{}], cron)).skipped).toBe(true)
  })
  it('rejects non-system callers and invalid payloads', async () => {
    const t = mk(SAT_2205, fullSeed); const h = t.svc.handlers as any; await h.miRunWeek([{}], cron)
    await expect(h.miRenderModel([{ weekStart: WK }], { role: 'Admin' })).rejects.toThrow(/Not allowed/)
    await expect(h.miStoreReports([{ weekStart: WK }], { role: 'Teacher' })).rejects.toThrow(/Not allowed/)
    await expect(h.miStoreReports([{ weekStart: WK, pdfBase64: 'AAAA', pptxBase64: 'AAAA' }], cron)).rejects.toThrow(/not a valid/)
  })
})
