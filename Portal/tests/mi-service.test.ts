import { describe, it, expect } from 'vitest'
import { makeMemDb } from './helpers/memdb'
import { baseSeed, SESSIONS, CLASSES, YEAR, uuidOf } from './helpers/fixtures'
import { MI_UNIQUE, WK, DAYS, prior, SAT_2205, SAT_2100, SAT_2200, SUN, MON, seed, SES, mk, fakeRender } from './helpers/mi-fixtures'
import * as E from '../../supabase/functions/mi-api/mi-engine.ts'

describe('week boundaries (IST, Mon–Sat)', () => {
  it('Sunday and Monday map to the correct week', () => {
    expect(E.weekOf('2026-11-29')).toEqual({ start: '2026-11-23', end: '2026-11-28' })      // Sunday belongs to the week just ended
    expect(E.weekOf('2026-11-30').start).toBe('2026-11-30'); expect(E.weekOf('2026-11-28').start).toBe('2026-11-23')
  })
  it('last completed week flips at Saturday 22:00 IST', () => {
    expect(E.lastCompletedWeek(new Date('2026-11-28T16:29:00Z')).start).toBe('2026-11-16')   // 21:59 IST: still open
    expect(E.lastCompletedWeek(SAT_2200).start).toBe('2026-11-23')
    expect(E.lastCompletedWeek(SUN).start).toBe('2026-11-23'); expect(E.lastCompletedWeek(MON).start).toBe('2026-11-23')
    expect(E.istTime(new Date('2026-11-28T16:00:00Z'))).toBe('21:30')
  })
  it('verification window closes at 21:30 IST Saturday', () => {
    expect(E.isWeekOpenForVerification(new Date('2026-11-28T15:59:00Z'), WK, '21:30')).toBe(true)
    expect(E.isWeekOpenForVerification(new Date('2026-11-28T16:00:00Z'), WK, '21:30')).toBe(false)
    expect(E.isWeekOpenForVerification(new Date('2026-11-23T05:00:00Z'), WK, '21:30')).toBe(true)
  })
})

describe('attendance rules', () => {
  it('excludes holidays and Sundays, normalises class labels, applies the thresholds', () => {
    expect(E.isOff('2026-11-26', '3', 'Morning', [{ date_from: '2026-11-26', date_to: '2026-11-26', classes: 'ALL', session: 'Full Day' }])).toBe(true)
    expect(E.isOff('2026-11-29', '3', '', [])).toBe(true)
    expect(E.attendanceBand(89.9, DEFAULT_T)).toBe('ATTENTION'); expect(E.attendanceBand(84, DEFAULT_T)).toBe('HIGH'); expect(E.attendanceBand(74, DEFAULT_T)).toBe('CRITICAL'); expect(E.attendanceBand(95, DEFAULT_T)).toBe('OK'); expect(E.attendanceBand(null, DEFAULT_T)).toBe('NO_DATA')
  })
  it('flags the low class and the unmarked session, ignoring the holiday', async () => {
    const t = mk(SAT_2205); const d = await t.call('miDashboard', [WK], 'tok-admin')
    const c7 = d.metrics.find((m: any) => m.key === 'attendance_pct' && m.scope_id === '7'); expect(c7.value).toBe(50)
    expect(d.findings.some((f: any) => f.rule_key === 'att_band' && f.scope_id === '7' && f.severity === 'CRITICAL')).toBe(true)
    const miss = d.findings.find((f: any) => f.rule_key === 'att_missing'); expect(miss.detail).toContain('3 2026-11-25 Afternoon'); expect(miss.detail).not.toContain('2026-11-26')
    expect(d.metrics.find((m: any) => m.key === 'attendance_pct' && m.scope_id === 'Nursery')).toBeTruthy()   // 'NURSERY' label normalised
  })
  it('thresholds are editable and validated', async () => {
    const t = mk(SAT_2205); await expect(t.call('miSaveSettings', [{ thresholds: { attention: 80, high: 85, critical: 75 } }], 'tok-admin')).rejects.toThrow(/Thresholds/)
    await t.call('miSaveSettings', [{ thresholds: { attention: 99, high: 95, critical: 90 } }], 'tok-admin')
    const d = await t.call('miDashboard', [WK], 'tok-admin'); expect(d.thresholds.critical).toBe(90)
    await expect(t.call('miSaveSettings', [{}], 'tok-t2')).rejects.toThrow(/Management/)
  })
})

describe('data semantics', () => {
  it('missing scores are data-quality warnings, absent rows are not missing, declining students counted without names', async () => {
    const d = await mk(SAT_2205).call('miDashboard', [WK], 'tok-admin')
    const dq = d.findings.find((f: any) => f.rule_key === 'marks_missing'); expect(dq.kind).toBe('DATA_QUALITY'); expect(dq.title).toContain('1 exam mark')
    expect(d.metrics.find((m: any) => m.key === 'marks_declining_students').value).toBe(1)
    expect(JSON.stringify(d.findings)).not.toContain('Kid A')
  })
  it('fees: voids are kept apart from collections; allocation mismatch is a data-quality finding; no student detail', async () => {
    const d = await mk(SAT_2205).call('miDashboard', [WK], 'tok-admin'); const g = (k: string) => d.metrics.find((m: any) => m.key === k).value
    expect(g('fee_collected_week')).toBe(4000); expect(g('fee_void_week_amount')).toBe(5000); expect(g('fee_void_week_count')).toBe(1)
    expect(g('fee_outstanding')).toBe(11000); expect(g('fee_allocation_mismatch')).toBe(1)
    expect(d.findings.find((f: any) => f.rule_key === 'fee_alloc').kind).toBe('DATA_QUALITY')
    expect(d.metrics.some((m: any) => /upi/i.test(m.key))).toBe(false)                         // no verified UPI integration -> metric omitted
  })
  it('homework coverage is measured against the timetable, activities excluded; marks have no "overdue"', async () => {
    const d = await mk(SAT_2205).call('miDashboard', [WK], 'tok-admin')
    const h = d.metrics.find((m: any) => m.key === 'homework_coverage_pct' && m.scope_id === '4'); expect(h.denominator).toBe(2); expect(h.numerator).toBe(1)
    expect(JSON.stringify(d.findings)).not.toMatch(/overdue/i)
  })
  it('unmapped timetable teacher is a data-quality finding, never guessed', async () => {
    const d = await mk(SAT_2205).call('miDashboard', [WK], 'tok-admin'); expect(d.unmatchedTeachers.map((u: any) => u.name)).toEqual(['Mystery Person'])
    const t = mk(SAT_2205); await t.db.from('teacher_aliases').insert({ alias_name: 'mystery  person', user_id: 21 })
    expect((await t.call('miDashboard', [WK], 'tok-admin')).unmatchedTeachers).toEqual([])
  })
  it('growth shows aggregates only', async () => {
    const t = mk(SAT_2205, { sg_tasks: [{ academic_year: YEAR, status: 'DONE' }, { academic_year: YEAR, status: 'ABSENT' }, { academic_year: YEAR, status: 'PENDING' }, { academic_year: YEAR, status: 'PENDING' }] })
    const d = await t.call('miDashboard', [WK], 'tok-admin'); expect(d.metrics.find((m: any) => m.key === 'growth_assessment_completion').value).toBe(50); expect(d.sg).toEqual({ tasks: 4, done: 1, absent: 1, pending: 2 })
  })
})

describe('weekly verification', () => {
  it('a teacher sees only own responsibilities; unverified shows UNVERIFIED', async () => {
    const t = mk(SAT_2100); const r = await t.call('miMyVerifications', [WK], 'tok-t2')
    expect(r.items.every((i: any) => i.classCode === 'Nursery')).toBe(true); expect(r.items.length).toBe(4); expect(r.items.every((i: any) => i.status === 'UNVERIFIED')).toBe(true); expect(r.open).toBe(true)
  })
  it('subject teachers (exact name match) get homework/syllabus only for their class', async () => {
    const t = mk(SAT_2100, { users: [...seed().users, { id: 30, name: 'Anusha', role: 'Teacher', is_active: true }] })
    const m = await (t.svc.handlers as any).miMyVerifications([WK], { id: 30, name: 'Anusha', role: 'Teacher' })
    expect(m.items.map((i: any) => i.classCode + i.area).sort()).toEqual(['4HOMEWORK', '4SYLLABUS'])
  })
  it('confirm / missed / explained / issue; note required unless confirmed; update keeps one row', async () => {
    const t = mk(SAT_2100)
    await t.call('miSubmitVerification', [{ weekStart: WK, classCode: 'Nursery', area: 'ATTENDANCE', status: 'CONFIRMED' }], 'tok-t2')
    await expect(t.call('miSubmitVerification', [{ weekStart: WK, classCode: 'Nursery', area: 'HOMEWORK', status: 'MISSED' }], 'tok-t2')).rejects.toThrow(/note/i)
    await t.call('miSubmitVerification', [{ weekStart: WK, classCode: 'Nursery', area: 'HOMEWORK', status: 'EXPLAINED', note: 'Power cut' }], 'tok-t2')
    await t.call('miSubmitVerification', [{ weekStart: WK, classCode: 'Nursery', area: 'HOMEWORK', status: 'ISSUE', note: 'Timetable wrong' }], 'tok-t2')
    expect(t.tables.mi_verifications.length).toBe(2); expect(t.tables.mi_verifications.find((v: any) => v.area === 'HOMEWORK').status).toBe('ISSUE')
    expect(t.state.audits.length).toBe(3)
  })
  it('cannot submit for someone else\'s class or after the window closes', async () => {
    const t = mk(SAT_2100); await expect(t.call('miSubmitVerification', [{ weekStart: WK, classCode: 'LKG', area: 'ATTENDANCE', status: 'CONFIRMED' }], 'tok-t2')).rejects.toThrow(/not one of your/)
    const late = mk(new Date('2026-11-28T16:05:00Z')); await expect(late.call('miSubmitVerification', [{ weekStart: WK, classCode: 'Nursery', area: 'ATTENDANCE', status: 'CONFIRMED' }], 'tok-t2')).rejects.toThrow(/closed/)
    const wrong = mk(SAT_2100); await expect(wrong.call('miSubmitVerification', [{ weekStart: '2026-11-16', classCode: 'Nursery', area: 'ATTENDANCE', status: 'CONFIRMED' }], 'tok-t2')).rejects.toThrow(/closed/)
  })
  it('verified items are VERIFIED in the dashboard; the rest stay UNVERIFIED (not incomplete)', async () => {
    const t = mk(SAT_2100); await t.call('miSubmitVerification', [{ weekStart: WK, classCode: 'Nursery', area: 'ATTENDANCE', status: 'CONFIRMED' }], 'tok-t2')
    const d = await t.call('miDashboard', [WK], 'tok-admin'); const rs = d.responsibilities
    expect(rs.find((r: any) => r.classCode === 'Nursery' && r.area === 'ATTENDANCE').verification).toBe('CONFIRMED')
    expect(rs.find((r: any) => r.classCode === 'LKG' && r.area === 'ATTENDANCE').verification).toBe('UNVERIFIED')
    expect(d.findings.find((f: any) => f.rule_key === 'unverified').detail).toMatch(/does not mean/)
  })
})

describe('permissions', () => {
  it('teachers and DTP cannot use management endpoints', async () => {
    const t = mk(SAT_2205)
    for (const fn of ['miDashboard', 'miActions', 'miListReports', 'miSnapshots', 'miRunWeek']) await expect(t.call(fn, [WK], 'tok-t2'), fn).rejects.toThrow(/Management only/)
    await expect(t.call('miDashboard', [WK], 'tok-dtp')).rejects.toThrow(/Management only/)
  })
})

describe('Weekly Verification permission switch', () => {
  it('a teacher whose "Weekly Verification" permission is off cannot read or submit verifications server-side', async () => {
    const t = mk(SAT_2100); const off = { ...SES['tok-t2'], permissions: { 'Weekly Verification': false } }; const h = t.svc.handlers as any
    await expect(h.miMyVerifications([WK], off)).rejects.toThrow(/switched off/)
    await expect(h.miSubmitVerification([{ weekStart: WK, classCode: 'Nursery', area: 'ATTENDANCE', status: 'CONFIRMED' }], off)).rejects.toThrow(/switched off/)
    expect((await h.miWhoAmI([], off)).hasVerification).toBe(false)
    expect((await h.miMyVerifications([WK], SES['tok-t2'])).items.length).toBeGreaterThan(0)
  })
})

describe('actions tracker', () => {
  it('creates, tracks history, derives OVERDUE, carries forward, requires remarks to close/defer', async () => {
    const t = mk(SAT_2205); const a = await t.call('miSaveAction', [{ description: 'Fix Nursery attendance marking', ownerUserId: 2, priority: 'HIGH', dueDate: '2026-11-25', meetingWeek: WK }], 'tok-admin')
    expect(a.status).toBe('PENDING'); expect((await t.call('miActions', ['OVERDUE'], 'tok-admin')).actions.length).toBe(1)
    await t.call('miSetActionStatus', [a.id, 'IN_PROGRESS', 'started'], 'tok-admin'); await expect(t.call('miSetActionStatus', [a.id, 'DEFERRED', ''], 'tok-admin')).rejects.toThrow(/remark/)
    const d = await t.call('miDashboard', ['2026-11-30'], 'tok-admin'); expect(d.actions.carried.length).toBe(1)      // carried into the next week's view
    await t.call('miSetActionStatus', [a.id, 'COMPLETED', 'done'], 'tok-admin')
    const h = await t.call('miActionHistory', [a.id], 'tok-admin'); expect(h.map((x: any) => x.to_status)).toEqual(['PENDING', 'IN_PROGRESS', 'COMPLETED'])
    await expect(t.db.from('mi_action_history').update({ remark: 'x' }).eq('action_id', a.id)).resolves.toMatchObject({ error: { message: /append-only/ } })
    await expect(t.call('miSaveAction', [{ description: 'x' }], 'tok-t2')).rejects.toThrow(/Management/)
  })
})

describe('weekly run: idempotent, resumable, immutable', () => {
  it('cron outside Saturday 22:00 / Sunday does nothing', async () => {
    const t = mk(new Date('2026-11-28T16:00:00Z'), {}, fakeRender); expect((await (t.svc.handlers as any).miRunWeek([{}], { role: 'System', name: 'cron' })).skipped).toBe(true)
    const w = mk(MON, {}, fakeRender); expect((await (w.svc.handlers as any).miRunWeek([{}], { role: 'System', name: 'cron' })).skipped).toBe(true)
  })
  it('Saturday 22:00 run stores snapshots, findings, PDF and PPTX; a duplicate run creates nothing new', async () => {
    const t = mk(SAT_2205, {}, fakeRender); const cron = { role: 'System', name: 'cron' }
    const r = await (t.svc.handlers as any).miRunWeek([{}], cron); expect(r.status).toBe('SUCCESS')
    const n = t.tables.mi_snapshots.length, nf = t.tables.mi_findings.length; expect(n).toBeGreaterThan(20)
    expect(t.tables.mi_reports.map((x: any) => x.kind).sort()).toEqual(['PDF', 'PPTX']); expect(t.tables.mi_runs[0].trigger).toBe('cron')
    const again = await (t.svc.handlers as any).miRunWeek([{}], cron); expect(again.skipped).toBe(true)
    expect(t.tables.mi_snapshots.length).toBe(n); expect(t.tables.mi_findings.length).toBe(nf); expect(t.tables.mi_runs.length).toBe(1)
    for (const s of t.tables.mi_snapshots) { expect(s.formula).toBeTruthy(); expect(s.source_table).toBeTruthy(); expect(s.period_start).toBe(WK); expect(s.period_end).toBe('2026-11-28') }
  })
  it('Sunday catch-up completes a week that never ran', async () => {
    const t = mk(SUN, {}, fakeRender); const r = await (t.svc.handlers as any).miRunWeek([{}], { role: 'System', name: 'cron' }); expect(r.status).toBe('SUCCESS'); expect(t.tables.mi_runs[0].trigger).toBe('catchup')
  })
  it('a failed render is retried and does not duplicate snapshots; snapshots are never overwritten', async () => {
    let fail = true; const flaky = async (m: any) => { if (fail) throw new Error('renderer down'); return fakeRender(m) }
    const t = mk(SAT_2205, {}, flaky); const cron = { role: 'System', name: 'cron' }
    const a = await (t.svc.handlers as any).miRunWeek([{}], cron); expect(a.status).toBe('FAILED'); const n = t.tables.mi_snapshots.length
    expect(t.tables.mi_runs[0].status).toBe('FAILED'); expect(t.tables.mi_runs[0].error).toMatch(/renderer down/)
    fail = false; const b = await (t.svc.handlers as any).miRunWeek([{}], cron); expect(b.status).toBe('SUCCESS'); expect(t.tables.mi_runs[0].attempts).toBe(2); expect(t.tables.mi_snapshots.length).toBe(n)
    const up = await t.db.from('mi_snapshots').update({ value: 1 }).eq('metric_key', 'attendance_pct'); expect(up.error.message).toMatch(/append-only/)
    const del = await t.db.from('mi_snapshots').delete().eq('metric_key', 'attendance_pct'); expect(del.error.message).toMatch(/append-only/)
  })
  it('data changing after the run does not alter stored snapshots', async () => {
    const t = mk(SAT_2205, {}, fakeRender); await (t.svc.handlers as any).miRunWeek([{}], { role: 'System', name: 'cron' })
    const before = JSON.stringify(t.tables.mi_snapshots.map((s: any) => [s.metric_key, s.scope_id, s.value]))
    for (const r of t.tables.attendance_records) if (r.class === 'Class 7') r.status = 'P'
    const s = await t.call('miSnapshots', [WK], 'tok-admin'); expect(s.snapshots.find((x: any) => x.metric_key === 'attendance_pct' && x.scope_id === '7').value).toBe(50)
    expect(JSON.stringify(t.tables.mi_snapshots.map((x: any) => [x.metric_key, x.scope_id, x.value]))).toBe(before)
  })
  it('without a renderer the run stops at ANALYSED and says why (not claimed as success)', async () => {
    const t = mk(SAT_2205); const r = await (t.svc.handlers as any).miRunWeek([{}], { role: 'System', name: 'cron' }); expect(r.status).toBe('ANALYSED'); expect(r.rendered).toBe(false)
  })
  it('manual run is Management-only and refuses an unfinished week; report links are signed', async () => {
    const t = mk(new Date('2026-11-25T05:00:00Z'), {}, fakeRender); await expect(t.call('miRunWeek', [{ weekStart: WK }], 'tok-admin')).rejects.toThrow(/not finished/)
    const u = mk(SAT_2205, {}, fakeRender); await u.call('miRunWeek', [{ weekStart: WK }], 'tok-admin'); const l = await u.call('miListReports', [], 'tok-admin'); expect(l.reports[0].url).toMatch(/^https:\/\/signed/)
  })
})
const DEFAULT_T = E.DEFAULT_SETTINGS.thresholds
