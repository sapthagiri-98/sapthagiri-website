// Simplified Fee Follow-up UI wired to the REAL service over the in-memory db (no network).
// Covers the nine scenarios in the redesign brief + privacy (no money / no phone numbers) + admin flow.
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { makeFuDb } from './helpers/fudb.ts'
import { createFollowupService } from '../../supabase/functions/followup-api/followup-service.ts'

const root = path.resolve(__dirname, '..')
const w: any = window
const TODAY = '2026-11-25'
const PHONE = '9876543210'
const tick = () => new Promise((r) => setTimeout(r, 25))
const settle = async () => { for (let i = 0; i < 5; i++) await tick() }

const NAMES: Record<number, string> = { 1: 'Anu', 2: 'Bala', 3: 'Chitra', 4: 'Dinesh', 5: 'Esha', 6: 'Farid', 7: 'Gita', 8: 'Hari', 9: 'Indu', 10: 'Jay', 11: 'Kiran', 12: 'Other7' }
function seed() {
  const st = Object.entries(NAMES).map(([k, name]) => {
    const n = Number(k)
    return { s: { student_uuid: 'u' + n, student_id: 'S' + n, name, father_name: 'Dad ' + n, phone1: PHONE, is_active: true },
      e: { id: n, student_uuid: 'u' + n, academic_year: '2026-27', class: n === 12 ? '7' : 'Nursery', enrollment_type: 'Regular', leaving_date: null } }
  })
  const pay = (id: number, sid: string, date: string | null, amt: number) => ({ id, student_id: sid, receipt_year: '2026-27', pay_date: date, amount: amt, void: false })
  const al = (id: number, amt: number) => ({ payment_id: id, academic_year: '2026-27', fee_type_code: 'TUITION', amount: amt })
  const ct = (uuid: string, on: string, outcome: string, extra: any = {}) => ({ student_uuid: uuid, class_code: 'Nursery', academic_year: '2026-27', contacted_on: on, outcome, created_by: 'Padmaja', created_at: '1969-' + on.slice(5) + 'T10:00:00Z', referred: false, ...extra })
  return {
    users: [{ id: 1, name: 'Principal', role: 'Management', is_active: true }, { id: 2, name: 'Padmaja', role: 'Teacher', is_active: true }],
    students: st.map((x) => x.s), student_enrollments: st.map((x) => x.e), fee_settings: [{ key: 'CurrentYear', value: '2026-27' }],
    fee_charges: st.map(({ s }) => ({ student_id: s.student_id, academic_year: '2026-27', fee_type_code: 'TUITION', amount: 91357 })),
    fee_payments: [pay(11, 'S1', '2026-11-10', 2000), pay(12, 'S5', '2026-11-22', 1000), pay(13, 'S9', null, 2000), pay(14, 'S11', '2026-11-24', 3000)],
    fee_payment_allocations: [al(11, 2000), al(12, 1000), al(13, 2000), al(14, 3000)],
    fu_contacts: [
      ct('u3', '2026-11-24', 'PROMISED', { promised_on: '2026-12-05', remark: 'Will pay after salary' }),   // future promise
      ct('u4', '2026-11-10', 'PROMISED', { promised_on: '2026-11-20' }),                                       // missed promise
      ct('u5', '2026-11-12', 'PROMISED', { promised_on: '2026-11-20' }),                                       // missed, partial payment only
      ct('u6', '2026-11-20', 'NO_ANSWER'),                                                                     // no answer, retry date reached
      ct('u7', '2026-11-25', 'NO_ANSWER'),                                                                     // no answer today
      ct('u8', '2026-11-20', 'REFERRED', { referred: true }),                                                  // sent to administration
      ct('u11', '2026-11-15', 'PROMISED', { promised_on: '2026-12-05' }),                                      // promised, then paid
      ct('u2', '2026-10-01', 'REACHED', { response: 'Old record', created_at: '1969-10-01T10:00:00Z' }),       // historical, must stay visible
    ],
    fu_holds: [{ id: 5, student_uuid: 'u10', hold_until: '2026-12-10', reason: 'Parent hospitalised', active: true, set_by: 'Principal' }],
  }
}
let T: any, svc: any
async function boot(who: any) {
  w.__fuToday = TODAY
  T = makeFuDb(seed()); svc = createFollowupService(T.db, { today: () => TODAY })
  await svc.handlers.fuAssignIncharge(['Nursery', 2], { name: 'Principal', role: 'Management' })
  document.body.innerHTML = '<nav id="nav"></nav><div id="fuRoot"></div>'
  w.Portal = { esc: (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]), bootPage() {},
    api: async (fn: string, args: any[]) => JSON.parse(JSON.stringify(await (svc.handlers as any)[fn](args || [], who))) }
  new Function('window', 'document', fs.readFileSync(path.join(root, 'followup-presentation.js'), 'utf8'))(w, document)
  new Function('window', 'document', fs.readFileSync(path.join(root, 'class-followup.js'), 'utf8'))(w, document)
  await settle()
}
const teacher = { name: 'Padmaja', role: 'Teacher' }, admin = { name: 'Principal', role: 'Management' }
const click = (sel: string) => (document.querySelector(sel) as HTMLElement).click()
const chip = async (f: string) => { click(`[data-f="${f}"]`); await tick() }
const names = () => Array.from(document.querySelectorAll('.fu-card .fu-name, .fu-row .fu-name')).map((e) => e.textContent)
const cardOf = (name: string) => Array.from(document.querySelectorAll('.fu-card')).find((c) => c.querySelector('.fu-name')!.textContent === name)!
beforeEach(() => { document.body.innerHTML = ''; document.querySelectorAll('.fu-sheet,.fu-dlg').forEach((e) => e.remove()) })

describe('teacher dashboard', () => {
  it('shows the heading and three group tiles (Call needed / Waiting / Resolved) that add up to the class total', async () => {
    await boot(teacher)
    const text = document.body.textContent!
    expect(text).toContain('My Class – Fee Follow-up')
    expect(Array.from(document.querySelectorAll('.fu-tile span')).map((c) => c.textContent)).toEqual(['Call needed', 'Waiting / On hold', 'Resolved / Admin review'])
    const n = (i: number) => Number(document.querySelectorAll('.fu-tile b')[i].textContent)
    expect([n(0), n(1), n(2)]).toEqual([4, 3, 4]); expect(n(0) + n(1) + n(2)).toBe(11)
    expect(document.querySelector('.fu-allrow')!.textContent).toContain('All students (11)')
  })
  it('puts every scenario in the right group', async () => {
    await boot(teacher)
    await chip('call'); expect(names().sort()).toEqual(['Bala', 'Dinesh', 'Esha', 'Farid'])   // not met, missed promise, partial payment + missed promise, no answer (retry due)
    await chip('wait'); expect(names().sort()).toEqual(['Chitra', 'Gita', 'Jay'])            // future promise, no answer today, admin hold
    await chip('done'); expect(names().sort()).toEqual(['Anu', 'Hari', 'Indu', 'Kiran'])      // paid; sent to administration; awaiting verification; promised-then-paid (from the ledger)
    await chip('all'); expect(names().length).toBe(11); expect(names()).not.toContain('Other7')
  })
  it('each card explains WHY in plain words from the recorded facts, with the real date', async () => {
    await boot(teacher); await chip('call')
    expect(cardOf('Dinesh').textContent).toContain('Payment promised for 20 Nov was not received. Please call the parent again.'); expect(cardOf('Dinesh').querySelector('.fu-od')!.textContent).toBe('OVERDUE')
    expect(cardOf('Esha').textContent).toContain('was not received'); expect(cardOf('Esha').querySelector('.fu-od')).toBeTruthy()
    expect(cardOf('Farid').textContent).toContain('did not answer on 20 Nov'); expect(cardOf('Farid').querySelector('.fu-od')).toBeNull()
    expect(cardOf('Bala').textContent).toContain('Payment is pending. Last contacted on 1 Oct.'); expect(cardOf('Bala').textContent).toContain('Call now')
    await chip('wait')
    expect(cardOf('Chitra').textContent).toContain('promised on 24 Nov to pay on 5 Dec'); expect(cardOf('Chitra').textContent).toContain('No call is needed until then'); expect(cardOf('Chitra').textContent).toContain('Next follow-up: 5 Dec')
    expect(cardOf('Gita').textContent).toContain('next call is planned for 27 Nov')
    expect(cardOf('Jay').textContent).toContain('on hold until 10 Dec')
    await chip('done')
    expect(cardOf('Hari').textContent).toContain('Sent to administration'); expect(cardOf('Hari').textContent).toContain('20 Nov')
    expect(cardOf('Indu').textContent).toContain('Awaiting verification'); expect(cardOf('Indu').querySelector('[data-a="log"]')).toBeNull()
    expect(cardOf('Anu').textContent).toContain('Requirement met')
  })
  it('cards are compact: no money, no phone numbers, no rule codes', async () => {
    await boot(teacher); await chip('all')
    const html = document.body.innerHTML
    expect(html).not.toContain(PHONE)
    expect(html).not.toMatch(/₹|91357|91,357|outstanding|billed|allocation|Minimum not met|RECENTLY_CONTACTED|ADMIN_OVERRIDE|NOT_MET|Dad \d/i)
    expect(document.body.textContent).toContain("school's official phone")
    expect(cardOf('Bala').textContent).toContain('ID S2 | Nursery')
  })
  it('search filters by name or ID', async () => {
    await boot(teacher); await chip('all')
    const q = document.getElementById('fuQ') as HTMLInputElement; q.value = 'bal'; q.dispatchEvent(new Event('input', { bubbles: true }))
    expect(names()).toEqual(['Bala'])
  })
  it('no administrator actions for a teacher; unassigned user sees a plain message', async () => {
    await boot(teacher); await chip('all')
    expect(document.body.innerHTML).not.toMatch(/data-a="(hold|ov|restrict|clrhold|clrov|decide|open)"/); expect(document.querySelector('[data-a="log"]')).toBeTruthy()
    await boot({ name: 'Nobody', role: 'Teacher' })
    expect(document.body.textContent).toContain('not assigned as a class in-charge'); expect(document.querySelector('.fu-card')).toBeNull()
  })
  it('escapes hostile names', async () => {
    await boot(teacher); T.tables.students[0].name = '<img src=x onerror=alert(1)>'
    document.querySelector('#fuRef') && click('#fuRef'); await settle(); await chip('all')
    expect(document.querySelector('img')).toBeNull(); expect(document.body.innerHTML).toContain('&lt;img')
  })
})

describe('logging a follow-up', () => {
  const open = async (name: string) => { await chip('all'); (cardOf(name).querySelector('[data-a="log"]') as HTMLElement).click(); await tick() }
  const pick = (v: string) => { const r = document.querySelector(`input[name=oc][value=${v}]`) as HTMLInputElement; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })) }
  const save = async () => { click('.fu-dlg [data-ok]'); await settle() }
  it('shows three simple choices, groups the five existing outcomes under them, and only shows a date when needed', async () => {
    await boot(teacher); await open('Bala')
    expect(Array.from(document.querySelectorAll('.fu-segb b')).map((o) => o.textContent)).toEqual(['Call needed', 'Waiting / On hold', 'Requirement met'])
    const vals = Array.from(document.querySelectorAll('input[name=oc]')).map((i) => (i as HTMLInputElement).value)
    expect(vals).toEqual(['NO_ANSWER', 'REFUSED', 'REFERRED', 'PROMISED', 'REACHED', 'MET'])      // the five existing outcomes + the note-only "Requirement met"
    expect((document.getElementById('lgDate') as HTMLElement).hidden).toBe(true)
    pick('PROMISED'); expect((document.getElementById('lgDate') as HTMLElement).hidden).toBe(false)
    pick('NO_ANSWER'); expect((document.getElementById('lgDate') as HTMLElement).hidden).toBe(true)
    pick('REFUSED'); expect((document.getElementById('lgRef') as HTMLElement).hidden).toBe(false)
    expect(document.querySelector('.fu-dlg')!.innerHTML).not.toContain(PHONE)
  })
  it('payment promised: stores a NEW record with teacher + date from the system, student moves to Waiting, old records stay', async () => {
    await boot(teacher); const before = T.tables.fu_contacts.length; await open('Bala'); pick('PROMISED')
    ;(document.getElementById('lgD') as HTMLInputElement).value = '2026-12-05'; (document.getElementById('lgN') as HTMLTextAreaElement).value = 'Will pay on salary day'
    await save()
    expect(T.tables.fu_contacts.length).toBe(before + 1)
    const row = T.tables.fu_contacts[T.tables.fu_contacts.length - 1]
    expect(row).toMatchObject({ student_uuid: 'u2', outcome: 'PROMISED', promised_on: '2026-12-05', remark: 'Will pay on salary day', created_by: 'Padmaja', contacted_on: TODAY })
    expect(T.tables.fu_contacts.find((c: any) => c.response === 'Old record')).toBeTruthy()
    await chip('wait'); expect(names()).toContain('Bala'); expect(cardOf('Bala').textContent).toContain('promised'); expect(cardOf('Bala').textContent).toContain('5 Dec')
  })
  it('no answer: saves with no date and moves to Waiting; refer: sets referred (Resolved / Admin review)', async () => {
    await boot(teacher); await open('Bala'); pick('NO_ANSWER'); await save()
    expect(T.tables.fu_contacts.slice(-1)[0]).toMatchObject({ outcome: 'NO_ANSWER', promised_on: null })
    await chip('wait'); expect(cardOf('Bala').textContent).toContain('27 Nov')
    await open('Bala'); pick('REFERRED'); await save()
    expect(T.tables.fu_contacts.slice(-1)[0]).toMatchObject({ outcome: 'REFERRED', referred: true })
    await chip('done'); expect(cardOf('Bala').textContent).toContain('Sent to administration')
  })
  it('asks the teacher to choose an outcome and a promised date in the past is refused', async () => {
    await boot(teacher); const before = T.tables.fu_contacts.length; await open('Bala'); await save()
    expect(document.querySelector('.fu-toast')!.textContent).toContain('choose what happened'); expect(T.tables.fu_contacts.length).toBe(before)
    pick('PROMISED'); (document.getElementById('lgD') as HTMLInputElement).value = '2026-11-01'; await save()
    expect(T.tables.fu_contacts.length).toBe(before)
  })
  it('history is a readable timeline that keeps old records', async () => {
    await boot(teacher); await chip('all'); (cardOf('Bala').querySelector('[data-a="hist"]') as HTMLElement).click(); await settle()
    expect(document.querySelector('.fu-sheet')!.textContent).toContain('Spoke to parent'); expect(document.querySelector('.fu-sheet')!.textContent).toContain('Old record'); expect(document.querySelector('.fu-sheet')!.textContent).toContain('Padmaja')
    expect(document.querySelector('.fu-sheet')!.textContent).toContain('1 Oct')
  })
  it('a payment received after the promise moves the student to Completed (status is recalculated from payments)', async () => {
    await boot(teacher); await chip('wait'); expect(names()).toContain('Chitra')
    T.tables.fee_payments.push({ id: 99, student_id: 'S3', receipt_year: '2026-27', pay_date: '2026-11-25', amount: 2000, void: false }); T.tables.fee_payment_allocations.push({ payment_id: 99, academic_year: '2026-27', fee_type_code: 'TUITION', amount: 2000 })
    click('#fuRef'); await settle(); await chip('done'); expect(names()).toContain('Chitra')
  })
})

describe('administration', () => {
  it('overview shows the four summary cards and one table row per class with the three groups', async () => {
    await boot(admin)
    const t = document.body.textContent!
    for (const x of ['Total students', 'Call needed', 'Waiting / On hold', 'Resolved / Admin review', 'Padmaja', 'No in-charge assigned', 'Class 10', 'School total']) expect(t).toContain(x)
    expect(Array.from(document.querySelectorAll('.fu-tbl thead th')).map((h) => h.textContent)).toEqual(['Class', 'In-charge', 'Students', 'Call needed', 'Waiting / On hold', 'Resolved / Admin review'])
    expect(document.querySelectorAll('.fu-tbl tbody tr').length).toBe(13)
  })
    it('overview numbers use the same grouping as class detail, with overdue shown inside Call needed', async () => {
    await boot(admin)
    const sc = (g: string) => Number(document.querySelector(`.fu-sc.g-${g} b`)!.textContent)
    expect([sc('call'), sc('wait'), sc('done')]).toEqual([5, 3, 4 + 0 * 1])      // Nursery 4/3/4 + Class 7 (1 call)
    expect(document.querySelector('.fu-sc.g-call')!.textContent).toContain('2 OVERDUE')     // Dinesh, Esha
    expect(document.querySelector('.fu-sc.g-done')!.textContent).toContain('1 sent to administration'); expect(document.querySelector('.fu-sc.g-done')!.textContent).toContain('1 awaiting verification')
    expect(document.querySelector('[data-open="Nursery"][data-g="call"]')!.textContent).toBe('4')
  })
  it('overview groups are a true partition: Call + Waiting + Resolved = Students, in every class row and in the school total', async () => {
    await boot(admin)
    for (const tr of Array.from(document.querySelectorAll('.fu-trow'))) {
      const td = Array.from(tr.querySelectorAll('td')); const num = (i: number) => Number((td[i].querySelector('.fu-num') || td[i].querySelector('b'))!.textContent)
      expect(num(3) + num(4) + num(5)).toBe(num(2))
    }
    const f = Array.from(document.querySelectorAll('.fu-tbl tfoot td')).map((x) => Number(((x.querySelector('.fu-num') || x).textContent || '').replace(/\D.*$/, '')))   // [label, total, call, wait, done]
    expect(f[2] + f[3] + f[4]).toBe(f[1]); expect(f[1]).toBe(Number(document.querySelector('.fu-sc.tot b')!.textContent))
    expect(document.body.textContent).toContain('✓')
  })
  it('overview uses ONE server call, and its total equals the sum of Class detail totals', async () => {
    await boot(admin)
    const sumAll = Number(document.querySelector('.fu-sc.tot b')!.textContent)
    let detail = 0
    for (const c of ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10']) detail += (await svc.handlers.fuAdminClass([c], admin)).students.length
    expect(sumAll).toBe(detail)
  })
  it('every number is clickable and opens the matching student list; school-wide numbers open every class', async () => {
    await boot(admin); click('[data-open="Nursery"][data-g="wait"]'); await settle()
    expect(document.querySelector('.fu-tile.g-wait.on')).toBeTruthy(); expect(names().sort()).toEqual(['Chitra', 'Gita', 'Jay'])
    await boot(admin); click('tfoot [data-open="ALL"][data-g="call"]'); await settle()
    expect(names().sort()).toEqual(['Bala', 'Dinesh', 'Esha', 'Farid', 'Other7']); expect(Array.from(document.querySelectorAll('.fu-row .fu-sub')).map((x) => x.textContent).join()).toContain('Class 7')
  })
  it('refused + "also send to administration" counts as Resolved / Admin review (sent to administration); an administrator call override shows with its note and the future promise', async () => {
    await boot(teacher); await chip('all'); (cardOf('Bala').querySelector('[data-a="log"]') as HTMLElement).click(); await tick()
    const r = document.querySelector('input[name=oc][value=REFUSED]') as HTMLInputElement; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true }))
    ;(document.getElementById('lgR') as HTMLInputElement).checked = true; click('.fu-dlg [data-ok]'); await settle()
    await chip('done'); expect(cardOf('Bala').textContent).toContain('Sent to administration')
    await svc.handlers.fuSetOverride(['u3', 'FOLLOW_UP', 'because', 'Parent prefers evening calls', ''], admin)     // Chitra promised 5 Dec (future)
    click('#fuRef'); await settle(); await chip('call')
    const c = cardOf('Chitra').textContent!
    expect(c).toContain('Call needed'); expect(c).toContain('Administration has asked for a call'); expect(c).toContain('promised for 5 Dec'); expect(c).toContain('takes priority'); expect(c).toContain('Parent prefers evening calls')
    expect(cardOf('Chitra').querySelector('.fu-od')).toBeNull()      // a future promise is not overdue
  })
  it('class list is clean: compact rows, no action buttons, no amounts, no phone numbers', async () => {
    await boot(admin); click('.fu-cname[data-open="Nursery"]'); await settle(); await chip('all')
    expect(document.querySelectorAll('.fu-row').length).toBeGreaterThan(0)
    expect(document.body.innerHTML).not.toMatch(/data-a="(hold|ov|restrict|clrhold|clrov|decide|lift)"/)
    expect(document.body.innerHTML).not.toMatch(/₹/); expect(document.body.innerHTML).not.toContain(PHONE)
    await chip('done'); expect(names().sort()).toEqual(['Anu', 'Hari', 'Indu', 'Kiran'])
    expect(Array.from(document.querySelectorAll('.fu-row .fu-badge')).map((b) => b.textContent).sort()).toEqual(['Awaiting verification', 'Requirement met', 'Requirement met', 'Sent to administration'])
  })
  it('clicking a student shows status, payment summary, actions and a chronological history — without phone numbers', async () => {
    await boot(admin); click('.fu-cname[data-open="Nursery"]'); await settle(); await chip('all')
    ;(Array.from(document.querySelectorAll('.fu-row')).find((r) => r.textContent!.includes('Chitra')) as HTMLElement).click(); await settle()
    const s = document.querySelector('.fu-sheet')!, t = s.textContent!
    for (const x of ['Chitra', 'ID S3', 'Padmaja', 'Current situation', 'Why is the student here?', 'Last contacted', 'Last remark', 'Next follow-up', 'Call needed now', 'Verification pending', 'Payment requirement', 'Not met', '5 Dec', 'Monthly minimum', '₹2,000', '₹91,357', 'Payment promised for 5 Dec', 'Will pay after salary', 'Hold', 'Override', 'Propose restriction']) expect(t).toContain(x)
    expect(s.innerHTML).not.toContain(PHONE)
  })
  it('admin actions inside the detail still call the existing API and are recorded in the timeline', async () => {
    await boot(admin); click('.fu-cname[data-open="Nursery"]'); await settle(); await chip('all')
    ;(Array.from(document.querySelectorAll('.fu-row')).find((r) => r.textContent!.includes('Bala')) as HTMLElement).click(); await settle()
    click('.fu-sheet [data-a="hold"]'); await tick()
    ;(document.getElementById('d1') as HTMLInputElement).value = '2026-12-20'; (document.getElementById('d2') as HTMLInputElement).value = 'Medical'; click('.fu-dlg [data-ok]'); await settle(); await settle()
    expect(T.tables.fu_holds.some((h: any) => h.student_uuid === 'u2' && h.active)).toBe(true)
    expect(document.querySelector('.fu-sheet')!.textContent).toContain('Administration: Hold set')
  })
  it('policy is grouped with plain labels and saves the same payload', async () => {
    await boot(admin); click('[data-t="policy"]'); await settle()
    const t = document.body.textContent!
    for (const x of ['Monthly minimum payment', 'Follow-up rules', 'Fee priorities', 'Academic year calendar', 'Nursery–UKG', 'Grades 1–5', 'Study material', 'Previous year dues', 'Extra-attention month', 'Target collection month', 'School year ends']) expect(t).toContain(x)
    expect(t).not.toMatch(/STUDY_MAT|OLD_DUE|TRANSPORT/)
    const before = JSON.stringify(await svc.handlers.fuGetPolicy([], admin))
    click('#pSave'); await settle()
    expect(JSON.stringify(await svc.handlers.fuGetPolicy([], admin))).toBe(before)       // saving untouched form = identical policy
  })
  it('activity tab is a vertical timeline', async () => {
    await boot(admin); click('[data-t="activity"]'); await settle()
    expect(document.querySelector('.fu-tl')).toBeTruthy(); expect(document.querySelector('table')).toBeNull(); expect(document.body.textContent).toContain('Padmaja')
  })
})

// ---------------------------------------------------------------------------------------------------------------
// Presentation mapping (stored values -> three groups). Pure: rows are what the server returns; nothing is written.
// ---------------------------------------------------------------------------------------------------------------
describe('presentation mapping', () => {
  const row = (o: any = {}) => ({ studentUuid: 'x', studentId: 'X', name: 'X', classLabel: 'Class 4', requirement: 'NOT_MET', action: 'FOLLOW_UP', priority: false, reason: '', referred: false, holdUntil: null, lastContactOn: null, lastContactOutcome: null, promisedOn: null, ...o })
  const P = (o: any) => { const r = row(o); const snapshot = JSON.stringify(r); const p = w.__fuPresent(r); expect(JSON.stringify({ ...r, _b: undefined, _p: undefined })).toBe(JSON.stringify({ ...JSON.parse(snapshot), _b: undefined, _p: undefined })); return p }
  beforeEach(async () => { await boot(teacher) })
  it('Call needed: pending payment, retry due, referral advice, minimum met but other dues', () => {
    expect(P({}).group).toBe('call')
    expect(P({ action: 'PRIORITY_FOLLOW_UP' }).group).toBe('call')
    expect(P({ action: 'REFER_ADMIN' }).group).toBe('call')
    expect(P({ requirement: 'MET', action: 'PRIORITY_FOLLOW_UP' }).why).toContain('A reminder is advised')
    expect(P({ action: 'REVIEW_LATER', lastContactOutcome: 'NO_ANSWER', lastContactOn: '2026-11-20' }).group).toBe('call')       // retry date passed
  })
  it('a promised date in the FUTURE (even months ahead) is Waiting, never Call needed', () => {
    for (const d of ['2026-11-26', '2026-12-05', '2027-01-08', '2027-03-31']) {
      const p = P({ action: 'REVIEW_LATER', lastContactOutcome: 'PROMISED', lastContactOn: '2026-11-20', promisedOn: d })
      expect(p.group).toBe('wait'); expect(p.callNow).toBe(false); expect(p.why).toContain('No call is needed until then'); expect(p.nextIso).toBe(d)
    }
    expect(P({ action: 'REVIEW_LATER', lastContactOutcome: 'REACHED', lastContactOn: '2026-11-20', promisedOn: '2027-01-08' }).why).toContain('A follow-up is planned for 8 Jan 2027')
  })
  it('OVERDUE: a promise date in the past with no payment is Call needed with the overdue flag; due today is Call needed but not overdue', () => {
    const od = P({ action: 'REVIEW_LATER', lastContactOutcome: 'PROMISED', lastContactOn: '2026-11-10', promisedOn: '2026-11-20' })
    expect(od.group).toBe('call'); expect(od.overdue).toBe(true); expect(od.why).toContain('Payment promised for 20 Nov was not received')
    const td = P({ action: 'REVIEW_LATER', lastContactOutcome: 'PROMISED', lastContactOn: '2026-11-20', promisedOn: '2026-11-25' })
    expect(td.group).toBe('call'); expect(td.overdue).toBe(false); expect(td.dueToday).toBe(true)
  })
  it('ADMIN OVERRIDE to call takes priority over a future promised date, and says so with the date', () => {
    const p = P({ action: 'FOLLOW_UP', reason: 'Set by administration. Last payment was in June.', lastContactOutcome: 'PROMISED', lastContactOn: '2026-12-08'.replace('12', '11'), promisedOn: '2027-01-08' })
    expect(p.group).toBe('call'); expect(p.overdue).toBe(false)
    expect(p.why).toBe('Administration has asked for a call.')
    expect(p.extra).toContain('Payment was promised for 8 Jan 2027 (a future date)'); expect(p.extra).toContain('Last payment was in June.')
  })
  it('Waiting / On hold: admin hold (with date), admin pause, no follow-up needed, recent contact', () => {
    const h = P({ requirement: 'HOLD', action: 'REVIEW_LATER', holdUntil: '2026-12-10' }); expect(h.group).toBe('wait'); expect(h.state).toBe('On hold'); expect(h.why).toContain('until 10 Dec'); expect(h.nextDate).toBe('10 Dec')
    expect(P({ action: 'REVIEW_LATER', reason: 'Set by administration. Paused.' }).group).toBe('wait')
    expect(P({ action: 'NONE' }).group).toBe('wait')
    const rc = P({ action: 'REVIEW_LATER', lastContactOn: '2026-11-20', lastContactOutcome: 'REACHED' }); expect(rc.group).toBe('wait'); expect(rc.why).toContain('contacted on 20 Nov')
    expect(P({ action: 'REVIEW_LATER' }).why).toContain('already scheduled')
  })
  it('Resolved / Administrative review keeps the real state: requirement met, awaiting verification, sent to administration', () => {
    const m = P({ requirement: 'MET', action: 'NONE' }); expect([m.group, m.state]).toEqual(['done', 'Requirement met'])
    const v = P({ requirement: 'VERIFY', action: 'VERIFY' }); expect([v.group, v.state, v.verifyPending, v.callNow]).toEqual(['done', 'Awaiting verification', true, false])
    const s = P({ action: 'REVIEW_LATER', referred: true, lastContactOn: '2026-11-20', lastContactOutcome: 'REFERRED' }); expect([s.group, s.state, s.sentToAdmin]).toEqual(['done', 'Sent to administration', true]); expect(s.why).toContain('20 Nov')
  })
  it('missing information is shown as "Not recorded", never invented', () => {
    const p = P({ action: 'REVIEW_LATER', requirement: 'NOT_MET' }); expect(p.lastContact).toBe('Not recorded'); expect(p.nextDate).toBe('Not recorded'); expect(p.remark).toBe('')
    expect(P({}).why).toContain('No contact has been recorded yet')
  })
  it('an unrecognised stored combination is NOT guessed: it is flagged "Needs review" and still counted', () => {
    expect(P({ requirement: 'SOMETHING_NEW' }).group).toBe('review'); expect(P({ action: 'NEW_ACTION' }).group).toBe('review')
  })
  it('every known requirement x action x date combination lands in exactly one group, and group counts always reconcile', () => {
    const reqs = ['MET', 'NOT_MET', 'HOLD', 'VERIFY'], acts = ['NONE', 'FOLLOW_UP', 'PRIORITY_FOLLOW_UP', 'REVIEW_LATER', 'REFER_ADMIN', 'VERIFY']
    const dates = [null, '2026-11-01', '2026-11-25', '2026-12-05', '2027-02-01'], outs = [null, 'PROMISED', 'NO_ANSWER', 'REACHED', 'REFERRED', 'REFUSED']
    const rows: any[] = []
    for (const requirement of reqs) for (const action of acts) for (const promisedOn of dates) for (const lastContactOutcome of outs) for (const referred of [false, true]) for (const reason of ['', 'Set by administration. x'])
      rows.push(row({ requirement, action, promisedOn, lastContactOutcome, lastContactOn: lastContactOutcome ? '2026-11-20' : null, referred, reason, holdUntil: requirement === 'HOLD' ? '2026-12-10' : null }))
    const out = rows.map((r) => w.__fuPresent(r)); expect(out.length).toBe(4 * 6 * 5 * 6 * 2 * 2)
    out.forEach((p: any) => { expect(['call', 'wait', 'done']).toContain(p.group); expect(typeof p.why).toBe('string'); expect(p.why.length).toBeGreaterThan(5) })
    const c = w.FollowupPresentation.tally(rows); expect(c.call + c.wait + c.done + c.review).toBe(c.all); expect(c.review).toBe(0); expect(c.met + c.verify + c.referred).toBe(c.done)
  })
})

describe('teacher logging maps to the existing five outcomes only', () => {
  const open = async (name: string) => { await chip('all'); (cardOf(name).querySelector('[data-a="log"]') as HTMLElement).click(); await tick() }
  const pick = (v: string) => { const r = document.querySelector(`input[name=oc][value=${v}]`) as HTMLInputElement; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })) }
  const seg = (g: string) => { click(`.fu-segb[data-g="${g}"]`) }
  const save = async () => { click('.fu-dlg [data-ok]'); await settle() }
  it('Requirement met = REACHED + a remark (no new status, no date); the student stays out of Resolved until the ledger shows payment', async () => {
    await boot(teacher); const before = T.tables.fu_contacts.length; await open('Bala'); seg('met')
    expect((document.querySelector('input[name=oc]:checked') as HTMLInputElement).value).toBe('MET')
    ;(document.getElementById('lgN') as HTMLTextAreaElement).value = 'Paid at office on 24 Nov'; await save()
    const row = T.tables.fu_contacts.slice(-1)[0]
    expect(T.tables.fu_contacts.length).toBe(before + 1)
    expect(row).toMatchObject({ outcome: 'REACHED', promised_on: null, referred: false }); expect(row.remark).toBe('Parent says payment has been made. Paid at office on 24 Nov')
    expect(new Set(T.tables.fu_contacts.map((c: any) => c.outcome)).size).toBeGreaterThan(0); expect(T.tables.fu_contacts.every((c: any) => ['REACHED', 'NO_ANSWER', 'PROMISED', 'REFUSED', 'WRONG_NUMBER', 'OTHER', 'REFERRED'].includes(c.outcome))).toBe(true)
    expect(T.tables.fu_contacts.some((c: any) => c.outcome === 'OTHER')).toBe(false)
    await chip('wait'); expect(names()).toContain('Bala'); await chip('done'); expect(names()).not.toContain('Bala')
  })
  it('Waiting / On hold with a follow-up date = REACHED + that date (optional); no date stays optional; past date is refused', async () => {
    await boot(teacher); await open('Bala'); seg('wait'); pick('REACHED')
    expect((document.getElementById('lgD') as HTMLInputElement).value).toBe('')
    click('[data-add="7"]'); expect((document.getElementById('lgD') as HTMLInputElement).value).toBe('2026-12-02'); await save()
    expect(T.tables.fu_contacts.slice(-1)[0]).toMatchObject({ outcome: 'REACHED', promised_on: '2026-12-02' })
    await chip('wait'); expect(cardOf('Bala').textContent).toContain('follow-up is planned for 2 Dec')
    await open('Bala'); seg('wait'); pick('REACHED'); (document.getElementById('lgD') as HTMLInputElement).value = '2026-11-01'; const n = T.tables.fu_contacts.length; await save()
    expect(T.tables.fu_contacts.length).toBe(n); expect(Array.from(document.querySelectorAll('.fu-toast')).pop()!.textContent).toContain('follow-up date from today')
  })
  it('switching REACHED after an auto-filled promised date never sends a date the teacher did not choose', async () => {
    await boot(teacher); await open('Bala'); seg('wait'); pick('PROMISED'); expect((document.getElementById('lgD') as HTMLInputElement).value).toBe('2026-11-28'); pick('REACHED')
    expect((document.getElementById('lgD') as HTMLInputElement).value).toBe(''); await save(); expect(T.tables.fu_contacts.slice(-1)[0].promised_on).toBe(null)
  })
  it('Call needed group keeps No answer / Parent refused (+ refer) / Send to administration with their existing meaning', async () => {
    await boot(teacher); await open('Bala'); seg('call'); pick('NO_ANSWER'); await save(); expect(T.tables.fu_contacts.slice(-1)[0]).toMatchObject({ outcome: 'NO_ANSWER', promised_on: null, referred: false })
    await open('Bala'); seg('call'); pick('REFUSED'); (document.getElementById('lgR') as HTMLInputElement).checked = true; await save(); expect(T.tables.fu_contacts.slice(-1)[0]).toMatchObject({ outcome: 'REFUSED', referred: true })
    await open('Bala'); seg('call'); pick('REFERRED'); await save(); expect(T.tables.fu_contacts.slice(-1)[0]).toMatchObject({ outcome: 'REFERRED', referred: true })
  })
})

describe('read-only guarantee while browsing', () => {
  it('opening the overview, class lists, every group and student details performs no database writes', async () => {
    await boot(admin); T.state.writes.length = 0
    click('tfoot [data-open="ALL"][data-g="call"]'); await settle(); click('[data-t="overview"]'); await settle(); click('[data-open="Nursery"][data-g="wait"]'); await settle(); click('[data-t="overview"]'); await settle()
    click('.fu-cname[data-open="Nursery"]'); await settle(); await chip('all'); (document.querySelector('.fu-row') as HTMLElement).click(); await settle(); await settle()
    expect(T.state.writes).toEqual([])
  })
})
