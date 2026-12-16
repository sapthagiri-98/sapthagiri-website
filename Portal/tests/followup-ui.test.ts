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
  it('shows the simple heading, summary tiles and the five compact categories with counts', async () => {
    await boot(teacher)
    const text = document.body.textContent!
    expect(text).toContain('My Class – Fee Follow-up')
    for (const t of ['Total students', 'Need a call', 'Payment completed', 'Follow-up scheduled']) expect(text).toContain(t)
    const labels = Array.from(document.querySelectorAll('.fu-chip')).map((c) => c.textContent)
    expect(labels).toEqual(['Call Today4', 'Waiting3', 'Completed2', 'On Hold2', 'All Students11'])
  })
  it('puts every scenario in the right category', async () => {
    await boot(teacher)
    await chip('call'); expect(names().sort()).toEqual(['Bala', 'Dinesh', 'Esha', 'Farid'])   // not met, missed promise, partial payment + missed promise, no answer (retry due)
    await chip('wait'); expect(names().sort()).toEqual(['Chitra', 'Gita', 'Hari'])           // promised for a future date, no answer today, sent to administration
    await chip('done'); expect(names().sort()).toEqual(['Anu', 'Kiran'])                      // paid; promised-then-paid recalculated from payments
    await chip('hold'); expect(names().sort()).toEqual(['Indu', 'Jay'])                       // payment needs checking; admin hold
    await chip('all'); expect(names().length).toBe(11); expect(names()).not.toContain('Other7')
  })
  it('missed promise (incl. partial payment) says payment not received; future promise says check on date', async () => {
    await boot(teacher); await chip('call')
    expect(cardOf('Dinesh').textContent).toContain('Payment not received. Please call the parent again.')
    expect(cardOf('Esha').textContent).toContain('Payment not received. Please call the parent again.')
    expect(cardOf('Farid').textContent).toContain('did not answer')
    await chip('wait')
    expect(cardOf('Chitra').textContent).toContain('Check payment on 5 Dec'); expect(cardOf('Chitra').textContent).toContain('Payment promised')
    expect(cardOf('Gita').textContent).toContain('Call on 27 Nov')
    expect(cardOf('Hari').textContent).toContain('Sent to administration')
    await chip('hold')
    expect(cardOf('Indu').textContent).toContain('Check payment'); expect(cardOf('Indu').querySelector('[data-a="log"]')).toBeNull()
    expect(cardOf('Jay').textContent).toContain('Review after 10 Dec')
  })
  it('cards are compact: no money, no phone numbers, no technical wording', async () => {
    await boot(teacher); await chip('all')
    const html = document.body.innerHTML
    expect(html).not.toContain(PHONE)
    expect(html).not.toMatch(/₹|91357|91,357|outstanding|billed|allocation|Minimum not met|Verification needed|Dad \d/i)
    expect(document.body.textContent).toContain("school's official phone")
    expect(cardOf('Bala').textContent).toContain('ID S2 | Nursery'); expect(cardOf('Bala').textContent).toContain('Next action: Call parent')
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
  it('offers exactly the five simple options and only shows a date when needed', async () => {
    await boot(teacher); await open('Bala')
    expect(Array.from(document.querySelectorAll('.fu-opt')).map((o) => o.textContent)).toEqual(['Spoke to parent', 'Payment promised', 'No answer', 'Parent refused', 'Refer to administration'])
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
    await chip('wait'); expect(names()).toContain('Bala'); expect(cardOf('Bala').textContent).toContain('Check payment on 5 Dec')
  })
  it('no answer: saves with no date and moves to Waiting; refer: sets referred', async () => {
    await boot(teacher); await open('Bala'); pick('NO_ANSWER'); await save()
    expect(T.tables.fu_contacts.slice(-1)[0]).toMatchObject({ outcome: 'NO_ANSWER', promised_on: null })
    await chip('wait'); expect(cardOf('Bala').textContent).toContain('Call on 27 Nov')
    await open('Bala'); pick('REFERRED'); await save()
    expect(T.tables.fu_contacts.slice(-1)[0]).toMatchObject({ outcome: 'REFERRED', referred: true })
    await chip('wait'); expect(cardOf('Bala').textContent).toContain('Sent to administration')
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
  it('overview shows compact summary cards and one table row per class', async () => {
    await boot(admin)
    const t = document.body.textContent!
    for (const x of ['Need a call', 'Payment requirement met', 'Follow-ups due today', 'Overdue promised payments', 'Sent to administration', 'Awaiting verification', 'Total students', 'Follow-up scheduled', 'On hold / no action', 'Padmaja', 'No in-charge assigned', 'Class 10']) expect(t).toContain(x)
    expect(document.querySelectorAll('.fu-tbl tbody tr').length).toBe(13)
  })
  it('overview numbers are tallied the same way as class detail, and due/overdue load automatically', async () => {
    await boot(admin); await new Promise((r) => setTimeout(r, 800)); await settle()
    const cards = Array.from(document.querySelectorAll('.fu-stat')).map((c) => c.textContent)
    expect(cards.find((c) => c!.includes('Overdue promised payments'))).toMatch(/^2/)       // Dinesh, Esha
    expect(cards.find((c) => c!.includes('Need a call'))).toMatch(/^5/)    // 4 in Nursery + 1 in Class 7
    expect(Number(document.querySelector('[data-open="Nursery"]')!.querySelectorAll('td')[3].textContent)).toBe(4)
  })
  it('overview groups are a true partition: the six groups add up to Total students, in the school total and in every class row', async () => {
    await boot(admin); await settle()
    const n = (label: string) => Number(Array.from(document.querySelectorAll('.fu-stat')).find((c) => c.textContent!.includes(label))!.querySelector('b')!.textContent)
    const groups = ['Need a call', 'Follow-up scheduled', 'Payment requirement met', 'On hold / no action', 'Sent to administration', 'Awaiting verification']
    expect(n('Total students')).toBeGreaterThan(0)
    expect(groups.reduce((a, g) => a + n(g), 0)).toBe(n('Total students'))
    for (const row of Array.from(document.querySelectorAll('.fu-crow'))) {
      const c = Array.from(row.querySelectorAll('td')).map((x) => Number(x.textContent!.replace('–', '0')))
      expect(c.slice(3).reduce((x, y) => x + y, 0)).toBe(c[2])
    }
    const f = Array.from(document.querySelectorAll('.fu-tbl tfoot td')).map((x) => Number(x.textContent))
    expect(f.slice(2).reduce((x, y) => x + y, 0)).toBe(f[1])
  })
  it('overview uses ONE server call, and its totals equal the sum of Class detail totals', async () => {
    await boot(admin); await settle()
    const sumAll = Number(Array.from(document.querySelectorAll('.fu-stat')).find((c) => c.textContent!.includes('Total students'))!.querySelector('b')!.textContent)
    let detail = 0
    for (const c of ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10']) detail += (await svc.handlers.fuAdminClass([c], admin)).students.length
    expect(sumAll).toBe(detail)
  })
  it('refused + "also send to administration" counts as sent to administration, with the override note shown for call overrides', async () => {
    await boot(teacher); await chip('all'); (cardOf('Bala').querySelector('[data-a="log"]') as HTMLElement).click(); await tick()
    const r = document.querySelector('input[name=oc][value=REFUSED]') as HTMLInputElement; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true }))
    ;(document.getElementById('lgR') as HTMLInputElement).checked = true; click('.fu-dlg [data-ok]'); await settle()
    await chip('wait'); expect(cardOf('Bala').textContent).toContain('Sent to administration')
    await svc.handlers.fuSetOverride(['u4', 'FOLLOW_UP', 'because', 'Parent prefers evening calls', ''], admin)
    click('#fuRef'); await settle(); await chip('call'); expect(cardOf('Dinesh').textContent).toContain('Parent prefers evening calls')
  })
  it('class list is clean: compact rows, no action buttons, no amounts, no phone numbers', async () => {
    await boot(admin); click('[data-open="Nursery"]'); await settle()
    expect(document.querySelectorAll('.fu-row').length).toBeGreaterThan(0)
    expect(document.body.innerHTML).not.toMatch(/data-a="(hold|ov|restrict|clrhold|clrov|decide|lift)"/)
    expect(document.body.innerHTML).not.toMatch(/₹/); expect(document.body.innerHTML).not.toContain(PHONE)
    await chip('verify'); expect(names()).toEqual(['Indu']); await chip('referred'); expect(names()).toEqual(['Hari'])
  })
  it('clicking a student shows status, payment summary, actions and a chronological history — without phone numbers', async () => {
    await boot(admin); click('[data-open="Nursery"]'); await settle(); await chip('all')
    ;(Array.from(document.querySelectorAll('.fu-row')).find((r) => r.textContent!.includes('Chitra')) as HTMLElement).click(); await settle()
    const s = document.querySelector('.fu-sheet')!, t = s.textContent!
    for (const x of ['Chitra', 'ID S3', 'Padmaja', 'Payment requirement', 'Not met', 'Next follow-up date', '5 Dec', 'Monthly minimum', '₹2,000', '₹91,357', 'Payment promised for 5 Dec', 'Will pay after salary', 'Hold', 'Override', 'Propose restriction']) expect(t).toContain(x)
    expect(s.innerHTML).not.toContain(PHONE)
  })
  it('admin actions inside the detail still call the existing API and are recorded in the timeline', async () => {
    await boot(admin); click('[data-open="Nursery"]'); await settle(); await chip('all')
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
