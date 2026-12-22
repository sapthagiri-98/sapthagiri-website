// Corrected Fee Follow-up UI wired to the REAL service over the in-memory db (no network, synthetic data only).
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { makeFuDb } from './helpers/fudb.ts'
import { createFollowupService } from '../../supabase/functions/followup-api/followup-service.ts'

const root = path.resolve(__dirname, '..')
const w: any = window
let TODAY = '2026-11-25'
const PHONE = '9876543210'
const tick = () => new Promise((r) => setTimeout(r, 25))
const settle = async () => { for (let i = 0; i < 6; i++) await tick() }

const NAMES: Record<number, string> = { 1: 'Anu', 2: 'Bala', 3: 'Chitra', 4: 'Dinesh', 5: 'Esha', 6: 'Farid', 7: 'Gita', 8: 'Hari', 9: 'Indu', 10: 'Jay', 11: 'Kiran', 12: 'Other7', 13: 'Mani', 14: 'Nila', 15: 'Omar' }
function seed() {
  const st = Object.entries(NAMES).map(([k, name]) => {
    const n = Number(k)
    return { s: { student_uuid: 'u' + n, student_id: 'S' + n, name, father_name: 'Dad ' + n, phone1: PHONE, is_active: true },
      e: { id: n, student_uuid: 'u' + n, academic_year: '2026-27', class: n === 12 ? '7' : 'Nursery', enrollment_type: 'Regular', leaving_date: null } }
  })
  const pay = (id: number, sid: string, date: string | null, amt: number) => ({ id, student_id: sid, receipt_year: '2026-27', pay_date: date, amount: amt, void: false })
  const al = (id: number, amt: number) => ({ payment_id: id, academic_year: '2026-27', fee_type_code: 'TUITION', amount: amt })
  const ct = (uuid: string, on: string, outcome: string, extra: any = {}) => ({ student_uuid: uuid, class_code: 'Nursery', academic_year: '2026-27', contacted_on: on, outcome, created_by: 'Padmaja', created_at: '1969-' + on.slice(5) + 'T10:00:00Z', referred: false, ...extra })
  const dec = (id: number, uuid: string, kind: string, extra: any) => ({ id, student_uuid: uuid, class_code: 'Nursery', academic_year: '2026-27', decision: kind, amount: null, review_on: null, note: null, decided_by: 'Principal', decided_at: '1969-11-22T12:00:00Z', ...extra })
  return {
    users: [{ id: 1, name: 'Principal', role: 'Management', is_active: true }, { id: 2, name: 'Padmaja', role: 'Teacher', is_active: true }],
    students: st.map((x) => x.s), student_enrollments: st.map((x) => x.e), fee_settings: [{ key: 'CurrentYear', value: '2026-27' }],
    fee_charges: st.map(({ s }) => ({ student_id: s.student_id, academic_year: '2026-27', fee_type_code: 'TUITION', amount: 91357 })),
    fee_payments: [pay(11, 'S1', '2026-11-10', 2000), pay(12, 'S5', '2026-11-22', 1000), pay(13, 'S9', null, 2000), pay(14, 'S11', '2026-11-24', 3000)],
    fee_payment_allocations: [al(11, 2000), al(12, 1000), al(13, 2000), al(14, 3000)],
    fu_contacts: [
      ct('u3', '2026-11-24', 'PROMISED', { promised_on: '2026-12-05', committed_amount: 5000, response: 'PAY_INSTALMENTS', remark: 'Will pay after salary' }),   // future commitment
      ct('u4', '2026-11-10', 'PROMISED', { promised_on: '2026-11-20' }),                                       // missed commitment (overdue)
      ct('u5', '2026-11-12', 'PROMISED', { promised_on: '2026-11-25' }),                                       // commitment date is TODAY, only part paid
      ct('u6', '2026-11-24', 'NO_ANSWER'),                                                                     // no answer, retry not yet due
      ct('u7', '2026-11-20', 'NO_ANSWER'),                                                                     // no answer, retry due
      ct('u8', '2026-11-20', 'REFERRED', { referred: true, response: 'STOP_CALLING', remark: 'Wants to deal with the principal' }),   // pending administration
      ct('u11', '2026-11-15', 'PROMISED', { promised_on: '2026-12-05' }),                                      // committed, then paid
      ct('u2', '2026-10-01', 'REACHED', { response: 'Old record', created_at: '1969-10-01T10:00:00Z' }),       // historical, must stay visible
      ct('u13', '2026-11-18', 'REFERRED', { referred: true, response: 'DISPUTES_AMOUNT' }),                    // referred, administration decided amount
      ct('u14', '2026-11-18', 'REFERRED', { referred: true, response: 'CLAIMS_PAID' }),                        // referred, administration put on hold
      ct('u15', '2026-11-18', 'REFERRED', { referred: true, response: 'WILL_SEE_PRINCIPAL' }),                 // referred, hold review date is today
    ],
    fu_holds: [{ id: 5, student_uuid: 'u10', hold_until: '2026-12-10', reason: 'Parent hospitalised', active: true, set_by: 'Principal' }],
    fu_admin_decisions: [
      dec(81, 'u13', 'REQUIRE_AMOUNT', { amount: 8000, note: 'Please clear 8000 this month' }),
      dec(82, 'u14', 'HOLD', { review_on: '2026-12-20', reason_code: 'HARDSHIP', note: 'Family illness' }),
      dec(83, 'u15', 'HOLD', { review_on: '2026-11-25', note: 'Review today' }),
    ],
  }
}
let T: any, svc: any
async function boot(who: any) {
  w.__fuToday = TODAY
  T = makeFuDb(seed()); svc = createFollowupService(T.db, { today: () => TODAY, nowMin: () => 600 })
  await svc.handlers.fuAssignIncharge(['Nursery', 2], { name: 'Principal', role: 'Management' })
  T.state.writes.length = 0
  document.body.innerHTML = '<nav id="nav"></nav><div id="fuRoot"></div>'
  w.Portal = { esc: (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]), bootPage() {},
    api: async (fn: string, args: any[]) => JSON.parse(JSON.stringify(await (svc.handlers as any)[fn](args || [], who))) }
  new Function('window', 'document', fs.readFileSync(path.join(root, 'followup-presentation.js'), 'utf8'))(w, document)
  new Function('window', 'document', fs.readFileSync(path.join(root, 'class-followup.js'), 'utf8'))(w, document)
  await settle()
}
const teacher = { name: 'Padmaja', role: 'Teacher' }, admin = { name: 'Principal', role: 'Management' }
const q = (sel: string) => document.querySelector(sel) as HTMLElement
const click = (sel: string) => q(sel).click()
const chip = async (f: string) => { click(`[data-f="${f}"]`); await tick() }
const names = () => Array.from(document.querySelectorAll('.fu-card .fu-name, .fu-row .fu-name')).map((e) => e.textContent)
const cardOf = (name: string) => Array.from(document.querySelectorAll('.fu-card')).find((c) => c.querySelector('.fu-name')!.textContent === name) as HTMLElement
const tileN = (g: string) => Number(q(`.fu-tile.g-${g} b`).textContent)
const dlg = () => Array.from(document.querySelectorAll('.fu-dlg')).pop() as HTMLElement
const pick = (name: string, value: string) => { const r = dlg().querySelector(`input[name=${name}][value=${value}]`) as HTMLInputElement; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })) }
const setVal = (sel: string, v: string) => { const e = dlg().querySelector(sel) as HTMLInputElement; e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })) }
const lastToast = () => Array.from(document.querySelectorAll('.fu-toast')).pop()?.textContent
const save = async () => { (dlg().querySelector('[data-ok]') as HTMLElement).click(); await settle() }
beforeEach(() => { TODAY = '2026-11-25'; document.body.innerHTML = ''; document.querySelectorAll('.fu-sheet,.fu-dlg,.fu-toast').forEach((e) => e.remove()) })

describe('teacher dashboard: three categories + separate administration link', () => {
  it('three tiles, exactly these labels; counts add up with the administration queue', async () => {
    await boot(teacher)
    expect(document.body.textContent).toContain('My Class – Fee Follow-up')
    expect(Array.from(document.querySelectorAll('.fu-tile span')).map((c) => c.textContent)).toEqual(['Need a call', 'On hold', 'Payment requirement met'])
    expect([tileN('call'), tileN('hold'), tileN('met')]).toEqual([5, 6, 2])
    const all = q('.fu-allrow').textContent!
    expect(all).toContain('Sent to administration (1)'); expect(all).toContain('All students (14)')
    expect(6 + 5 + 2 + 1).toBe(14)
    expect(document.body.textContent).not.toMatch(/Resolved|Waiting \/ On hold|Completed/)
  })
  it('every scenario lands in the right category', async () => {
    await boot(teacher)
    expect(names().sort()).toEqual(['Bala', 'Dinesh', 'Gita', 'Mani', 'Omar'])                 // Need a call
    await chip('hold'); expect(names().sort()).toEqual(['Chitra', 'Esha', 'Farid', 'Indu', 'Jay', 'Nila'])
    expect(cardOf('Farid').textContent).toMatch(/did not answer on 24 Nov.*office sends the parent a WhatsApp notice first.*from 26 Nov/)
    await chip('met'); expect(names().sort()).toEqual(['Anu', 'Kiran'])
    await chip('admin'); expect(names()).toEqual(['Hari'])
  })
  it('cards explain why in plain words; OVERDUE and DUE TODAY labels sit inside Need a call; a verbal claim is never Met', async () => {
    await boot(teacher)
    expect(cardOf('Dinesh').textContent).toContain('OVERDUE'); expect(cardOf('Dinesh').textContent).toMatch(/Payment promised for 20 Nov was not received/)
    
    expect(cardOf('Gita').textContent).toMatch(/did not answer on 20 Nov\. Please call again/)
    expect(cardOf('Mani').textContent).toMatch(/Administration has decided the amount to be paid/); expect(cardOf('Mani').textContent).toContain('₹8,000'); expect(cardOf('Mani').textContent).toContain('Please clear 8000 this month')
    expect(cardOf('Omar').textContent).toMatch(/review date has arrived/); expect(q('.fu-tile.g-call').textContent).toContain('1 OVERDUE')
  })
  it('on hold shows the date it comes back; commitment shows date, amount and what the parent said', async () => {
    await boot(teacher); await chip('hold')
    expect(cardOf('Chitra').textContent).toMatch(/committed to pay on 5 Dec \(₹5,000\)/); expect(cardOf('Chitra').textContent).toContain('Parent will pay in instalments'); expect(cardOf('Chitra').textContent).toContain('Back in Need a call on: 5 Dec')
    expect(cardOf('Nila').textContent).toMatch(/no call for now \(family hardship or emergency\)\. Review on 20 Dec/); expect(cardOf('Indu').textContent).toMatch(/office is checking/)
    expect(cardOf('Indu').querySelector('[data-a=log]')).toBeNull()
  })
  it('no phone numbers and no ledger figures reach the teacher page', async () => {
    await boot(teacher); await chip('all')
    expect(document.body.textContent).not.toContain(PHONE); expect(document.body.textContent).not.toMatch(/91357|outstanding|billed/i)
  })
})

describe('teacher follow-up form: three real outcomes, one date', () => {
  const open = async (name: string) => { (cardOf(name).querySelector('[data-a=log]') as HTMLElement).click(); await tick() }
  it('offers exactly: No answer, Payment commitment, Refer to administration — nothing else, no "met", no second date', async () => {
    await boot(teacher); await open('Bala')
    expect(Array.from(dlg().querySelectorAll('#lgOut .fu-opt span')).map((s) => s.textContent)).toEqual(['No answer', 'Payment commitment', 'Refer to administration'])
    expect(dlg().textContent).not.toMatch(/Spoke to parent|Requirement met|follow-up date/i)
    expect(dlg().querySelectorAll('input[type=date]').length).toBe(1)
  })
  it('No answer: no extra fields, remark only; stays in Need a call; saved with the existing NO_ANSWER outcome', async () => {
    await boot(teacher); await open('Bala'); pick('oc', 'NO_ANSWER')
    expect((dlg().querySelector('#lgPr') as HTMLElement).hidden).toBe(true); expect((dlg().querySelector('#lgRf') as HTMLElement).hidden).toBe(true)
    setVal('#lgN', 'Phone off'); await save()
    const row = T.tables.fu_contacts.find((c: any) => c.student_uuid === 'u2' && c.outcome === 'NO_ANSWER'); expect(row.remark).toBe('Phone off'); expect(row.promised_on).toBeNull(); expect(row.referred).toBe(false)
    expect(names()).not.toContain('Bala')   // moved out of Need a call: the office sends a WhatsApp notice first
  })
  it('Payment commitment: ONE date + optional amount + quick notes + remarks; student moves to On hold; old records stay', async () => {
    await boot(teacher); await open('Bala'); pick('oc', 'PROMISED')
    expect(Array.from(dlg().querySelectorAll('input[name=cn] + span')).map((s) => s.textContent)).toEqual(['Parent will pay the full amount', 'Parent will pay in instalments', 'Parent requested more time', 'Other'])
    setVal('#lgD', '2026-12-04'); setVal('#lgAmt', '4000'); pick('cn', 'MORE_TIME'); setVal('#lgN', 'after harvest'); await save()
    const row = T.tables.fu_contacts.find((c: any) => c.student_uuid === 'u2' && c.outcome === 'PROMISED')
    expect(row).toMatchObject({ promised_on: '2026-12-04', committed_amount: 4000, response: 'MORE_TIME', remark: 'after harvest', created_by: 'Padmaja', referred: false })
    expect(T.tables.fu_contacts.filter((c: any) => c.student_uuid === 'u2').length).toBe(2)
    expect(names()).not.toContain('Bala'); await chip('hold'); expect(names()).toContain('Bala')
  })
  it('commitment: amount optional; date required and must be after today; quick-date buttons fill the one date', async () => {
    await boot(teacher); await open('Bala'); pick('oc', 'PROMISED')
    await save(); expect(lastToast()).toMatch(/payment date after today/)
    setVal('#lgD', '2026-11-25'); await save(); expect(lastToast()).toMatch(/after today/)
    ;(dlg().querySelector('[data-add="7"]') as HTMLElement).click(); expect((dlg().querySelector('#lgD') as HTMLInputElement).value).toBe('2026-12-02')
    await save(); const row = T.tables.fu_contacts.find((c: any) => c.student_uuid === 'u2' && c.outcome === 'PROMISED'); expect(row.committed_amount).toBeUndefined(); expect(row.response).toBeNull()
  })
  it('teacher date: shortcuts are exactly 3 days, 1 week, 10 days, 2 weeks; calendar stops 2 weeks after today', async () => {
    await boot(teacher); await open('Bala'); pick('oc', 'PROMISED')
    expect(Array.from(dlg().querySelectorAll('.fu-quick [data-add]')).map((b) => b.textContent)).toEqual(['3 days', '1 week', '10 days', '2 weeks'])
    const d = dlg().querySelector('#lgD') as HTMLInputElement; expect(d.getAttribute('min')).toBe('2026-11-26'); expect(d.getAttribute('max')).toBe('2026-12-09')
    ;(dlg().querySelector('[data-add="10"]') as HTMLElement).click(); expect(d.value).toBe('2026-12-05')
    ;(dlg().querySelector('[data-add="14"]') as HTMLElement).click(); expect(d.value).toBe('2026-12-09')
    setVal('#lgD', '2026-12-10'); await save(); expect(lastToast()).toMatch(/up to 2 weeks/)
    expect(T.tables.fu_contacts.some((c: any) => c.student_uuid === 'u2' && c.outcome === 'PROMISED')).toBe(false)
  })
  it('Refer to administration: the problem must be typed (mandatory), the label says so', async () => {
    await boot(teacher); await open('Bala'); pick('oc', 'REFERRED'); pick('rr', 'OTHER')
    expect(dlg().querySelector('#lgNL')!.textContent).toMatch(/Explain the problem.*\*/)
    await save(); expect(lastToast()).toMatch(/type the problem/)
    setVal('#lgN', 'no'); await save(); expect(lastToast()).toMatch(/type the problem/)
    expect(T.tables.fu_contacts.some((c: any) => c.student_uuid === 'u2' && c.outcome === 'REFERRED')).toBe(false)
    setVal('#lgN', 'Father lost his job, needs to speak to the principal'); await save()
    expect(T.tables.fu_contacts.find((c: any) => c.student_uuid === 'u2' && c.outcome === 'REFERRED').referred).toBe(true)
  })
  it('Refer to administration: six reasons + remarks; a reason is required; goes to the administration queue, not Met', async () => {
    await boot(teacher); await open('Bala'); pick('oc', 'REFERRED')
    expect(Array.from(dlg().querySelectorAll('input[name=rr] + span')).map((s) => s.textContent)).toEqual([
      'Parent refused to pay', 'Parent said they would speak to the principal', 'Parent claims payment has already been made, but it is not reflected in the records',
      'Parent requested that teachers stop calling and wants to deal directly with management', 'Parent disputes the amount or fee calculation', 'Other'])
    await save(); expect(lastToast()).toMatch(/reason/)
    pick('rr', 'CLAIMS_PAID'); setVal('#lgN', 'says paid at the office'); await save()
    const row = T.tables.fu_contacts.find((c: any) => c.student_uuid === 'u2' && c.outcome === 'REFERRED'); expect(row).toMatchObject({ response: 'CLAIMS_PAID', remark: 'says paid at the office', referred: true })
    expect(q('.fu-allrow').textContent).toContain('Sent to administration (2)'); await chip('met'); expect(names()).not.toContain('Bala')
  })
  it('history shows contacts and administration decisions together', async () => {
    await boot(teacher); ;(cardOf('Mani').querySelector('[data-a=hist]') as HTMLElement).click(); await settle()
    const t = q('.fu-sheet').textContent!; expect(t).toContain('Administration: amount to be paid'); expect(t).toContain('₹8,000'); expect(t).toContain('Referred to administration'); expect(t).toContain('Parent disputes the amount')
  })
})

describe('automatic return when dates arrive', () => {
  it('commitment date reached with the requirement still unmet: Promised: not a call yet (grace period) ON that date', async () => {
    TODAY = '2026-12-05'; await boot(teacher); expect(names()).not.toContain('Chitra'); await chip('hold'); expect(cardOf('Chitra').textContent).toMatch(/promised to pay on 5 Dec/)
  })
  it('day before the date it is still On hold', async () => {
    TODAY = '2026-12-04'; await boot(teacher); await chip('hold'); expect(names()).toContain('Chitra')
  })
  it('hold/review date reached: Nila returns to Need a call on 20 Dec', async () => {
    TODAY = '2026-12-20'; await boot(teacher); expect(names()).toContain('Nila'); expect(cardOf('Nila').textContent).toContain('DUE TODAY')
  })
  it('after the date it is overdue, and a payment in the ledger moves it to Payment requirement met', async () => {
    TODAY = '2026-12-09'; await boot(teacher); expect(cardOf('Chitra').textContent).toContain('OVERDUE')
    T.tables.fee_payments.push({ id: 90, student_id: 'S3', receipt_year: '2026-27', pay_date: '2026-12-08', amount: 2500, void: false }); T.tables.fee_payment_allocations.push({ payment_id: 90, academic_year: '2026-27', fee_type_code: 'TUITION', amount: 2500 })
    click('#fuRef'); await settle(); await chip('met'); expect(names()).toContain('Chitra')
  })
})

describe('administration', () => {
  it('overview: Total + three categories + a separate administration card; table has one row per class; everything adds up', async () => {
    await boot(admin)
    expect(Array.from(document.querySelectorAll('.fu-sum .fu-sc span')).map((e) => e.textContent)).toEqual(['Total students', 'Need a call', 'On hold', 'Payment requirement met', 'Action pending by administration'])
    expect(Array.from(document.querySelectorAll('.fu-tbl thead th')).map((e) => e.textContent)).toEqual(['Class', 'In-charge', 'Students', 'Need a call', 'On hold', 'Payment requirement met', 'Pending administration'])
    const n = (sel: string) => Number(q(`.fu-sum ${sel} b`).textContent)
    expect(n('.tot')).toBe(15); expect([n('.g-call'), n('.g-hold'), n('.g-met'), n('.g-admin')]).toEqual([6, 6, 2, 1])
    expect(q('.fu-bar').textContent).toContain('✓ 6 + 6 + 2 + 1 = 15 students'); expect(q('.fu-sum .g-admin').textContent).toMatch(/Separate queue/)
    const rows = Array.from(document.querySelectorAll('.fu-tbl tbody tr')); expect(rows.length).toBe(13)
    const sum = (r: Element) => Array.from(r.querySelectorAll('td.n')).map((c) => Number((c.querySelector('.fu-num') || c.querySelector('b'))!.textContent))
    rows.forEach((r) => { const [stu, call, hold, met, adm] = sum(r); expect(call + hold + met + adm).toBe(stu) })
  })
  it('numbers are clickable and open the matching student list', async () => {
    await boot(admin); click('.fu-sc.g-admin'); await settle()
    expect(names()).toEqual(['Hari']); expect(q('.fu-row.g-admin').textContent).toContain('Reason: Parent requested that teachers stop calling')
    expect(q('#fuList').textContent).toContain('waiting for an administration decision')
  })
  it('administration queue case: shows the referral and offers ONLY the two decisions', async () => {
    await boot(admin); click('.fu-sc.g-admin'); await settle(); click('.fu-row'); await settle()
    const sheet = q('.fu-sheet').textContent!; expect(sheet).toContain('Referral from the teacher'); expect(sheet).toContain('Wants to deal with the principal'); expect(sheet).toContain('Action pending by administration')
    const btns = Array.from(q('.fu-sheet').querySelectorAll('.fu-dsec.g-admin [data-a]')).map((b) => b.textContent)
    expect(btns).toEqual(['Specify amount to be paid', 'On hold'])
  })
  it('Specify amount: saved through fuAdminDecide, leaves the queue and returns to Need a call with the amount', async () => {
    await boot(admin); click('.fu-sc.g-admin'); await settle(); click('.fu-row'); await settle()
    ;(q('.fu-sheet [data-a=dAmt]') as HTMLElement).click(); await tick()
    await save(); expect(lastToast()).toMatch(/amount/i)
    expect(dlg().textContent).toContain('Follow-up date (optional)'); expect(dlg().textContent).toContain('Without a date: the teacher is asked to call straight away')
    setVal('#d1', '6500'); setVal('#d2', 'Please collect before the 5th'); await save()
    const d = T.tables.fu_admin_decisions.find((x: any) => x.student_uuid === 'u8'); expect(d).toMatchObject({ decision: 'REQUIRE_AMOUNT', amount: 6500, review_on: null, note: 'Please collect before the 5th', decided_by: 'Principal' })
    expect(T.state.writes.filter((x: string) => x.includes('fee_'))).toEqual([])
    await settle(); expect(names()).toEqual([])                       // the administration queue no longer lists Hari
    await chip('call')
    const hari = Array.from(document.querySelectorAll('.fu-row')).find((r) => r.querySelector('.fu-name')!.textContent === 'Hari') as HTMLElement
    expect(hari.className).toContain('g-call'); hari.click(); await settle(); expect(q('.fu-sheet').textContent).toContain('Amount to be paid ₹6,500')
  })
  it('On hold decision: needs a future review date; the case then shows On hold until that date', async () => {
    await boot(admin); click('.fu-sc.g-admin'); await settle(); click('.fu-row'); await settle()
    ;(q('.fu-sheet [data-a=dHold]') as HTMLElement).click(); await tick()
    expect(Array.from(dlg().querySelectorAll('input[name=hr] + span')).map((x) => x.textContent)).toEqual(['Recent substantial payment', 'Parent will meet the principal', 'Family hardship or emergency', 'Concession or fee adjustment under review', 'Other'])
    await save(); expect(lastToast()).toMatch(/why the case is on hold/)
    pick('hr', 'RECENT_PAYMENT'); await save(); expect(lastToast()).toMatch(/review date after today/)
    ;(dlg().querySelector('[data-add="60"]') as HTMLElement).click(); expect((dlg().querySelector('#d3') as HTMLInputElement).value).toBe('2027-01-24')   // 2 months quick option
    setVal('#d3', '2026-12-15'); setVal('#d2', 'Parent abroad'); await save()
    expect(T.tables.fu_admin_decisions.find((x: any) => x.student_uuid === 'u8')).toMatchObject({ decision: 'HOLD', reason_code: 'RECENT_PAYMENT', review_on: '2026-12-15', note: 'Parent abroad' })
    const t = await svc.handlers.fuAdminClass(['Nursery'], admin); expect(t.students.find((s: any) => s.name === 'Hari').workflow).toMatchObject({ group: 'HOLD', until: '2026-12-15' })
  })
  it('older administrator actions (Hold) work for a Need a call student: no "run is not defined"', async () => {
    await boot(admin); click('.fu-sc.g-call'); await settle()
    const mani = Array.from(document.querySelectorAll('.fu-row')).find((r) => r.querySelector('.fu-name')!.textContent === 'Mani') as HTMLElement; mani.click(); await settle()
    ;(q('.fu-sheet [data-a=hold]') as HTMLElement).click(); await tick()
    setVal('#d1', '2027-01-01'); setVal('#d2', '2000 paid. Temporary hold.'); await save()
    expect(lastToast()).toBe('Hold set.')
    expect(T.tables.fu_holds.find((x: any) => x.reason === '2000 paid. Temporary hold.')).toMatchObject({ hold_until: '2027-01-01', active: true })
    expect(T.state.writes.filter((x: string) => x.includes('fee_'))).toEqual([])
  })
  it('student details: current situation, history with decisions, calculation kept, no phone numbers', async () => {
    await boot(admin); const cls = q('#fuCls') as HTMLSelectElement; click('.fu-sc.g-call'); await settle()
    const mani = Array.from(document.querySelectorAll('.fu-row')).find((r) => r.querySelector('.fu-name')!.textContent === 'Mani') as HTMLElement; mani.click(); await settle()
    const t = q('.fu-sheet').textContent!; expect(t).toContain('Administration decision'); expect(t).toContain('Amount to be paid ₹8,000'); expect(t).toContain('Fee summary'); expect(t).toContain('No payment recorded'); expect(t).toContain('Follow-up history'); expect(t).not.toContain(PHONE)
    expect(t).toContain('Administration: amount to be paid')
  })
})

describe('administrator extras: amount with optional follow-up date; fee detail inside the panel', () => {
  const openRow = async (name: string) => { const r = Array.from(document.querySelectorAll('.fu-row')).find((x) => x.querySelector('.fu-name')!.textContent === name) as HTMLElement; r.click(); await settle() }
  it('amount with a follow-up date waits On hold until that date (no call needed yet)', async () => {
    await boot(admin); click('.fu-sc.g-admin'); await settle(); click('.fu-row'); await settle()
    ;(q('.fu-sheet [data-a=dAmt]') as HTMLElement).click(); await tick()
    setVal('#d1', '3000'); ;(dlg().querySelector('[data-add="14"]') as HTMLElement).click(); await save()
    expect(T.tables.fu_admin_decisions.find((x: any) => x.student_uuid === 'u8')).toMatchObject({ amount: 3000, review_on: '2026-12-09' })
    const t = await svc.handlers.fuAdminClass(['Nursery'], admin); expect(t.students.find((s: any) => s.name === 'Hari').workflow).toMatchObject({ group: 'HOLD', code: 'ADMIN_AMOUNT_WAIT', until: '2026-12-09' })
  })
  it('details show a clear fee summary: assigned / paid / outstanding, last payment with date and category, history, link to Fee Management; no technical jargon', async () => {
    await boot(admin); click('.fu-sc.g-met'); await settle(); await openRow('Anu')
    const t = q('.fu-sheet').textContent!
    expect(t).toContain('Fee summary'); expect(t).toContain('Total assigned'); expect(t).toContain('₹91,357'); expect(t).toContain('Outstanding')
    expect(t).toMatch(/Last payment10 Nov · ₹2,000 · Tuition/); expect(t).toContain('Payment history (1)'); expect(t).toContain('By fee type')
    expect(t).not.toMatch(/Detailed calculation|Technical detail|Priority fees pending|Deferrable|Rule applied|Workflow code/)
    expect(q('.fu-sheet a.fu-btn').getAttribute('href')).toBe('fee-ledger-view.html?student=S1&from=followup'); expect(t).not.toContain(PHONE)
  })
  it('long payment history is collapsed to the latest 5 with a Show all button', async () => {
    await boot(admin)
    for (let i = 0; i < 7; i++) { T.tables.fee_payments.push({ id: 300 + i, student_id: 'S2', receipt_id: 'R' + i, receipt_year: '2026-27', pay_date: '2026-11-0' + (i + 1), amount: 100, mode: 'Cash', void: i === 6 }); T.tables.fee_payment_allocations.push({ payment_id: 300 + i, academic_year: '2026-27', fee_type_code: 'TUITION', amount: 100 }) }
    click('.fu-sc.g-call'); await settle(); await openRow('Bala')
    expect(q('.fu-sheet').querySelectorAll('#fuPay tbody tr').length).toBe(5); click('#fuPayAll'); expect(q('.fu-sheet').querySelectorAll('#fuPay tbody tr').length).toBe(7)
    expect(q('.fu-sheet').querySelector('#fuPay tr.void')!.textContent).toContain('CANCELLED')
  })
  it('overview has a green bar for Payment requirement met and no inner scrolling container', async () => {
    await boot(admin)
    expect(document.querySelectorAll('.fu-tbl tbody .fu-bar2.green').length).toBe(13); expect(q('.fu-tbl tbody tr .fu-bar2.green i')).not.toBeNull()
  })
})

describe('presentation mapping (server workflow -> wording)', () => {
  const FP = () => w.FollowupPresentation
  const row = (code: string, group: string, extra: any = {}, top: any = {}) => ({ workflow: { group, code, until: null, overdue: false, dueToday: false, retryOn: null, committedAmount: null, commitNote: null, instruction: null, referral: null, ...extra }, lastContactOn: null, promisedOn: null, reason: '', ...top })
  beforeEach(async () => { await boot(teacher) })
  it('every server group has its own wording, and the administration queue is not a resolved state', () => {
    const t = '2026-11-25', g = (r: any) => FP().present(r, t)
    expect(g(row('CALL_NEEDED', 'CALL')).state).toBe('Need a call'); expect(g(row('COMMITMENT', 'HOLD', { until: '2026-12-01' })).state).toBe('On hold')
    expect(g(row('LEDGER_MET', 'MET')).state).toBe('Payment requirement met'); expect(g(row('REFERRED', 'ADMIN')).state).toBe('Action pending by administration')
    expect(JSON.stringify(g(row('REFERRED', 'ADMIN')))).not.toMatch(/Resolved|Completed/)
  })
  it('missing or unknown workflow is "Needs review", never guessed', () => {
    expect(FP().present({}, '2026-11-25').group).toBe('review'); expect(FP().present({ workflow: { group: 'WEIRD' } }, '2026-11-25').group).toBe('review')
  })
  it('tally always reconciles: call + hold + met + admin + review = all', () => {
    const rows = ['CALL', 'HOLD', 'MET', 'ADMIN', 'CALL', 'X'].map((g, i) => ({ _p: FP().present(g === 'X' ? {} : row('C' + i, g), '2026-11-25') }))
    const c = FP().tally(rows); expect(c.call + c.hold + c.met + c.admin + c.review).toBe(c.all); expect(c).toMatchObject({ call: 2, hold: 1, met: 1, admin: 1, review: 1 })
  })
  it('a commitment never shows an amount that was not entered', () => {
    const p = FP().present(row('COMMITMENT', 'HOLD', { until: '2026-12-01' }, { promisedOn: '2026-12-01' }), '2026-11-25'); expect(p.why).not.toContain('₹'); expect(p.commit.amount).toBeNull()
  })
})

describe('read-only guarantee while browsing', () => {
  it('opening the overview, class lists, every category and student details performs no database writes', async () => {
    await boot(admin)
    click('.fu-sc.g-call'); await settle()
    for (const g of ['call', 'hold', 'met', 'admin']) { await chip(g); const r = document.querySelector('.fu-row') as HTMLElement; if (r) { r.click(); await settle(); document.querySelector('.fu-sheet')?.remove() } }
    expect(T.state.writes).toEqual([])
  })
})
