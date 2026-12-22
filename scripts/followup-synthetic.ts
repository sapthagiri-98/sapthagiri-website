// SYNTHETIC DATA ONLY (194 made-up students, same class sizes as the school). Shared by the local preview servers.
export const TODAY = '2026-12-16'
const SIZES: Record<string, number> = { Nursery: 16, LKG: 14, UKG: 16, '1': 16, '2': 11, '3': 15, '4': 21, '5': 12, '6': 10, '7': 14, '8': 18, '9': 15, '10': 16 }   // = 194
const minus = (d: string, n: number) => new Date(Date.parse(d) - n * 86400000).toISOString().slice(0, 10)
const plus = (d: string, n: number) => minus(d, -n)

export function synthetic() {
  const students: any[] = [], enr: any[] = [], charges: any[] = [], pays: any[] = [], allocs: any[] = [], contacts: any[] = [], holds: any[] = [], ovr: any[] = [], decisions: any[] = []
  let sn = 0, pid = 100, cid = 1; const reminders: any[] = []
  const users: any[] = [{ id: 1, name: 'Principal', role: 'Management', is_active: true }]
  const inch: any[] = []
  Object.keys(SIZES).forEach((cls, ci) => {
    const uid = 10 + ci, tname = cls === '10' ? 'Class Ten Teacher' : 'Class ' + cls + ' Teacher'
    users.push({ id: uid, name: tname, role: 'Teacher', is_active: true })
    inch.push({ id: 500 + ci, class_code: cls, user_id: uid, user_name: tname, is_primary: true, active: true, assigned_at: '2026-06-01T00:00:00Z' })
    for (let k = 0; k < SIZES[cls]; k++) {
      sn++
      const u = 'u' + sn, sid = 'T' + String(sn).padStart(4, '0'), name = 'Student ' + String(sn).padStart(3, '0')
      students.push({ student_uuid: u, student_id: sid, name, father_name: 'Parent ' + sn, phone1: '98480' + String(10000 + sn * 37).slice(-5), is_active: true })
      enr.push({ id: sn, student_uuid: u, academic_year: '2026-27', class: cls, enrollment_type: 'Regular', leaving_date: null })
      charges.push({ student_id: sid, academic_year: '2026-27', fee_type_code: 'TUITION', amount: 35000 })
      const ct = (on: string, outcome: string, extra: any = {}) => contacts.push({ id: cid++, student_uuid: u, class_code: cls, academic_year: '2026-27', contacted_on: on, outcome, created_by: tname, created_at: on + 'T10:00:00Z', ...extra })
      const pay = (date: string | null, amt: number) => { pays.push({ id: pid, student_id: sid, receipt_year: '2026-27', pay_date: date, amount: amt, void: false }); allocs.push({ payment_id: pid, academic_year: '2026-27', fee_type_code: 'TUITION', amount: amt }); pid++ }
      const m = sn % 20   // deterministic scenario mix
      if (m === 0 || m === 1 || m === 2 || m === 3 || m === 4) { /* unpaid, never contacted -> Call needed */ }
      else if (m === 5 || m === 6) { ct(minus(TODAY, 20), 'PROMISED', { promised_on: minus(TODAY, 6), remark: 'Will pay this week' }) }                 // overdue promise -> Call needed (OVERDUE)
      else if (m === 7) { ct(minus(TODAY, 5), 'NO_ANSWER') }                                                                                      // retry due -> Call needed
      else if (m === 8 || m === 9) { ct(minus(TODAY, 3), 'PROMISED', { promised_on: plus(TODAY, 12), committed_amount: 5000, response: 'PAY_INSTALMENTS', remark: 'Will pay after salary' }) }       // future promise -> Waiting
      else if (m === 10) { ct(minus(TODAY, 4), 'PROMISED', { promised_on: plus(TODAY, 24), remark: 'Harvest money in January' }) }              // promise ~3 weeks out -> Waiting
      else if (m === 11) { ct(minus(TODAY, 2), 'REACHED', { promised_on: plus(TODAY, 30), remark: 'Parent asked to call next month' }) }           // follow-up date -> Waiting
      else if (m === 12) { ct(minus(TODAY, 8), 'REACHED', { remark: 'Spoke to mother' }) }                                                        // recent contact -> Waiting
      else if (m === 13) { holds.push({ id: 700 + sn, student_uuid: u, hold_until: plus(TODAY, 20), reason: 'Family emergency', active: true, set_by: 'Principal' }) }   // admin hold -> Waiting (On hold)
      else if (m === 14) { ct(minus(TODAY, 9), 'REFERRED', { referred: true, response: ['REFUSED_TO_PAY', 'WILL_SEE_PRINCIPAL', 'CLAIMS_PAID', 'STOP_CALLING', 'DISPUTES_AMOUNT', 'OTHER'][sn % 6], remark: 'Parent refuses to pay in instalments' })
        if (sn === 34) decisions.push({ id: 800, student_uuid: u, class_code: cls, academic_year: '2026-27', decision: 'REQUIRE_AMOUNT', amount: 8000, review_on: null, note: 'Parent must clear Rs 8000 this month', decided_by: 'Principal', decided_at: minus(TODAY, 3) + 'T12:00:00Z' })   // decided: back in Need a call with the amount
        if (sn === 74) decisions.push({ id: 801, student_uuid: u, class_code: cls, academic_year: '2026-27', decision: 'HOLD', amount: null, review_on: plus(TODAY, 14), note: 'Family illness', decided_by: 'Principal', decided_at: minus(TODAY, 3) + 'T12:00:00Z' })   // decided: On hold
        if (sn === 54) decisions.push({ id: 802, student_uuid: u, class_code: cls, academic_year: '2026-27', decision: 'HOLD', amount: null, review_on: TODAY, note: 'Review today', decided_by: 'Principal', decided_at: minus(TODAY, 3) + 'T12:00:00Z' }) }   // review date is today: back in Need a call                  // sent to administration -> Resolved/Admin review
      else if (m === 15) { pay(null, 3000) }                                                                                                      // undated payment -> Awaiting verification
      else if (m >= 16) { pay(minus(TODAY, 5), Math.max(3000, 3000 + (m % 3) * 500)) }                                                            // minimum paid -> Requirement met
      if (sn === 3) ovr.push({ id: 900, student_uuid: u, action: 'FOLLOW_UP', reason: 'Too long wait. Last payment in June', teacher_note: 'Last payment was in June. Minimum fee payment is a must.', expires_on: null, active: true, set_by: 'Principal' })
      // promise grace period (reminders sent by hand by the administrator): today, yesterday, yesterday with reminder 1 already sent, two days ago
      if (sn === 24) ct(minus(TODAY, 4), 'PROMISED', { promised_on: TODAY, committed_amount: 3000, response: 'PAY_FULL' })
      if (sn === 44) ct(minus(TODAY, 5), 'PROMISED', { promised_on: minus(TODAY, 1), committed_amount: 4000 })
      if (sn === 64) { ct(minus(TODAY, 6), 'PROMISED', { promised_on: minus(TODAY, 1) }); reminders.push({ id: 1, student_uuid: u, contact_id: cid - 1, stage: 1, sent_by: 'Principal', sent_at: minus(TODAY, 1) + 'T12:00:00Z' }) }
      if (sn === 84) ct(minus(TODAY, 7), 'PROMISED', { promised_on: minus(TODAY, 2), committed_amount: 3500 })
      if (sn === 3) ct(minus(TODAY, 8), 'PROMISED', { promised_on: '2027-01-08', remark: 'Parent will pay after harvest' })                             // override outranks a future promise
    }
  })
  return { users, students, student_enrollments: enr, fee_settings: [{ key: 'CurrentYear', value: '2026-27' }], fee_charges: charges, fee_payments: pays, fee_payment_allocations: allocs,
    fu_reminders: reminders, fu_contacts: contacts, fu_holds: holds, fu_overrides: ovr, fu_admin_decisions: decisions, class_incharge: inch }
}

