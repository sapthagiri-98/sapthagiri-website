// @vitest-environment node
// Student / Parent portal. Synthetic data only. Fees are compared with the real fees-api code.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { transformSync } from 'esbuild'
import { makeFuDb } from './helpers/fudb'
import { createStudentService } from '../../supabase/functions/student-portal-api/student-service'
import { feeYears } from '../../supabase/functions/student-portal-api/student-fees'
import { studentSeed, STUDENT_ACCOUNTS } from '../../scripts/student-synthetic'

const PW = Object.fromEntries(STUDENT_ACCOUNTS.map((a) => [a.id, a.password])), ADMIN = { name: 'Admin', role: 'Management' }
const TODAY = '2026-12-23', NOW = Date.parse(TODAY + 'T06:00:00Z')
const ROOT = path.resolve(__dirname, '../..')
function setup(change?: (t: any) => void, opt: any = {}) {
  const seed = studentSeed(TODAY); change?.(seed)
  const T = makeFuDb(seed); let now = NOW
  const svc = createStudentService(T.db, { secret: 'test-secret', adminPassword: 'pay-pw', now: () => now, ...opt })
  return { T, svc, setNow: (n: number) => { now = n }, login: async (id: string) => (await svc.call('spLogin', [id, PW[id]], '')).token as string }
}
/** Runs a real edge function file over the in-memory database. */
function realApi(name: string, db: any) {
  let h: any
  const src = fs.readFileSync(path.join(ROOT, 'supabase/functions', name, 'index.ts'), 'utf8').replace(/^import .*$/mg, '')
  const wrap = { rpc: async () => ({ data: { name: 'Admin', role: 'Management' }, error: null }), from: (t: string) => { const q = db.from(t); q.range ??= () => q; q.is = (k: string, v: any) => { q.f.push((r: any) => (r[k] ?? null) === v); return q }; q.ilike = (k: string, v: any) => { q.f.push((r: any) => String(r[k]).toLowerCase() === String(v).toLowerCase()); return q }; return q } }
  new Function('createClient', 'Deno', transformSync(src, { loader: 'ts' }).code)(() => wrap, { env: { get: () => 'x' }, serve: (f: any) => { h = f } })
  return async (fn: string, args: any[]) => { const r = JSON.parse(await (await h(new Request('http://x', { method: 'POST', headers: { 'x-session-token': 't' }, body: JSON.stringify({ fn, args }) }))).text()); if (!r.ok) throw new Error(fn + ': ' + r.error); return r.data }
}

describe('signing in', () => {
  it('uses the father’s mobile number, in the usual ways of typing it, and refuses everyone else with the same message', async () => {
    const { svc } = setup()
    for (const pw of ['9000000091', '+91 90000 00091', '09000000091']) expect((await svc.call('spLogin', [' s202600091 ', pw], '')).profile).toMatchObject({ id: 'S202600091', className: 'Class 9' })
    for (const [id, pw] of [['S202600091', '9000000031'], ['S202600091', 'student123'], ['S202600091', '00091'], ['S202600099', '9000000099'], ['S999999999', '9000000091'], ['Admin', '9000000091'], ['', ''], ['S202600091', '']]) await expect(svc.call('spLogin', [id, pw], '')).rejects.toThrow('Student ID or password is not correct.')
  })
  it('refuses a student without a usable number', async () => {
    for (const phone1 of [null, '', '12345']) { const { svc } = setup((t) => { t.students.find((x: any) => x.student_id === 'T20101').phone1 = phone1 }); for (const pw of ['12345', '9000000101', 'x']) await expect(svc.call('spLogin', ['T20101', pw], '')).rejects.toThrow('not correct') }
  })
  it('stops guessing after 8 wrong tries, even with the right password, for 10 minutes', async () => {
    const { svc, login, setNow } = setup()
    for (let i = 0; i < 8; i++) await expect(svc.call('spLogin', ['T20101', 'x' + i], '')).rejects.toThrow('not correct')
    await expect(login('T20101')).rejects.toThrow('Too many attempts')
    await login('P20260031'); setNow(NOW + 11 * 60000); await login('T20101')
  })
  it('is switched off without a signing key', async () => { await expect(setup(undefined, { secret: '' }).login('T20101')).rejects.toThrow('not enabled') })
  it('refuses a missing, changed, swapped or expired token, and a student who leaves loses access at once', async () => {
    const { svc, login, setNow, T } = setup(), tok = await login('S202600091'), [, exp, sig] = tok.split('.')
    for (const bad of ['', 'x', 'u-t10.' + exp + '.' + sig, 'u-s9.' + (Number(exp) + 1) + '.' + sig, 'u-s9.' + exp + '.']) await expect(svc.call('spFees', [], bad)).rejects.toThrow('sign in again')
    await svc.call('spFees', [], tok)
    T.tables.student_enrollments.find((e) => e.student_uuid === 'u-s9' && e.academic_year === '2026-27')!.leaving_date = '2026-12-20'
    await expect(svc.call('spFees', [], tok)).rejects.toThrow('sign in again')
    const t2 = await login('T20101'); setNow(NOW + 8 * 86400000); await expect(svc.call('spHome', [], t2)).rejects.toThrow('sign in again')
  })
})

describe('own data only, and reading only', () => {
  it('never returns another student, whatever is sent, and never writes', async () => {
    const { svc, login, T } = setup(), tok = await login('S202600091')
    for (const fn of svc.functions.filter((f) => !['spLogin', 'spSendFeedback'].includes(f))) {
      const plain = JSON.stringify(await svc.call(fn, [], tok))
      for (const other of ['Other Sample', 'S202600092', 'u-s9b', 'Charan', 'T20101', '9000000']) expect(plain, fn).not.toContain(other)
      if (fn !== 'spDiary') expect(JSON.stringify(await svc.call(fn, ['S202600092', { studentId: 'T20101' }], tok)), fn).toBe(plain)
    }
    for (const fn of ['constructor', 'spReport', 'pfList', 'pfMarkRead']) await expect(svc.call(fn, ['pay-pw'], tok)).rejects.toThrow('Unknown function')
    expect(T.state.writes).toEqual([]); expect(T.state.audits).toEqual([])
  })
  it('the only table the source writes to is parent_feedback', () => {
    const src = fs.readFileSync(path.join(ROOT, 'supabase/functions/student-portal-api/student-service.ts'), 'utf8'), writes = src.match(/.*\.(insert|update|upsert|delete)\(.*/g)!.filter((l) => !/tries\.delete/.test(l))
    expect(writes).toHaveLength(2); for (const l of writes) expect(l).toContain('rawDb.from("parent_feedback")')
    for (const f of ['student-fees.ts', 'index.ts']) expect(fs.readFileSync(path.join(ROOT, 'supabase/functions/student-portal-api', f), 'utf8')).not.toMatch(/\.(insert|update|upsert|delete)\(/)
  })
  it('another student’s changed marks and payments do not move this student’s figures', async () => {
    const a = setup(), b = setup((t) => { t.exam_marks.forEach((m: any) => { if (m.student_id === 'S202600092') m.scored = 1 }); t.fee_payments.forEach((p: any) => { if (p.student_id === 'S202600092') p.amount = 1 }); t.attendance_records.forEach((r: any) => { if (r.student_uuid === 'u-s9b') r.status = 'A' }) })
    expect(await b.svc.call('spHome', [], await b.login('S202600091'))).toEqual(await a.svc.call('spHome', [], await a.login('S202600091')))
  })
})

describe('fees equal the office figures (fees-api)', () => {
  it('on 60 made-up ledgers, for every year', async () => {
    let s = 7; const r = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor(s / 2147483648 * n) }
    const seed: any = studentSeed(TODAY); seed.students = []; seed.fee_charges = []; seed.fee_payments = []; seed.fee_payment_allocations = []; seed.student_enrollments = []
    seed.fee_settings.push({ key: 'MigrationYear', value: '2025-26' }); seed.fee_types.forEach((t: any) => { t.active = true; t.kind = t.code })
    const codes = ['STUDY_MAT', 'MISC', 'TUITION', 'TRANSPORT']; let pid = 1
    for (let i = 0; i < 60; i++) {
      const id = 'S9' + (1000 + i); seed.students.push({ student_uuid: 'r' + i, student_id: id, name: 'R' + i, is_active: true })
      for (const y of ['2025-26', '2026-27']) {
        if (y === '2025-26' && r(5) === 0) continue
        const cs = codes.filter(() => r(4) > 0); if (r(2)) cs.push('OLD_DUE')
        cs.forEach((c) => seed.fee_charges.push({ student_id: id, academic_year: y, fee_type_code: c, amount: r(9) * 1000 + r(3) * 0.5 }))
        for (let k = r(4); k > 0; k--) { const parts = [...cs, 'OLD_DUE'].filter(() => r(2)).slice(0, 2).map((c) => [c, 100 + r(4000)] as const); if (!parts.length) continue; const pays = pid++; seed.fee_payments.push({ id: pays, receipt_id: 'R' + pays, student_id: id, receipt_year: y, pay_date: y.slice(0, 4) + '-0' + (6 + r(4)) + '-1' + r(9), mode: 'Cash', amount: parts.reduce((a, p) => a + p[1], 0), void: r(8) === 0 }); parts.forEach(([c, a]) => seed.fee_payment_allocations.push({ payment_id: pays, academic_year: y, fee_type_code: c, amount: a })) }
      }
    }
    const api = realApi('fees-api', makeFuDb(seed).db); let compared = 0
    for (const st of seed.students) {
      const own = (t: string) => seed[t].filter((x: any) => x.student_id === st.student_id), pays = own('fee_payments')
      const mine = feeYears(seed.fee_types, own('fee_charges'), pays, seed.fee_payment_allocations.filter((a: any) => pays.some((p: any) => p.id === a.payment_id)), '2026-27')
      for (const y of mine) {
        const office = await api('feeGetAccount', [y.year, st.student_id]); compared++
        expect({ opening: y.opening, charged: y.charged, collected: y.collected, remaining: y.balance }).toEqual({ opening: office.totals.openingBalance, charged: office.totals.charged, collected: office.totals.collected, remaining: office.totals.remaining })
        const rows = office.breakdown.filter((b: any) => b.assigned > 0.005 || b.paid > 0.005).map(({ code, assigned, paid, balance }: any) => ({ code, assigned: Math.round(assigned * 100) / 100, paid: Math.round(paid * 100) / 100, balance }))
        expect(y.heads.map(({ label: _l, ...h }: any) => h)).toEqual(rows)
      }
    }
    expect(compared).toBeGreaterThan(100)
  })
  it('shows years newest first, leaves out cancelled receipts and says where an unpaid balance went', async () => {
    const { svc, login } = setup(), f = await svc.call('spFees', [], await login('T20101'))
    expect(f.years.map((y: any) => [y.year, y.balance, y.carriedTo])).toEqual([['2026-27', 30000, ''], ['2025-26', 6000, '2026-27']])
    expect(f.years[0].heads[0]).toMatchObject({ code: 'OLD_DUE', assigned: f.years[1].balance })
    expect(JSON.stringify(f)).not.toContain('777')
  })
})

describe('parent feedback', () => {
  it('saves the message against the signed-in student and never shows it in the student portal', async () => {
    const { svc, login, T } = setup(), tok = await login('S202600091')
    expect(await svc.call('spSendFeedback', ['Complaint', '  <b>Bus</b> is late \n every day ', 'S202600092'], tok)).toEqual({ sent: true })
    expect(T.tables.parent_feedback).toMatchObject([{ student_uuid: 'u-s9', class: 'Class 9', kind: 'Complaint', message: '<b>Bus</b> is late \n every day' }])
    expect(T.state.writes).toEqual(['insert:parent_feedback'])
    for (const fn of svc.functions.filter((f) => !['spLogin', 'spSendFeedback'].includes(f))) expect(JSON.stringify(await svc.call(fn, [], tok))).not.toContain('is late')
    for (const [k, m] of [['Praise', 'x'], ['Other', '  '], ['Other', 'x'.repeat(2001)]]) await expect(svc.call('spSendFeedback', [k, m], tok)).rejects.toThrow('Please')
    await expect(svc.call('spSendFeedback', ['Other', 'x'], '')).rejects.toThrow('sign in again')
  })
  it('allows 5 messages a day for each student', async () => {
    const { svc, login, T } = setup(), tok = await login('S202600091')
    T.tables.parent_feedback = Array.from({ length: 6 }, (_, i) => ({ id: i, student_uuid: 'u-s9', created_at: i < 5 ? '2026-12-23T0' + i + ':00:00.000Z' : '2026-12-22T10:00:00.000Z' }))
    await expect(svc.call('spSendFeedback', ['Other', 'x'], tok)).rejects.toThrow('already sent 5'); await svc.call('spSendFeedback', ['Other', 'x'], await login('T20101'))
  })
  it('opens only for a Management login with the payroll password', async () => {
    const { svc, login, T } = setup(); await svc.call('spSendFeedback', ['Suggestion', 'More library time'], await login('P20260031'))
    for (const who of [null, { name: 'T', role: 'Teacher' }, { name: 'D', role: 'DTP' }, { ...ADMIN, is_active: false }]) for (const fn of svc.adminFunctions) await expect(svc.adminCall(fn, ['pay-pw', 1], who)).rejects.toThrow(/Management only|Not signed in/)
    for (const pw of ['', 'wrong', undefined]) await expect(svc.adminCall('pfList', [pw], ADMIN)).rejects.toThrow('Incorrect payroll password.')
    await expect(setup(undefined, { adminPassword: '' }).svc.adminCall('pfList', [''], ADMIN)).rejects.toThrow('not been configured')
    const [f] = await svc.adminCall('pfList', ['pay-pw'], ADMIN); expect(f).toMatchObject({ kind: 'Suggestion', message: 'More library time', studentId: 'P20260031', phone: '9000000031', readAt: null })
    await expect(svc.adminCall('pfMarkRead', ['wrong', f.id], ADMIN)).rejects.toThrow('Incorrect'); expect(T.tables.parent_feedback[0].read_at).toBeUndefined()
    await svc.adminCall('pfMarkRead', ['pay-pw', f.id], ADMIN); expect((await svc.adminCall('pfList', ['pay-pw'], ADMIN))[0]).toMatchObject({ readBy: 'Admin', message: 'More library time' })
    await expect(svc.adminCall('spFees', ['pay-pw'], ADMIN)).rejects.toThrow('Unknown function')
  })
})

describe('exams, diary, attendance, timetable', () => {
  it('upcoming exams start today, are dated and in order; marks keep an absence apart from a zero', async () => {
    const { svc, login } = setup((t) => { t.exam_plan.push({ class: '9', exam_name: 'Class Test 5', subject: 'Telugu', exam_date: TODAY, syllabus: 'A; B', max_marks: 20 }); t.exam_marks.find((m: any) => m.student_id === 'S202600091' && m.component === 'CT-1' && m.bucket === 'FA-1' && m.subject === 'Maths').scored = 0 })
    const e = await svc.call('spExams', [], await login('S202600091')), papers = e.upcoming.flatMap((x: any) => x.papers)
    expect(e.upcoming[0]).toMatchObject({ name: 'Class Test 5', from: TODAY, papers: [{ syllabus: ['A', 'B'] }] })
    expect(papers.every((p: any) => p.date >= TODAY)).toBe(true); expect(e.upcoming.map((x: any) => x.from)).toEqual(e.upcoming.map((x: any) => x.from).sort())
    const by = (l: string) => e.results.find((x: any) => x.label === l)
    expect(by('Class Test 1').papers.find((p: any) => p.subject === 'Maths')).toEqual({ subject: 'Maths', scored: 0, max: 20, absent: false })
    expect(by('Class Test 3').papers.find((p: any) => p.subject === 'Hindi')).toMatchObject({ scored: 0, absent: true })
    expect(by('Class Test 5').pending).toBe(2); expect(e.results[0].label).toBe('Class Test 5')
  })
  it('the diary stops at today and keeps to the class, including the older "Grade 3" spelling', async () => {
    const { svc, login } = setup((t) => { t.homework_entries.push({ entry_date: '2026-12-01', class: 'Grade 3', subject: 'Old spelling', homework: 'x' }, { entry_date: '2026-12-02', class: '4', subject: 'Other class', homework: 'x' }, { entry_date: '2026-12-03', class: '3', subject: 'Blank', homework: ' ' }) })
    const tok = await login('P20260031'), d = await svc.call('spDiary', ['2026-12'], tok), subj = d.entries.map((e: any) => e.subject)
    expect(d.entries[0].date).toBe(TODAY); expect(subj).toContain('Old spelling'); expect(subj).not.toContain('Other class'); expect(subj).not.toContain('Blank')
    expect((await svc.call('spDiary', ['2027-01'], tok)).entries).toEqual([])
  })
  it('counts attendance in half days', async () => {
    const { svc, login } = setup((t) => { const rec = (d: string, m: string, a?: string) => [{ student_uuid: 'u-s9', class: '9', att_date: d, session: 'Morning', status: m }, ...(a ? [{ student_uuid: 'u-s9', class: '9', att_date: d, session: 'Afternoon', status: a }] : [])]; t.attendance_records = [...rec('2026-11-30', 'P', 'P'), ...rec('2026-12-01', 'P', 'A'), ...rec('2026-12-02', 'A', 'A'), ...rec('2026-12-03', 'P')] })
    const a = await svc.call('spAttendance', [], await login('S202600091'))
    expect(a.total).toEqual({ present: 2, marked: 3.5, percent: 57 }); expect(a.months[0]).toMatchObject({ month: '2026-12', present: 1, marked: 2.5, absentDays: 1, halfDays: 1, percent: 40 })
  })
  it('period times are the ones teachers see, and phone numbers are not sent', async () => {
    const { svc, login } = setup((t) => t.hw_timetable.forEach((r: any) => { r.teacher_phone = '9111111111' })), page = fs.readFileSync(path.join(ROOT, 'Portal/my-schedule-component.js'), 'utf8')
    const t24 = (t: string) => { const [, h, m, ap] = /(\d+):(\d+) (AM|PM)/.exec(t)!; return String((+h % 12) + (ap === 'PM' ? 12 : 0)).padStart(2, '0') + ':' + m }
    for (const [id, name] of [['S202600091', 'HIGH_PERIODS'], ['P20260031', 'PRIMARY_PERIODS']]) {
      const src = new Function('return ' + new RegExp('var ' + name + ' = (\\{[\\s\\S]*?\\n  \\});').exec(page)![1])(), r = await svc.call('spTimetable', [], await login(id))
      expect(r.days[1].map((p: any) => [p.start, p.end])).toEqual(Object.values(src).map((p: any) => [t24(p.start), t24(p.end)])); expect(JSON.stringify(r)).not.toContain('9111111111')
    }
  })
})
