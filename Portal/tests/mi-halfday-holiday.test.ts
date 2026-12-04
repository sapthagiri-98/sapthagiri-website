// Regression for QA defect D-004: a Morning/Afternoon-only holiday was treated as a FULL day off for homework expectations
// and for "missing attendance" detection of the other session. Production has several Afternoon-only holidays.
import { describe, it, expect } from 'vitest'
import * as E from '../../supabase/functions/mi-api/mi-engine.ts'

const week = { start: '2026-11-23', end: '2026-11-28' }
const afternoon = [{ date_from: '2026-11-26', date_to: '2026-11-26', classes: 'Nursery,LKG,UKG,1,2,3,4,5', session: 'Afternoon' }]
const fullday = [{ date_from: '2026-11-24', date_to: '2026-11-24', classes: 'ALL', session: 'Full Day' }]

describe('half-day holidays', () => {
  it('Afternoon-only holiday keeps the day working; full-day / Both / blank session removes it; Sunday always off', () => {
    expect(E.workingDays(week, '3', afternoon)).toContain('2026-11-26')
    expect(E.workingDays(week, '9', afternoon)).toContain('2026-11-26')
    expect(E.workingDays(week, '3', fullday)).not.toContain('2026-11-24')
    expect(E.isOffAllDay('2026-11-26', '3', [{ ...afternoon[0], session: 'Both' }])).toBe(true)
    expect(E.isOffAllDay('2026-11-26', '3', [{ ...afternoon[0], session: '' }])).toBe(true)
    expect(E.isOffAllDay('2026-11-29', '3', [])).toBe(true)
  })
  it('homework expects the morning-held day: slots on an Afternoon-holiday day still count', () => {
    const slots = [{ class: '3', weekday: 4, subject: 'Maths' }]          // Thursday 26 Nov
    const h = E.homeworkAnalysis([], slots as any, week, afternoon)
    expect(h['3'].expected).toBe(1)
    expect(E.homeworkAnalysis([], slots as any, week, [{ ...afternoon[0], session: 'Full Day' }])['3'].expected).toBe(0)
  })
  it('a missing MORNING attendance record on an Afternoon-holiday day is reported; the afternoon one is not', () => {
    const sessions = { '3': ['Morning', 'Afternoon'] }
    const rows: any[] = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-27', '2026-11-28'].flatMap(d => ['Morning', 'Afternoon'].map(s => ({ student_uuid: 'u1', class: '3', att_date: d, session: s, status: 'P' })))
    const a = E.attendanceAnalysis(rows, week, afternoon, sessions as any, E.DEFAULT_SETTINGS as any)
    expect(a.missing.map((m: any) => m.date + m.session)).toEqual(['2026-11-26Morning'])
  })
})
