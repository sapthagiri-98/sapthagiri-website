import { describe, it, expect } from 'vitest'
import * as E from '../../supabase/functions/fln-api/fln-engine'
import { READ, WRITE, SPEAK } from '../../supabase/functions/fln-api/fln-bank'
import { createFlnService } from '../../supabase/functions/fln-api/fln-service'
import { flnDb, uuid } from './helpers/fln-fixtures'
// @ts-ignore
import F from '../fln-flow.js'

const ADMIN = { name: 'Principal', role: 'Management', permissions: {} }
const T = (name: string, p: any = { 'FLN Audit': true }) => ({ name, role: 'Teacher', permissions: p })
/** Plays one child through the real screen logic. can = highest step the child reads in each language. */
function play(paper: any, v: number, can: Record<string, number>, right = true, speak = 2) {
  let s = F.start(paper, v, 0); const seen: string[] = []
  for (let g = 0; g < 80 && s.step.k !== 'done'; g++) {
    const k = s.step.k
    if (k === 'read') seen.push(s.step.l + s.step.level)
    s = F.answer(s, paper, k === 'speak' ? speak : k === 'read' ? { mode: s.step.level <= can[s.step.l] ? 'ok' : 'no', missed: [] } : right)
  }
  expect(s.step.k).toBe('done'); return { p: F.payload(s, 240000), seen, s }
}

describe('question bank', () => {
  it('has three complete reading versions and two dictation sets for every step', () => {
    for (const l of E.LANGS) for (let n = 2; n <= 7; n++) {
      expect(READ[l][n]).toHaveLength(3); expect(WRITE[l][n]).toHaveLength(2)
      for (const it of READ[l][n]) { expect(it.qa.length).toBe(n === 2 ? 1 : 2); expect(it.qa.flat().every(Boolean)).toBe(true); expect(it.text).not.toMatch(/\s\s/) }
      for (const w of WRITE[l][n]) expect(w).toHaveLength(5)
    }
    for (const b of Object.values(SPEAK)) { expect(b).toHaveLength(3); for (const x of b) expect(x).toHaveLength(2) }
  })
  it('each language uses only its own script', () => {
    const all = (l: string) => JSON.stringify([(READ as any)[l], (WRITE as any)[l]]).replace(/"(text|qa)":/g, '')
    expect(all('te')).not.toMatch(/[ऀ-ॣ०-ॿ]|[A-Za-z]/); expect(all('hi')).not.toMatch(/[ఀ-౿]|[A-Za-z]/); expect(all('en')).not.toMatch(/[ऀ-ॿఀ-౿]/)
  })
  it('passages get longer with every step', () => {
    for (const l of E.LANGS) { const len = [3, 4, 5, 6, 7].map((n) => Math.min(...READ[l][n].map((i) => i.text.length))); expect([...len].sort((a, b) => a - b)).toEqual(len) }
  })
  it('makes correct sums for every class over many papers', () => {
    const calc = (q: string) => { const m = q.replace(/−/g, '-').match(/^(\d+(?:\.\d+)?) ([-+×÷]) (\d+(?:\.\d+)?)$/); if (!m) return null; const a = +m[1], b = +m[3]; return Math.round((m[2] === '+' ? a + b : m[2] === '-' ? a - b : m[2] === '×' ? a * b : a / b) * 1000) / 1000 }
    let checked = 0
    for (const c of E.CLASSES) for (let round = 1; round <= 40; round++) for (const sums of [E.oralSums(c, round % 3, round), E.paperSums(c, round)]) {
      expect(sums).toHaveLength(5)
      for (const s of sums) {
        expect(s.q + s.show + s.a).not.toMatch(/undefined|NaN|Infinity/); expect(s.show && s.a).toBeTruthy(); expect(E.SKILLS).toContain(s.skill)
        const r = calc(s.show); if (r != null) { checked++; expect(s.a.replace('−', '-')).toBe(String(r)); expect(r).toBeGreaterThanOrEqual(0); expect(s.a.split('.')[0]).toBe(String(Math.trunc(r))) }
        const f = s.show.match(/^(\d+)\/(\d+) ([+−]) (\d+)\/(\d+)$/); if (f) { const v = +f[1] / +f[2] + (f[3] === '+' ? 1 : -1) * +f[4] / +f[5], a = s.a.split(' ')[0].split('/'); expect(+a[0] / +(a[1] || 1)).toBeCloseTo(v, 9); expect(v).toBeGreaterThan(0) }
        const x = s.show.match(/^(\d+)x ([+−]) (\d+) = (\d+)$/); if (x) expect(+x[1] * +s.a.slice(4) + (x[2] === '+' ? 1 : -1) * +x[3]).toBe(+x[4])
      }
    }
    expect(checked).toBeGreaterThan(1500)
  })
  it('the same class and audit always give the same paper; the next audit and the next child get another', () => {
    expect(E.paper('5', 1)).toEqual(E.paper('5', 1)); expect(E.paperSums('5', 1)).not.toEqual(E.paperSums('5', 2))
    expect(E.oralSums('5', 0, 1)).not.toEqual(E.oralSums('5', 1, 1)); expect(E.readItem('en', '5', 5, 0, 1).text).not.toBe(E.readItem('en', '5', 5, 1, 1).text)
    expect(E.langsOf('NURSERY')).toEqual(['en']); expect(E.langsOf('LKG')).toEqual(['en', 'te']); expect(E.langsOf('UKG')).toEqual(['en', 'te', 'hi'])
  })
})

describe('one child', () => {
  const paper = E.paper('8', 1)
  it('a child at class level reads one text per language', () => { expect(play(paper, 0, { en: 7, te: 7, hi: 6 }).seen).toEqual(['en7', 'te7', 'hi6']) })
  it('finds the real reading step in at most four tries, for every possible child', () => {
    for (let can = 0; can <= 7; can++) { const { p, seen } = play(paper, 1, { en: can, te: 7, hi: 6 }); expect(seen.filter((x) => x.startsWith('en')).length).toBeLessThanOrEqual(4); expect(E.markOral('8', 1, p).read.en.level).toBe(can) }
  })
  it('a wrong tap can be taken back', () => {
    let s = F.start(paper, 0, 0); s = F.answer(s, paper, 2); s = F.answer(s, paper, 0); expect(s.step.k).toBe('read'); s = F.back(s); expect(s.step).toEqual({ k: 'speak', i: 1 }); expect(s.speak).toEqual([2]); s = F.answer(s, paper, 1); expect(s.speak).toEqual([2, 1])
  })
  it('too many missed words count as not read; a few do not', () => {
    const it = paper.versions[0].read.en[6]; let s = F.start(paper, 0, 0); s = F.answer(F.answer(s, paper, 2), paper, 2)
    expect(F.answer(s, paper, { mode: 'ok', missed: Array.from({ length: it.limit }, (_, i) => i) }).step.k).toBe('ask')
    expect(F.answer(s, paper, { mode: 'ok', missed: Array.from({ length: it.limit + 1 }, (_, i) => i) }).step).toEqual({ k: 'read', l: 'en', level: 3 })
  })
  it('turns answers into findings and advice', () => {
    const m = E.markOral('8', 1, play(paper, 0, { en: 4, te: 7, hi: 5 }, false, 1).p), f = Object.fromEntries(E.findings('8', m, {}).map((c) => [c.key, c.tone]))
    expect(f).toMatchObject({ 'en.read': 'low', 'te.read': 'ok', 'hi.read': 'mid', 'te.und': 'low', 'en.speak': 'mid', 'ma.oral': 'low', 'en.write': '' })
    const a = E.advice('8', m, {}).join(' '); expect(a).toMatch(/English: Stories/); expect(a).toMatch(/Maths: Practise/)
    const good = E.markOral('8', 1, play(paper, 0, { en: 7, te: 7, hi: 6 }).p); expect(E.advice('8', good, {})).toEqual([])
  })
  it('rejects incomplete or impossible answers', () => {
    const ok = play(paper, 0, { en: 7, te: 7, hi: 6 }).p
    for (const bad of [null, {}, { ...ok, v: 9 }, { ...ok, maths: [true] }, { ...ok, speak: [2, 5] }, { ...ok, read: { en: ok.read.en } }, { ...ok, read: { ...ok.read, en: [{ level: 9, missed: [], mode: 'ok', ans: [] }] } }, { ...ok, read: { ...ok.read, en: [{ ...ok.read.en[0], ans: [] }] } }]) expect(() => E.markOral('8', 1, bad)).toThrow(/incomplete/)
  })
  it('works for every class', () => { for (const c of E.CLASSES) { const p = E.paper(c, 2), m = E.markOral(c, 2, play(p, 2, { en: 7, te: 7, hi: 7 }).p); expect(E.findings(c, m, {}).filter((x) => x.tone).every((x) => x.tone === 'ok')).toBe(true) } })
})

describe('access and saving', () => {
  const setup = () => { const m = flnDb(), s = createFlnService(m.db) as any; return { m, call: (fn: string, a: any[], w: any = ADMIN) => s.handlers[fn](a, w) } }
  it('only management and people given the audit can use it', async () => {
    const { call } = setup()
    await expect(call('flnHome', [], T('Padma', {}))).rejects.toThrow(/not enabled/); await expect(call('flnClass', [1, '3'], T('Padma', {}))).rejects.toThrow(/not enabled/)
    await expect(call('flnHome', [], { name: 'Attendance Entry', role: 'Management', permissions: { 'Student Management': false } })).rejects.toThrow(/not enabled/)
    expect((await call('flnHome', [], T('Padma'))).admin).toBe(false); expect((await call('flnHome', [])).admin).toBe(true)
  })
  it('nobody audits a class they teach, even when the timetable spells the name differently or uses initials', async () => {
    const { call } = setup(); const blocked = async (n: string) => (await call('flnHome', [], T(n))).classes.filter((c: any) => c.teaches).map((c: any) => c.cls)
    expect(await blocked('Sathish')).toEqual(['6']); expect(await blocked('Santosh')).toEqual(['8']); expect(await blocked('Padma')).toEqual([])
    for (const fn of ['flnClass', 'flnReport']) await expect(call(fn, [1, '6'], T('Sathish'))).rejects.toThrow(/You teach Class 6/)
    await expect(call('flnSaveOral', [{ round: 1, cls: '6' }], T('Sathish'))).rejects.toThrow(/You teach/); await expect(call('flnSavePapers', [{ round: 1, cls: '6' }], T('Sathish'))).rejects.toThrow(/You teach/)
  })
  it('lists Nursery to Class 9 only, without students who left', async () => {
    const { call } = setup(); const h = await call('flnHome', []); expect(h.classes.map((c: any) => c.cls)).toEqual(E.CLASSES); expect(h.classes.find((c: any) => c.cls === '3').students).toBe(15)
    await expect(call('flnClass', [1, '10'])).rejects.toThrow(/Nursery to Class 9/)
  })
  it('saves once per child, corrects on a second save, and builds the reports', async () => {
    const { m, call } = setup(); const d = await call('flnClass', [1, '3']); const [a, b] = d.students
    const save = (st: any, can: any, right = true) => call('flnSaveOral', [{ ...play(d.paper, st.v, can, right).p, round: 1, cls: '3', student: st.id }], T('Padma'))
    await save(a, { en: 1, te: 1, hi: 1 }, false); await save(a, { en: 4, te: 4, hi: 3 }); await save(b, { en: 2, te: 4, hi: 0 }, false)
    expect(m.tables.fln_results).toHaveLength(2)
    await call('flnSavePapers', [{ round: 1, cls: '3', sub: 'ma', marks: [{ student: a.id, ok: [true, true, true, true, false] }, { student: b.id, ok: [false, false, false, false, false] }] }])
    const r = await call('flnReport', [1, '3']); expect(r.audited).toBe(2); expect(r.auditors.sort()).toEqual(['Padma', 'Principal'])
    expect(r.count.find((c: any) => c.key === 'en.read')).toMatchObject({ ok: 1, mid: 0, low: 1 }); expect(r.count.find((c: any) => c.key === 'ma.write')).toMatchObject({ ok: 1, low: 1 })
    expect(r.groups.find((g: any) => g.lang === 'hi').steps.map((x: any) => x.names.length)).toEqual([1, 1])
    const again = await call('flnClass', [1, '3']); expect(again.students[0]).toMatchObject({ oral: true, papers: { ma: [true, true, true, true, false] } })
    const sc = await call('flnSchool', [1]); expect(sc.classes.find((c: any) => c.cls === '3').audited).toBe(2); expect(JSON.stringify(sc)).not.toMatch(/Sample/)
    await expect(call('flnSchool', [1], T('Padma'))).rejects.toThrow(/management only/)
  })
  it('refuses students of another class, wrong subjects and bad marks', async () => {
    const { m, call } = setup(); const d = await call('flnClass', [1, '3']); const p = { ...play(d.paper, 0, { en: 4, te: 4, hi: 3 }).p, round: 1, cls: '3' }
    await expect(call('flnSaveOral', [{ ...p, student: uuid('4', 1) }])).rejects.toThrow(/not in Class 3/); await expect(call('flnSaveOral', [{ ...p, student: 'left' }])).rejects.toThrow(/not in Class 3/)
    const mk = (o: any) => call('flnSavePapers', [{ round: 1, cls: 'NURSERY', sub: 'en', marks: [{ student: uuid('Nursery', 1), ok: [true, true, true, true, true] }], ...o }])
    await expect(mk({ sub: 'te' })).rejects.toThrow(/not taught/); await expect(mk({ marks: [] })).rejects.toThrow(/could not be read/); await expect(mk({ marks: [{ student: uuid('Nursery', 1), ok: [true] }] })).rejects.toThrow(/all five/)
    expect(m.tables.fln_results).toHaveLength(0)
  })
  it('a new audit closes the old one for entry but keeps its report; only management can start it', async () => {
    const { call } = setup(); const d = await call('flnClass', [1, '3']); const p = { ...play(d.paper, 0, { en: 4, te: 4, hi: 3 }).p, round: 1, cls: '3', student: d.students[0].id }
    await call('flnSaveOral', [p]); await expect(call('flnNewRound', ['February 2027'], T('Padma'))).rejects.toThrow(/management/)
    await call('flnNewRound', ['February 2027']); await expect(call('flnNewRound', ['february 2027'])).rejects.toThrow(/already exists/)
    await expect(call('flnSaveOral', [p])).rejects.toThrow(/audit is over/); expect((await call('flnReport', [1, '3'])).audited).toBe(1); expect((await call('flnHome', [])).round.name).toBe('February 2027')
  })
})
