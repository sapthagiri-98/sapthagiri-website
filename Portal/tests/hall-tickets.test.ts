import { describe, it, expect } from 'vitest'
// @ts-ignore
import HT from '../hall-tickets.js'
import { longAbsent } from '../../supabase/functions/hall-ticket-api/long-absent.ts'

describe('hall tickets', () => {
  it('offers only FA, SA and Mid Term exams, whichever way they are named', () => {
    expect(['Formative Assessment 3', 'FA-3', 'SA-1', 'Summative Assessment 1', 'Mid Term Examination'].map(HT.examKey)).toEqual(['FA-3', 'FA-3', 'SA-1', 'SA-1', 'MT'])
    expect(['Class Test 5', 'Revision Test 1', 'JEE-NEET OT-1', ''].map(HT.examKey)).toEqual(['', '', '', ''])
  })
  it('lists each class paper once, in date order, with the right day', () => {
    const rows = [
      { examName: 'Mid Term Examination', grade: '6', subject: 'Maths', date: '2027-01-07' },
      { examName: 'Mid Term Examination', grade: '6', subject: 'Telugu', date: '2027-01-06' },
      { examName: 'Mid Term Examination', grade: '6', subject: 'Telugu', date: '2027-01-06' },
      { examName: 'Mid Term Examination', grade: '6', subject: 'Hindi', date: '' },
      { examName: 'Class Test 6', grade: '6', subject: 'Social', date: '2026-12-24' }
    ]
    expect(HT.papersByClass(rows, 'MT')['6'].map((p: any) => [p.date, p.day, p.subject])).toEqual([
      ['06-01-2027', 'Wednesday', 'Telugu'], ['07-01-2027', 'Thursday', 'Maths'], ['', '', 'Hindi']])
  })
  it('17 students alone leave one ticket on the last sheet; clubbing fills it', () => {
    const c = [{ cls: '6', n: 17, on: true }, { cls: '7', n: 15, on: false }, { cls: '8', n: 12, on: false }, { cls: '9', n: 14, on: false }]
    expect(HT.plan(c)).toEqual({ total: 17, sheets: 5, blanks: 3, saved: 0, tips: [{ cls: '7', n: 15, blanks: 0 }, { cls: '9', n: 14, blanks: 1 }] })
    c[1].on = true
    expect(HT.plan(c)).toMatchObject({ total: 32, sheets: 8, blanks: 0, saved: 1, tips: [] })
  })
  it('keeps only the ink of a signature and trims the paper', () => {
    const w = 10, h = 6, px = new Uint8ClampedArray(w * h * 4).fill(215)
    for (const [x, y] of [[3, 2], [4, 2], [5, 3]]) px.set([20, 30, 120, 255], (y * w + x) * 4)
    expect(HT.inkOnly(px, w, h)).toEqual({ x: 3, y: 2, w: 3, h: 2 })
    expect([px[0], px[(2 * w + 3) * 4]]).toEqual([255, 0])
    expect(HT.inkOnly(new Uint8ClampedArray(w * h * 4).fill(240), w, h)).toBeNull()
  })
  it('asks about long-absent students only when leaving them out saves a sheet', () => {
    const t = (n: number, away: number) => Array.from({ length: n }, (_, i) => ({ away: i < away ? { days: 28 } : null }))
    expect([[17, 1], [18, 1], [18, 2], [16, 1], [17, 0]].map(([n, a]) => HT.paperSavers(t(n, a)).length)).toEqual([1, 0, 2, 0, 0])
  })
  it('long absent means 30 days without a present mark and 15 marked absent days', () => {
    const days = (n: number, from: string) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10))
    expect(longAbsent('2026-11-17', days(28, '2026-11-18'), '2026-12-23')).toEqual({ lastPresent: '2026-11-17', days: 28 })
    expect(longAbsent('2026-12-01', days(20, '2026-12-02'), '2026-12-23')).toBeNull() // only 22 days
    expect(longAbsent('2026-10-01', days(5, '2026-11-10'), '2026-11-14')).toBeNull() // a long holiday
    expect(longAbsent('', days(4, '2026-12-20'), '2026-12-23')).toBeNull() // new admission
  })
})
