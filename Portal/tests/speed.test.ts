// @vitest-environment jsdom
// Speed-up: fewer calls, same answers. Everything here runs on synthetic data.
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { teacherHandle, homeHandle } from '../../scripts/home-synthetic'

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8')
const w = window as any
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))

/* ---- browser ---- */
let calls: string[], reply: (fn: string, args: any[]) => any
async function bootPortal(role = 'Teacher', extra: string[] = []) {
  document.documentElement.innerHTML = '<head></head><body><nav id="mobileNav"></nav><nav id="nav"></nav><main><div id="view"></div></main></body>'
  w.Portal = undefined; calls = []
  w.fetch = async (_u: string, init: any) => { const { fn, args } = JSON.parse(init.body); calls.push(fn); let data: any; try { data = await reply(fn, args) } catch (e: any) { return { text: async () => JSON.stringify({ ok: false, error: e.message }) } } return { text: async () => JSON.stringify({ ok: true, data }) } }
  sessionStorage.setItem('pv2_session', JSON.stringify({ name: 'Asha', role, token: 't1', permissions: {} }))
  for (const f of ['config.js', 'portal.js', ...extra]) (0, eval)(read(f))
}
beforeEach(() => { sessionStorage.clear(); localStorage.clear() })

describe('short memory for lists that rarely change', () => {
  it('asks once, forgets after a save, never shares between users, never keeps marks or empty answers', async () => {
    reply = (fn) => fn === 'progressGetClasses' ? ['8', '9'] : fn === 'examGetScheduleFilters' ? { examNames: [], classes: [] } : { ok: 1 }
    await bootPortal(); const P = w.Portal, q = (fn: string, a: any[] = []) => P.api(fn, a, { overlay: false }), n = (fn: string) => calls.filter((c) => c === fn).length
    const first = await q('progressGetClasses'); first.push('changed by page'); expect(await q('progressGetClasses')).toEqual(['8', '9']); expect(n('progressGetClasses')).toBe(1)
    await q('createAdminExam', [{}]); await q('progressGetClasses'); expect(n('progressGetClasses')).toBe(2)
    await q('examGetScheduleFilters'); await q('examGetScheduleFilters'); expect(n('examGetScheduleFilters')).toBe(2)
    await q('marksGetGrid'); await q('marksGetGrid'); expect(n('marksGetGrid')).toBe(2)
    sessionStorage.setItem('pv2_session', JSON.stringify({ name: 'B', role: 'Teacher', token: 't2' })); await q('progressGetClasses'); expect(n('progressGetClasses')).toBe(3)
    P.Session.clear(); expect(sessionStorage.getItem('pv2_ref')).toBeNull()
  })
})

const EXAM = ['exam-calc.js', 'exam-schedule-import-parser.js', 'exam-schedule-import-ui.js', 'exam-schedule-print.js', 'hall-tickets.js', 'home-dashboard-logic.js', 'teacher-dashboard-logic.js', 'examinations.js']
describe('staff Examinations page', () => {
  it('opens with one exams call and shows upcoming, syllabus and marks still to enter', async () => {
    reply = (fn, a) => teacherHandle(fn, a) ?? homeHandle(fn, a) ?? null
    await bootPortal('Teacher', EXAM); await settle()
    expect(calls.filter((c) => c !== 'fuWhoAmI')).toEqual(['getTeacherExamsHome'])
    expect(document.querySelectorAll('#exUpcoming .ex-upchip')).toHaveLength(2)
    expect(document.querySelectorAll('#exPendingBanner .ex-attchip.mk')).toHaveLength(1); expect(document.querySelector('#exPendingBanner .ex-attchip.mk')!.textContent).toContain('Maths')
    expect(document.querySelectorAll('#exPendingBanner .ex-attchip.syl').length).toBeGreaterThan(0); expect(document.querySelectorAll('#exCalGrid .ex-calnum').length).toBeGreaterThan(27)
  })
  it('lists only exams with a date; those without are behind a button and still open the lesson picker', async () => {
    const ex = (rowId: number, date: string, examName: string) => ({ rowId, examName, grade: '1', subject: 'Telugu', date, hasSyllabus: false, lessons: [] })
    let assigned: any[] = [ex(1, '2099-01-06', 'Formative Assessment 3'), ex(2, '', 'Formative Assessment 4'), ex(3, '', 'Summative Assessment 2')]
    const start = async () => { reply = (fn, a) => fn === 'getTeacherExamsHome' ? { ...teacherHandle(fn, a), assigned } : teacherHandle(fn, a) ?? homeHandle(fn, a) ?? null; await bootPortal('Teacher', EXAM); await settle() }
    const chips = () => [...document.querySelectorAll('#exPendingBanner .ex-attchip.syl small')].map((x) => x.textContent), btn = () => document.getElementById('exUndatedBtn')!
    await start(); expect(chips()).toEqual(['6 Jan']); expect(document.querySelector('#exPendingBanner .ex-attlab i')!.textContent).toBe('1'); expect(btn().textContent).toContain('Show 2 without a date')
    btn().click(); expect(chips()).toEqual(['6 Jan', 'FA-4', 'SA-2']); (document.querySelector('[data-syl="2"]') as HTMLElement).click(); expect(calls).toContain('getSyllabusMasterLessons')
    btn().click(); expect(chips()).toEqual(['6 Jan'])
    assigned = assigned.slice(1); await start(); expect(chips()).toEqual([]); expect(document.querySelector('#exPendingBanner')!.textContent).toContain('Added for all exams with a date')
  })
  it('a failed load shows the error, never "all caught up" and never an endless "Checking"', async () => {
    reply = (fn) => { if (fn === 'getTeacherExamsHome') throw new Error('No connection'); return null }
    await bootPortal('Teacher', EXAM); await settle()
    expect(document.querySelector('#exCalGrid')!.textContent).toContain('No connection'); expect((document.querySelector('#exPendingBanner') as HTMLElement).style.display).toBe('none')
  })
})

describe('light pages', () => {
  it('uses the small logo on screen and connects to the server early on every page', () => {
    const portal = read('portal.js'); expect(portal).not.toContain('src="header-logo.png"'); expect(portal).toMatch(/f-logo" loading="lazy"/)
    expect(fs.statSync(path.resolve(__dirname, '../header-logo-web.webp')).size).toBeLessThan(30000)
    for (const f of fs.readdirSync(path.resolve(__dirname, '..')).filter((x) => x.endsWith('.html') && read(x).includes('portal.js'))) expect([f, /rel="preconnect" href="https:\/\/denmdonkbmcmqfxlunpy\.supabase\.co" crossorigin/.test(read(f))]).toEqual([f, true])
  })
})
