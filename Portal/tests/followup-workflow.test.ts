// Corrected fee follow-up workflow: CALL / HOLD / MET + separate administration queue. IN-MEMORY synthetic data only.
import { describe, it, expect, beforeEach } from 'vitest'
import { makeFuDb } from './helpers/fudb.ts'
import { createFollowupService } from '../../supabase/functions/followup-api/followup-service.ts'

let TODAY = '2026-11-25'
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
beforeEach(async () => { TODAY = '2026-11-25'; T = makeFuDb(seed()); h = createFollowupService(T.db, { today: () => TODAY, nowMin: () => 600 }).handlers; await h.fuAssignIncharge(['Nursery', 2], admin) })

describe('three categories from the ledger', () => {
  it('unpaid and never contacted => Need a call', async () => { const w = await wf('Bala'); expect(w.group).toBe('CALL'); expect(w.code).toBe('CALL_NEEDED') })
  it('minimum paid and nothing else pending => Payment requirement met (from the ledger)', async () => { expect((await wf('Anu')).group).toBe('MET') })
  it('minimum paid but study material still owed => stays in Need a call (D1)', async () => { const w = await wf('Farid'); expect(w.group).toBe('CALL') })
  it('study material fully paid => automatically moves to Payment requirement met', async () => {
    T.tables.fee_payments.push({ id: 700, student_id: 'S6', receipt_year: '2026-27', pay_date: '2026-11-20', amount: 1500, void: false })
    T.tables.fee_payment_allocations.push({ payment_id: 700, academic_year: '2026-27', fee_type_code: 'STUDY_MAT', amount: 1500 })
    expect((await wf('Farid')).group).toBe('MET')
  })
  it('a teacher can never mark met: no outcome produces MET', async () => {
    for (const o of ['REACHED', 'PROMISED', 'NO_ANSWER', 'REFUSED', 'OTHER', 'REFERRED']) await h.fuLogContact([{ studentUuid: 'u2', outcome: o, promisedOn: o === 'PROMISED' ? '2026-12-05' : undefined, remark: 'Parent says payment is made' }], teacher)
    expect((await wf('Bala')).group).not.toBe('MET')
  })
  it('summary partitions every student into exactly one of CALL/HOLD/MET/ADMIN', async () => {
    await h.fuLogContact([{ studentUuid: 'u3', outcome: 'REFERRED', response: 'STOP_CALLING', remark: 'Parent cannot pay now' }], teacher)
    await h.fuLogContact([{ studentUuid: 'u4', outcome: 'PROMISED', promisedOn: '2026-12-05' }], teacher)
    const s = (await h.fuMyClass([], teacher)).summary
    expect(s.call + s.hold + s.metLedger + s.adminQueue).toBe(s.total); expect(s.adminQueue).toBe(1); expect(s.hold).toBe(1)
  })
})

describe('teacher outcomes', () => {
  it('No answer: teacher is not asked to call again while the office notice is pending; back to Need a call after the retry date', async () => {
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'NO_ANSWER' }], teacher)
    let w = await wf('Bala'); expect(w).toMatchObject({ group: 'HOLD', code: 'NO_ANSWER_NOTICE', until: '2026-11-27', retryOn: '2026-11-27', reminder: { stage: 3, sent: false } })
    TODAY = '2026-11-27'; w = await wf('Bala'); expect(w.group).toBe('CALL'); expect(w.code).toBe('NO_ANSWER'); expect(w.retryOn).toBe('2026-11-27')
  })
  it('Wrong number is never held for a WhatsApp notice', async () => {
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'WRONG_NUMBER' }], teacher)
    expect(await wf('Bala')).toMatchObject({ group: 'CALL', code: 'NO_ANSWER' })
  })
  it('Payment commitment: one date, optional amount and quick note, goes On hold until the date', async () => {
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-05', committedAmount: 5000, response: 'PAY_INSTALMENTS', remark: 'after harvest' }], teacher)
    const w = await wf('Bala'); expect(w).toMatchObject({ group: 'HOLD', code: 'COMMITMENT', until: '2026-12-05', committedAmount: 5000, commitNote: 'PAY_INSTALMENTS' })
    const row = T.tables.fu_contacts[0]; expect(row.committed_amount).toBe(5000); expect(row.response).toBe('PAY_INSTALMENTS'); expect(row.remark).toBe('after harvest')
  })
  it('commitment without an amount is fine; amount is optional', async () => {
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-05' }], teacher)
    expect(T.tables.fu_contacts[0].committed_amount).toBeUndefined(); expect((await wf('Bala')).committedAmount).toBeNull()
  })
  it('validations: amount only with a commitment, positive, valid codes', async () => {
    await expect(h.fuLogContact([{ studentUuid: 'u2', outcome: 'NO_ANSWER', committedAmount: 100 }], teacher)).rejects.toThrow(/only be recorded with a payment commitment/)
    await expect(h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-05', committedAmount: -5 }], teacher)).rejects.toThrow(/positive/)
    await expect(h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-05', response: 'BOGUS' }], teacher)).rejects.toThrow(/valid note/)
    await expect(h.fuLogContact([{ studentUuid: 'u2', outcome: 'REFERRED', response: 'BOGUS', remark: 'Parent cannot pay now' }], teacher)).rejects.toThrow(/valid reason/)
    await expect(h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED' }], teacher)).rejects.toThrow(/promised/i)
  })
  it('legacy outcomes keep working: undated REACHED/REFUSED => Need a call; dated REACHED => On hold until the date (D2)', async () => {
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'REACHED' }], teacher); expect((await wf('Bala')).group).toBe('CALL')
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'REFUSED' }], teacher); expect((await wf('Bala')).group).toBe('CALL')
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'REACHED', promisedOn: '2026-12-09' }], teacher); expect(await wf('Bala')).toMatchObject({ group: 'HOLD', until: '2026-12-09' })
  })
})

describe('automatic return when dates arrive (D3: ON the date) and ledger verification', () => {
  beforeEach(async () => { await h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-05' }], teacher) })
  it('day before: still On hold', async () => { TODAY = '2026-12-04'; expect((await wf('Bala')).group).toBe('HOLD') })
  it('ON the promised date, unpaid: NOT a call yet — promised, waiting (grace period)', async () => { TODAY = '2026-12-05'; expect(await wf('Bala')).toMatchObject({ group: 'HOLD', code: 'PROMISE_GRACE', dueToday: false, overdue: false, reminder: { stage: 0 } }) })
  it('after the date, unpaid: Need a call and overdue', async () => { TODAY = '2026-12-09'; expect(await wf('Bala')).toMatchObject({ group: 'CALL', overdue: true }) })
  it('date passed and the ledger now shows the requirement met: Payment requirement met', async () => { TODAY = '2026-12-09'; pay(2, '2026-12-04', 2000); expect((await wf('Bala')).group).toBe('MET') })
  it('a verbal "I paid" without a ledger payment never moves it', async () => {
    TODAY = '2026-12-09'; await h.fuLogContact([{ studentUuid: 'u2', outcome: 'REFERRED', response: 'CLAIMS_PAID', remark: 'says paid last week' }], teacher)
    expect((await wf('Bala')).group).toBe('ADMIN')
  })
})

describe('referral and administrator decisions', () => {
  beforeEach(async () => { await h.fuLogContact([{ studentUuid: 'u2', outcome: 'REFERRED', response: 'WILL_SEE_PRINCIPAL', remark: 'wants to talk' }], teacher) })
  it('referral goes to the separate administration queue with its reason', async () => {
    expect(await wf('Bala')).toMatchObject({ group: 'ADMIN', code: 'REFERRED', referral: { reason: 'WILL_SEE_PRINCIPAL', remark: 'wants to talk' } })
    expect((await h.fuMyClass([], teacher)).summary.adminQueue).toBe(1)
  })
  it('only administrators can decide', async () => {
    await expect(h.fuAdminDecide([{ studentUuid: 'u2', decision: 'HOLD', reviewOn: '2026-12-20' }], teacher)).rejects.toThrow(/Management only/)
  })
  it('only two decisions exist and they are validated', async () => {
    await expect(h.fuAdminDecide([{ studentUuid: 'u2', decision: 'RESOLVED' }], admin)).rejects.toThrow(/Choose a decision/)
    await expect(h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 0 }], admin)).rejects.toThrow(/amount/)
    await expect(h.fuAdminDecide([{ studentUuid: 'u2', decision: 'HOLD', reason: 'OTHER', reviewOn: '2026-11-25' }], admin)).rejects.toThrow(/after today/)
    await expect(h.fuAdminDecide([{ studentUuid: 'u2', decision: 'HOLD', reviewOn: '2026-12-20' }], admin)).rejects.toThrow(/why the case is on hold/)
    await expect(h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 500, reviewOn: '2026-11-20' }], admin)).rejects.toThrow(/after today/)
    await expect(h.fuAdminDecide([{ studentUuid: 'u2', decision: 'HOLD' }], admin)).rejects.toThrow(/review date/)
  })
  it('Specify amount: leaves the queue, returns to Need a call, teacher sees the instruction; referral never reappears', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 8000, note: 'Pay 8000 this month' }], admin)
    const w = await wf('Bala'); expect(w).toMatchObject({ group: 'CALL', code: 'ADMIN_AMOUNT', instruction: { amount: 8000, note: 'Pay 8000 this month', kind: 'REQUIRE_AMOUNT' } })
    expect((await h.fuMyClass([], teacher)).summary.adminQueue).toBe(0)
    TODAY = '2026-12-30'; expect((await wf('Bala')).group).toBe('CALL')   // never falls back into the queue
  })
  it('Specify amount: becomes Payment requirement met only when allocated payments after the decision reach the amount', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 1500 }], admin)
    TODAY = '2026-12-01'; pay(2, '2026-11-26', 1000); expect((await wf('Bala')).group).toBe('CALL')
    pay(2, '2026-11-28', 600); expect(await wf('Bala')).toMatchObject({ group: 'MET', code: 'DECISION_CLEARED' })   // 1600 >= 1500, still below the 2000 monthly minimum
  })
  it('after the decision the teacher communicates it: commitment => On hold; no answer => Need a call', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 3000 }], admin)
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'NO_ANSWER' }], teacher); expect((await wf('Bala')).code).toBe('NO_ANSWER_NOTICE')
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-09', committedAmount: 3000 }], teacher); expect((await wf('Bala')).group).toBe('HOLD')
  })
  it('On hold decision: stays On hold until the review date, returns ON that date, queue is cleared', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'HOLD', reason: 'HARDSHIP', reviewOn: '2026-12-10', note: 'family issue' }], admin)
    expect(await wf('Bala')).toMatchObject({ group: 'HOLD', code: 'ADMIN_REVIEW_HOLD', until: '2026-12-10' })
    TODAY = '2026-12-09'; expect((await wf('Bala')).group).toBe('HOLD')
    TODAY = '2026-12-10'; expect(await wf('Bala')).toMatchObject({ group: 'CALL', code: 'ADMIN_REVIEW_DUE', dueToday: true })
    TODAY = '2026-12-20'; expect(await wf('Bala')).toMatchObject({ group: 'CALL', overdue: true })
  })
  it('On hold decision: if the ledger shows the requirement met by the review date it goes straight to Payment requirement met', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'HOLD', reason: 'RECENT_PAYMENT', reviewOn: '2026-12-10' }], admin)
    TODAY = '2026-12-10'; pay(2, '2026-12-08', 2000); expect((await wf('Bala')).group).toBe('MET')
  })
  it('a second referral after a decision returns to the queue; a newer decision supersedes the older', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'HOLD', reason: 'RECENT_PAYMENT', reviewOn: '2026-12-10' }], admin)
    TODAY = '2026-12-11'
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'REFERRED', response: 'DISPUTES_AMOUNT', remark: 'Parent cannot pay now' }], teacher); expect((await wf('Bala')).group).toBe('ADMIN')
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 1000 }], admin); expect((await wf('Bala')).code).toBe('ADMIN_AMOUNT')
  })
  it('administrator view carries the decision; history shows contacts and decisions; audit written; no fee table written', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 8000, note: 'n' }], admin)
    expect((await find('Bala', admin)).admin.decision).toMatchObject({ decision: 'REQUIRE_AMOUNT', amount: 8000, decidedBy: 'Principal' })
    const hist = await h.fuContactHistory(['u2'], admin); expect(hist.map((x: any) => x.outcome)).toEqual(['ADMIN_AMOUNT', 'REFERRED'])
    expect(T.state.audits.some((a: any) => a.p_action === 'ADMIN_DECIDE_AMOUNT')).toBe(true)
    expect(T.state.writes.filter((x) => x.includes('fee_'))).toEqual([])
  })
  it('teacher payload contains no ledger figures', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 8000 }], admin)
    const json = JSON.stringify(await h.fuMyClass([], teacher)); expect(json).not.toMatch(/outstanding|billed|balance|internal|priorityBalance|paidInWindow|"admin"/i)
  })
})

describe('more administrator options: amount with optional follow-up date, hold reasons, fee detail', () => {
  beforeEach(async () => { await h.fuLogContact([{ studentUuid: 'u2', outcome: 'REFERRED', response: 'REFUSED_TO_PAY', remark: 'Parent cannot pay now' }], teacher) })
  it('amount WITHOUT a follow-up date: goes straight to Need a call', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 2000 }], admin)
    expect(await wf('Bala')).toMatchObject({ group: 'CALL', code: 'ADMIN_AMOUNT', instruction: { amount: 2000, followUpOn: null } })
  })
  it('amount WITH a follow-up date: On hold (no call) until that date, then Need a call ON the date', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 2000, reviewOn: '2026-12-05', note: 'after salary' }], admin)
    expect(await wf('Bala')).toMatchObject({ group: 'HOLD', code: 'ADMIN_AMOUNT_WAIT', until: '2026-12-05', instruction: { amount: 2000 } })
    TODAY = '2026-12-05'; expect(await wf('Bala')).toMatchObject({ group: 'CALL', code: 'ADMIN_AMOUNT', dueToday: true })
    TODAY = '2026-12-09'; expect(await wf('Bala')).toMatchObject({ group: 'CALL', overdue: true })
  })
  it('amount with a follow-up date is still Met as soon as the ledger shows the amount paid', async () => {
    await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'REQUIRE_AMOUNT', amount: 1000, reviewOn: '2026-12-05' }], admin)
    TODAY = '2026-11-30'; pay(2, '2026-11-28', 1000); expect(await wf('Bala')).toMatchObject({ group: 'MET', code: 'DECISION_CLEARED' })
  })
  it('hold needs a reason from the short list; the reason is stored and shown to the teacher', async () => {
    for (const r of ['RECENT_PAYMENT', 'MEET_PRINCIPAL', 'HARDSHIP', 'CONCESSION', 'OTHER']) {
      await h.fuLogContact([{ studentUuid: 'u2', outcome: 'REFERRED', response: 'OTHER', remark: 'Parent cannot pay now' }], teacher)
      await h.fuAdminDecide([{ studentUuid: 'u2', decision: 'HOLD', reason: r, reviewOn: '2026-12-25' }], admin)
      expect((await wf('Bala')).instruction.reason).toBe(r)
    }
    expect(T.tables.fu_admin_decisions.at(-1).reason_code).toBe('OTHER')
    const hist = await h.fuContactHistory(['u2'], admin); expect(hist[0]).toMatchObject({ outcome: 'ADMIN_HOLD', response: 'OTHER' })
  })
  it('fee detail: admin only; totals, categories, last payment with date + category, full history; read-only', async () => {
    pay(2, '2026-11-20', 700); T.tables.fee_payments.at(-1).receipt_id = 'R-1'; T.tables.fee_payments.at(-1).mode = 'UPI'
    T.state.writes.length = 0
    await expect(h.fuAdminFeeDetail(['u2'], teacher)).rejects.toThrow(/Management only/)
    const d = await h.fuAdminFeeDetail(['u2'], admin)
    expect(d).toMatchObject({ studentId: 'S2', assigned: 20000, paid: 700, outstanding: 19300 })
    expect(d.byType.find((x: any) => x.code === 'TUITION')).toMatchObject({ assigned: 20000, paid: 700, balance: 19300 })
    expect(d.lastPayment).toMatchObject({ date: '2026-11-20', amount: 700, receipt: 'R-1', mode: 'UPI', categories: [{ code: 'TUITION', amount: 700 }] })
    expect(d.payments.length).toBe(1); expect(T.state.writes).toEqual([])
  })
  it('a voided payment is listed but never counted or shown as the last payment', async () => {
    pay(2, '2026-11-20', 700); pay(2, '2026-11-22', 900); T.tables.fee_payments.at(-1).void = true; T.tables.fee_payments.at(-1).void_reason = 'wrong entry'
    const d = await h.fuAdminFeeDetail(['u2'], admin)
    expect(d.paid).toBe(700); expect(d.lastPayment.date).toBe('2026-11-20'); expect(d.payments.map((p: any) => p.void)).toEqual([true, false])
  })
})


describe('teacher limits and mandatory referral reason', () => {
  const teacherOutcome = (o: any) => h.fuLogContact([{ studentUuid: 'u2', ...o }], teacher)
  it('a teacher can promise up to 2 weeks from the call date, not beyond', async () => {
    await teacherOutcome({ outcome: 'PROMISED', promisedOn: '2026-12-09' })                                   // exactly 14 days
    await expect(teacherOutcome({ outcome: 'PROMISED', promisedOn: '2026-12-10' })).rejects.toThrow(/up to 2 weeks/)
    await expect(teacherOutcome({ outcome: 'REACHED', promisedOn: '2027-01-30' })).rejects.toThrow(/up to 2 weeks/)
  })
  it('administration has no limit on dates', async () => {
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2027-03-01' }], admin)
    expect((await h.fuContactHistory(['u2'], admin)).some((x: any) => x.promised_on === '2027-03-01')).toBe(true)
  })
  it('sending to administration needs a typed reason', async () => {
    await expect(teacherOutcome({ outcome: 'REFERRED', response: 'OTHER' })).rejects.toThrow(/type the reason/)
    await expect(teacherOutcome({ outcome: 'REFERRED', response: 'OTHER', remark: '   ' })).rejects.toThrow(/type the reason/)
    await expect(teacherOutcome({ outcome: 'REFERRED', response: 'OTHER', remark: 'ok' })).rejects.toThrow(/type the reason/)
    await teacherOutcome({ outcome: 'REFERRED', response: 'OTHER', remark: 'Father lost job, wants to meet principal' })
    expect((await wf('Bala')).group).toBe('ADMIN')
  })
})

describe('administrator "please call" override', () => {
  it('forces a call until the teacher logs a contact; then the teacher outcome decides; a newer override calls again', async () => {
    await h.fuSetOverride(['u2', 'FOLLOW_UP', 'Minimum fee must be paid', 'Please call'], admin)
    expect(await wf('Bala')).toMatchObject({ group: 'CALL', code: 'ADMIN_OVERRIDE' })
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'PROMISED', promisedOn: '2026-12-05' }], teacher)
    expect(await wf('Bala')).toMatchObject({ group: 'HOLD', code: 'COMMITMENT', until: '2026-12-05' })
    await h.fuSetOverride(['u2', 'FOLLOW_UP', 'Call again'], admin)
    expect(await wf('Bala')).toMatchObject({ group: 'CALL', code: 'ADMIN_OVERRIDE' })
  })
  it('a "no call" override still holds regardless of contacts', async () => {
    await h.fuSetOverride(['u2', 'NONE', 'sibling arrangement'], admin)
    await h.fuLogContact([{ studentUuid: 'u2', outcome: 'NO_ANSWER' }], teacher)
    expect(await wf('Bala')).toMatchObject({ group: 'HOLD', code: 'ADMIN_OVERRIDE' })
  })
})
