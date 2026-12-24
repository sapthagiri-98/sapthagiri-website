// Admin exams: month chooser, syllabus in the schedule list, lesson picker keeps typed notes. Synthetic data only.
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8'), w = window as any, $ = (s: string) => document.querySelector(s) as any
const settle = () => new Promise((r) => setTimeout(r, 40))
let calls: [string, any[]][], saveOk: boolean, slow: Record<string, number>
const row = (rowId: number, subject: string, syllabus: string) => ({ rowId, grade: '6', gradeLabel: '6', subject, examName: 'Mid Term Examination', date: '2099-01-06', day: '', syllabus, marks: 50, status: syllabus ? 'SCHEDULED' : 'PENDING_SYLLABUS' })
beforeEach(async () => {
  document.documentElement.innerHTML = '<head></head><body><nav id="mobileNav"></nav><nav id="nav"></nav><main><div id="view"></div></main></body>'; w.Portal = undefined; calls = []; saveOk = true; slow = {}; sessionStorage.clear(); w.innerWidth = 1280
  w.fetch = async (_u: string, i: any) => {
    const { fn, args } = JSON.parse(i.body); calls.push([fn, args]); let data: any = null
    if (fn === 'getAdminExamCalendarPayload') { await new Promise((r) => setTimeout(r, slow[args[0]] || 0)); data = { events: { [args[0] + '-06']: [{ rowId: 1, grade: args[0], subject: 'X' }] } } }
    if (fn === 'examGetScheduleTable') data = [row(1, 'Hindi', 'Lesson A; Lesson B; Pages: 4-20'), row(2, 'Maths', '')]
    if (fn === 'examGetScheduleFilters') data = { examNames: [], classes: [] }
    if (fn === 'getSyllabusMasterLessons') data = ['Lesson A', 'Lesson B', 'Lesson C'].map((name, n) => ({ lessonNo: n + 1, name }))
    if (fn === 'examBulkSaveSchedule') data = { success: true, saved: saveOk ? 1 : 0 }
    return { text: async () => JSON.stringify({ ok: true, data }) }
  }
  sessionStorage.setItem('pv2_session', JSON.stringify({ name: 'A', role: 'Management', token: 't', permissions: {} }))
  for (const f of ['config.js', 'portal.js', 'exam-calc.js', 'exam-schedule-import-parser.js', 'exam-schedule-import-ui.js', 'exam-schedule-print.js', 'hall-tickets.js', 'home-dashboard-logic.js', 'teacher-dashboard-logic.js', 'examinations.js']) (0, eval)(read(f))
  await settle()
})
const months = () => calls.filter((c) => c[0] === 'getAdminExamCalendarPayload').map((c) => c[1][0]), nav = '[data-mnav="exCalMonth"] '
describe('month chooser', () => {
  it('arrows cross the year, the grid jumps straight to a month, "This month" returns', async () => {
    const now = w.Portal.thisMonth(); expect($('#exCalMonth').value).toBe(now)
    $(nav + '.ex-mlabel').click(); $(nav + '[data-y="1"]').click(); const y = +now.slice(0, 4) + 1; $(nav + `[data-m="${y}-01"]`).click(); expect(months().at(-1)).toBe(y + '-01'); expect($(nav + '.ex-mlabel').textContent).toContain('Jan ' + y); expect($(nav + '.ex-mpanel').hidden).toBe(true)
    $(nav + '[data-mstep="-1"]').click(); expect(months().at(-1)).toBe(y - 1 + '-12'); $(nav + '.ex-mlabel').click(); $(nav + '.ex-mthis').click(); expect($('#exCalMonth').value).toBe(now)
    expect($('#exCalMonthMob').value).toBe(now); $('[data-mnav="exCalMonthMob"] [data-mstep="1"]').click(); expect($('#exCalMonth').value).toBe($('#exCalMonthMob').value)
  })
  it('a slow answer for a month already left is ignored', async () => {
    const now = w.Portal.thisMonth(); $(nav + '[data-mstep="1"]').click(); const a = $('#exCalMonth').value; $(nav + '[data-mstep="1"]').click(); const b = $('#exCalMonth').value; await settle(); slow[a] = 60
    $(nav + '[data-mstep="-1"]').click(); $(nav + '[data-mstep="1"]').click(); await settle(); await settle(); await settle(); expect(now < a && a < b).toBe(true); expect($('#exCalGrid').textContent).toContain(b); expect($('#exCalGrid').textContent).not.toContain(a)
  })
})
describe('syllabus from the schedule list', () => {
  beforeEach(async () => { $('#exTabs [data-t=schedule]').click(); await settle() })
  const saves = () => calls.filter((c) => c[0] === 'examBulkSaveSchedule').map((c) => c[1][0])
  it('picking lessons keeps typed page numbers; only the syllabus is saved and unsaved dates stay', async () => {
    expect($('[data-syl-row="1"]').textContent).toContain('Lesson A; Lesson B; Pages: 4-20'); expect($('[data-syl-row="2"]').textContent).toContain('Add syllabus')
    $('tr[data-row="2"] .sch-date').value = '2099-01-09'; $('[data-syl-row="1"]').click(); $('#exSylPick').click(); await settle()
    const box = [...document.querySelectorAll('#exPickBody input')] as any[]; expect(box.map((b) => b.checked)).toEqual([true, true, false]); box[0].checked = false; box[2].checked = true; $('#exPickApply').click(); expect($('#exSylText').value).toBe('Lesson B; Lesson C; Pages: 4-20')
    $('#exSylSave').click(); await settle(); expect(saves()).toEqual([[{ rowId: 1, syllabus: 'Lesson B; Lesson C; Pages: 4-20' }]]); expect($('[data-syl-row="1"]').textContent).toContain('Lesson C'); expect($('tr[data-row="2"] .sch-date').value).toBe('2099-01-09'); expect($('#exSylModal').classList.contains('show')).toBe(false)
  })
  it('adding a missing syllabus updates status and readiness; nothing is sent when unchanged; a failed save keeps the window open', async () => {
    expect($('#exSchReadiness').textContent).toContain('1/2'); $('[data-syl-row="1"]').click(); $('#exSylSave').click(); expect(saves()).toHaveLength(0)
    $('[data-syl-row="2"]').click(); $('#exSylText').value = 'Lesson A'; saveOk = false; $('#exSylSave').click(); await settle(); expect($('#exSylModal').classList.contains('show')).toBe(true); expect($('[data-syl-row="2"]').textContent).toContain('Add syllabus')
    saveOk = true; $('#exSylSave').click(); await settle(); expect($('tr[data-row="2"] .sch-status').textContent).toBe('Scheduled'); expect($('#exSchReadiness').textContent).toContain('100%')
  })
})
