// Promise grace period + WhatsApp reminders. IN-MEMORY synthetic data only.
import { describe, it, expect, beforeEach } from 'vitest'
import { makeFuDb } from './helpers/fudb.ts'
import { createFollowupService } from '../../supabase/functions/followup-api/followup-service.ts'

let TODAY = '2026-11-25', NOW = 600
const admin = { name: 'Principal', role: 'Management', is_active: true }
const teacher = { name: 'Padmaja', role: 'Teacher', is_active: true }
const NAMES = ['Anu', 'Bala', 'Chitra', 'Dev', 'Esha', 'Farid']   // u1..u6, all Nursery

function seed() {
  const users = [{ id: 1, name: 'Principal', role: 'Management', is_active: true }, { id: 2, name: 'Padmaja', role: 'Teacher', is_active: true }]
  const students = NAMES.map((name, i) => ({ student_uuid: 'u' + (i + 1), student_id: 'S' + (i + 1), name, father_name: 'F', phone1: '9', is_active: true }))
  const enr = students.map((s, i) => ({ id: i + 1, student_uuid: s.student_uuid, academic_year: '2026-27', class: 'Nursery', enrollment_type: 'Regular', leaving_date: null }))
  const charges = students.map((s) => ({ student_id: s.student_id, academic_year: '2026-27', fee_type_code: 'TUITION', amount: 20000 }))
  charges.push({ student_id: 'S6', academic_year: '2026-27', fee_type_code: 'STUDY_MAT', amount: 1500 })      // Farid: priority fee type pending
  const payments = [
    { id: 11, student_id: 'S1', receipt_year: '2026-27', pay_date: '2026-11-10', amount: 2000, void: false },   // Anu: minimum met
    { id: 16, student_id: 'S6', receipt_year: '2026-27', pay_date: '2026-11-10', amount: 2000, void: false },   // Farid: minimum met, study material owed
  ]
  const allocs = payments.map((p) => ({ payment_id: p.id, academic_year: '2026-27', fee_type_code: 'TUITION', amount: p.amount }))
  return { users, students, student_enrollments: enr, fee_settings: [{ key: 'CurrentYear', value: '2026-27' }], fee_charges: charges, fee_payments: payments, fee_payment_allocations: allocs }
}
let T: ReturnType<typeof makeFuDb>, h: any
const find = async (name: string, who: any = teacher) => ((await (who === admin ? h.fuAdminClass(['Nursery'], admin) : h.fuMyClass([], who))).students).find((s: any) => s.name === name)
const wf = async (name: string, who: any = teacher) => (await find(name, who)).workflow
const pay = (uuidNo: number, date: string, amount: number) => {
  const id = 500 + T.tables.fee_payments.length
  T.tables.fee_payments.push({ id, student_id: 'S' + uuidNo, receipt_year: '2026-27', pay_date: date, amount, void: false })
  T.tables.fee_payment_allocations.push({ payment_id: id, academic_year: '2026-27', fee_type_code: 'TUITION', amount })
}
beforeEach(async () => { TODAY = '2026-11-25'; NOW = 600; T = makeFuDb(seed()); h = createFollowupService(T.db, { today: () => TODAY, nowMin: () => NOW }).handlers; await h.fuAssignIncharge(['Nursery', 2], admin) })


const at = async (d: string, m: number, name = 'Bala') => { TODAY = d; NOW = m; return wf(name) }
const AM = 600, PM = 16 * 60 + 30
describe('promise grace period (promise on Saturday 5 Dec 2026)', () => {
  beforeEach(async () => { await h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-05', committedAmount: 3000 }], teacher) })
  it('before the date: on hold as before', async () => { expect(await at('2026-12-04', PM)).toMatchObject({ group: 'HOLD', code: 'COMMITMENT' }) })
  it('promise day before 4:30 PM: waiting, no reminder, no call', async () => { for (const m of [AM, PM - 1]) expect(await at('2026-12-05', m)).toMatchObject({ group: 'HOLD', code: 'PROMISE_GRACE', reminder: { stage: 0 } }) })
  it('promise day from 4:30 PM: reminder 1', async () => { expect(await at('2026-12-05', PM)).toMatchObject({ group: 'HOLD', reminder: { stage: 1, sent: false } }) })
  it('Sunday keeps reminder 1 (not yet reminder 2)', async () => { expect(await at('2026-12-06', PM + 60)).toMatchObject({ group: 'HOLD', reminder: { stage: 1 } }) })
  it('Monday morning still reminder 1, Monday 4:30 PM reminder 2', async () => {
    expect((await at('2026-12-07', AM)).reminder.stage).toBe(1); expect((await at('2026-12-07', PM)).reminder.stage).toBe(2) })
  it('Tuesday: the teacher is asked to call (overdue)', async () => { expect(await at('2026-12-08', AM)).toMatchObject({ group: 'CALL', code: 'COMMITMENT_DUE', overdue: true }) })
  it('a school holiday is skipped when counting working days', async () => {
    T.tables.holidays.push({ id: 1, reason: 'Festival', date_from: '2026-12-07', date_to: '2026-12-07', classes: 'ALL', session: 'Full Day' })
    expect((await at('2026-12-07', PM)).reminder.stage).toBe(1); expect((await at('2026-12-08', PM)).reminder.stage).toBe(2); expect((await at('2026-12-09', AM)).group).toBe('CALL') })
  it('a holiday for other classes does not matter', async () => {
    T.tables.holidays.push({ id: 1, reason: 'Primary only', date_from: '2026-12-07', date_to: '2026-12-07', classes: '6,7,8', session: 'Full Day' })
    expect((await at('2026-12-07', PM)).reminder.stage).toBe(2) })
  it('payment in the ledger at any point ends it', async () => { pay(2, '2026-12-05', 2000); expect((await at('2026-12-06', AM)).group).toBe('MET') })
  it('a verbal claim never ends it; the teacher still gets it after the grace period', async () => { expect((await at('2026-12-09', AM)).group).toBe('CALL') })
})

describe('reminder queue and sent marks (Management only)', () => {
  let cid: number
  beforeEach(async () => { await h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-05', committedAmount: 3000 }], teacher); cid = T.tables.fu_contacts[T.tables.fu_contacts.length - 1].id })
  it('nothing in the queue before 4:30 PM on the promise day', async () => { TODAY = '2026-12-05'; NOW = AM; expect((await h.fuReminderQueue([], admin)).reminders).toEqual([]) })
  it('from 4:30 PM: reminder 1 row with amounts, not sent', async () => {
    TODAY = '2026-12-05'; NOW = PM; const q = (await h.fuReminderQueue([], admin)).reminders
    expect(q).toHaveLength(1); expect(q[0]).toMatchObject({ name: 'Bala', stage: 1, sent: false, committedAmount: 3000, phone: '9' }); expect(q[0].outstanding).toBeGreaterThan(0) })
  it('a payment entered at 4:47 PM removes the reminder the next time the list is opened', async () => {
    TODAY = '2026-12-05'; NOW = PM; expect((await h.fuReminderQueue([], admin)).reminders).toHaveLength(1)
    pay(2, '2026-12-05', 2000); NOW = PM + 17; expect((await h.fuReminderQueue([], admin)).reminders).toEqual([]) })
  it('mark sent is recorded once, with who, and the row shows Sent', async () => {
    TODAY = '2026-12-05'; NOW = PM
    await h.fuMarkReminderSent(['u2', cid, 1], admin); expect(await h.fuMarkReminderSent(['u2', cid, 1], admin)).toMatchObject({ already: true })
    expect(T.tables.fu_reminders).toHaveLength(1); const q = (await h.fuReminderQueue([], admin)).reminders[0]; expect(q).toMatchObject({ sent: true, sentBy: 'Principal' })
    expect((await wf('Bala')).reminder).toMatchObject({ stage: 1, sent: true }) })
  it('Monday 4:30 PM: reminder 2 is a separate, unsent item', async () => {
    TODAY = '2026-12-05'; NOW = PM; await h.fuMarkReminderSent(['u2', cid, 1], admin)
    TODAY = '2026-12-07'; const q = (await h.fuReminderQueue([], admin)).reminders; expect(q[0]).toMatchObject({ stage: 2, sent: false }) })
  it('after the grace period the student leaves the queue and goes to the teacher', async () => { TODAY = '2026-12-08'; NOW = AM; expect((await h.fuReminderQueue([], admin)).reminders).toEqual([]) })
  it('teachers cannot read the queue or mark reminders', async () => {
    await expect(h.fuReminderQueue([], teacher)).rejects.toThrow(/Management/); await expect(h.fuMarkReminderSent(['u2', cid, 1], teacher)).rejects.toThrow(/Management/) })
  it('rejects a reminder that does not match the student or stage', async () => {
    await expect(h.fuMarkReminderSent(['u3', cid, 1], admin)).rejects.toThrow(); await expect(h.fuMarkReminderSent(['u2', cid, 3], admin)).rejects.toThrow() })
  it('promising AGAIN after reminder 2 was sent: no new reminders, straight to the teacher on the date', async () => {
    TODAY = '2026-12-07'; NOW = PM; await h.fuMarkReminderSent(['u2', cid, 2], admin)
    TODAY = '2026-12-09'; NOW = AM; await h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-12' }], teacher)
    expect((await wf('Bala')).code).toBe('COMMITMENT'); TODAY = '2026-12-12'; expect(await wf('Bala')).toMatchObject({ group: 'CALL', code: 'COMMITMENT_DUE', dueToday: true }) })
})

describe('no-answer notice (stage 3)', () => {
  it('queue lists it, marking sent keeps the teacher off the case for 3 days, then it returns', async () => {
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'NO_ANSWER' }], teacher)
    let q = (await h.fuReminderQueue([], admin)).reminders; expect(q).toHaveLength(1); expect(q[0]).toMatchObject({ stage: 3, sent: false, contactedOn: '2026-11-25', promisedOn: null })
    await h.fuMarkReminderSent(['u2', q[0].contactId, 3], admin); T.tables.fu_reminders[0].sent_at = '2026-11-25T11:00:00Z'
    q = (await h.fuReminderQueue([], admin)).reminders; expect(q[0]).toMatchObject({ stage: 3, sent: true })
    const wfOf = async () => (await h.fuMyClass([], teacher)).students.find((s: any) => s.name === 'Bala').workflow
    TODAY = '2026-11-27'; expect(await wfOf()).toMatchObject({ group: 'HOLD', code: 'NO_ANSWER_NOTICE', until: '2026-11-28' })
    TODAY = '2026-11-28'; expect(await wfOf()).toMatchObject({ group: 'CALL', code: 'NO_ANSWER' })
  })
  it('a no-answer contact cannot be marked as a promise reminder and vice versa; teachers are blocked', async () => {
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'NO_ANSWER' }], teacher)
    const cid = T.tables.fu_contacts[0].id
    await expect(h.fuMarkReminderSent(['u2', cid, 1], admin)).rejects.toThrow(/does not match/)
    await expect(h.fuMarkReminderSent(['u2', cid, 3], teacher)).rejects.toThrow(/Management only/)
  })
  it('after two sent notices without payment the teacher keeps the case', async () => {
    const wfOf = async () => (await h.fuMyClass([], teacher)).students.find((s: any) => s.name === 'Bala').workflow
    for (const d of ['2026-11-25', '2026-12-01']) {
      TODAY = d; await h.fuLogContact([{ studentUuid: 'u2', outcome: 'NO_ANSWER' }], teacher)
      const c = T.tables.fu_contacts[T.tables.fu_contacts.length - 1]; await h.fuMarkReminderSent(['u2', c.id, 3], admin); T.tables.fu_reminders[T.tables.fu_reminders.length - 1].sent_at = d + 'T11:00:00Z'
    }
    TODAY = '2026-12-10'; await h.fuLogContact([{ studentUuid: 'u2', outcome: 'NO_ANSWER' }], teacher)
    expect(await wfOf()).toMatchObject({ group: 'CALL', code: 'NO_ANSWER' })
  })
})
