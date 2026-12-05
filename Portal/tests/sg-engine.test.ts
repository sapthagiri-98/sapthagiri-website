import { describe, it, expect } from 'vitest'
import { buildLibrary, CLASSES, bandOf, normClass } from '../../supabase/functions/student-growth-api/sg-library.ts'
import { resolveAssignee, cyclesDue, competenciesForCycle, progressOf, needsSupport, effectiveResults, completion, levelDistribution, mergeCfg } from '../../supabase/functions/student-growth-api/sg-engine.ts'

describe('competency library', () => {
  const lib = buildLibrary()
  it('covers all five areas and all 13 classes', () => {
    expect(new Set(lib.competencies.map((c) => c.area_code))).toEqual(new Set(['TEL', 'ENG', 'HIN', 'MAT', 'SPK']))
    for (const cls of CLASSES) expect(lib.grades.some((g) => g.class_code === cls), cls).toBe(true)
  })
  it('every graded competency has four distinct, non-empty level descriptions', () => {
    for (const g of lib.grades) { const t = [g.l1, g.l2, g.l3, g.l4]; expect(t.every((x) => x.length > 20)).toBe(true); expect(new Set(t).size).toBe(4) }
  })
  it('is grade-appropriate: the same skill is described differently in Nursery and Class 9', () => {
    const a = lib.grades.find((g) => g.competency_code === 'SPK-INTRO' && g.class_code === 'Nursery')!
    const b = lib.grades.find((g) => g.competency_code === 'SPK-INTRO' && g.class_code === '9')!
    expect(a.l3).not.toEqual(b.l3)
    expect(lib.grades.find((g) => g.competency_code === 'MAT-DIV' && g.class_code === 'Nursery')).toBeUndefined()      // division is not asked in Nursery
    expect(lib.grades.find((g) => g.competency_code === 'MAT-ALG' && g.class_code === '3')).toBeUndefined()
    expect(lib.grades.find((g) => g.competency_code === 'MAT-ALG' && g.class_code === '8')).toBeDefined()
  })
  it('no duplicate (competency, class) rows and bands map correctly', () => {
    const keys = lib.grades.map((g) => g.competency_code + '|' + g.class_code); expect(new Set(keys).size).toBe(keys.length)
    expect(bandOf('UKG')).toBe(0); expect(bandOf('1')).toBe(1); expect(bandOf('5')).toBe(2); expect(bandOf('8')).toBe(3); expect(bandOf('10')).toBe(4)
    expect(normClass('Class 7')).toBe('7'); expect(normClass('NURSERY')).toBe('Nursery')
  })
  it('rotation spreads competencies across groups', () => {
    const slots = new Set(lib.grades.map((g) => g.rotation_slot)); expect(slots).toEqual(new Set([0, 1, 2]))
  })
})

describe('assignment resolution', () => {
  const base = { academic_year: '2026-27', class_code: '4', valid_from: '2026-06-15', valid_to: null }
  it('whole-area assignment applies to every competency of the area', () => {
    const a = [{ ...base, area_code: 'ENG', competency_id: null, user_id: 7 }]
    expect(resolveAssignee(a, { academic_year: '2026-27', class_code: '4', area_code: 'ENG', competency_id: 12 }, '2026-12-05')).toBe(7)
    expect(resolveAssignee(a, { academic_year: '2026-27', class_code: '4', area_code: 'TEL', competency_id: 3 }, '2026-12-05')).toBeNull()
  })
  it('a competency-specific assignment wins (hybrid)', () => {
    const a = [{ ...base, area_code: 'ENG', competency_id: null, user_id: 7 }, { ...base, area_code: 'ENG', competency_id: 12, user_id: 9 }]
    expect(resolveAssignee(a, { academic_year: '2026-27', class_code: '4', area_code: 'ENG', competency_id: 12 }, '2026-12-05')).toBe(9)
    expect(resolveAssignee(a, { academic_year: '2026-27', class_code: '4', area_code: 'ENG', competency_id: 13 }, '2026-12-05')).toBe(7)
  })
  it('respects effective dates', () => {
    const a = [{ ...base, area_code: 'ENG', competency_id: null, user_id: 7, valid_to: '2026-11-30' }, { ...base, area_code: 'ENG', competency_id: null, user_id: 8, valid_from: '2026-12-01' }]
    expect(resolveAssignee(a, { academic_year: '2026-27', class_code: '4', area_code: 'ENG', competency_id: 1 }, '2026-11-15')).toBe(7)
    expect(resolveAssignee(a, { academic_year: '2026-27', class_code: '4', area_code: 'ENG', competency_id: 1 }, '2026-12-05')).toBe(8)
  })
})

describe('cycles', () => {
  const cfg = { rolloutStart: '2026-12-07', yearEnd: '2027-03-31', termEnds: ['2026-09-30', '2027-01-31'] }
  it('generates nothing before the rollout and never back-fills past months', () => {
    expect(cyclesDue(cfg, '2026-12-05')).toEqual([])
    const d = cyclesDue(cfg, '2026-12-07'); expect(d.map((c) => c.kind)).toEqual(['BASELINE'])
    expect(d.some((c) => c.period_key < '2026-12')).toBe(false)
  })
  it('monthly rotation starts the month after baseline and cycles through groups', () => {
    const d = cyclesDue(cfg, '2027-03-05').filter((c) => c.kind === 'MONTHLY')
    expect(d.map((c) => c.period_key)).toEqual(['2027-01', '2027-02', '2027-03'])
    expect(d.map((c) => c.rotation_index)).toEqual([0, 1, 2])
  })
  it('skips the September term (before rollout), keeps the January term and the final window', () => {
    const d = cyclesDue(cfg, '2027-03-15'); expect(d.filter((c) => c.kind === 'TERM').length).toBe(1); expect(d.some((c) => c.kind === 'FINAL')).toBe(true)
  })
  it('monthly can be switched off (configurable frequency)', () => {
    expect(cyclesDue({ ...cfg, monthlyEnabled: false }, '2027-03-05').some((c) => c.kind === 'MONTHLY')).toBe(false)
    expect(mergeCfg({ rotationGroups: 2 }).rotationGroups).toBe(2)
  })
  it('selects competencies per cycle kind', () => {
    const g = [{ competency_id: 1, is_core: true, rotation_slot: 0 }, { competency_id: 2, is_core: false, rotation_slot: 1 }, { competency_id: 3, is_core: true, rotation_slot: 1 }]
    expect(competenciesForCycle('BASELINE', null, g)).toEqual([1, 3])
    expect(competenciesForCycle('TERM', null, g)).toEqual([1, 3])
    expect(competenciesForCycle('FINAL', null, g)).toEqual([1, 2, 3])
    expect(competenciesForCycle('MONTHLY', 1, g)).toEqual([2, 3])
  })
})

describe('progress', () => {
  const r = (id: number, level: string, on: string, kind = 'MONTHLY', sup: number | null = null) => ({ id, student_uuid: 'a', competency_id: 1, cycle_id: id, cycle_kind: kind, level, assessed_on: on, supersedes_id: sup })
  it('improvement, stagnation and regression are reported honestly', () => {
    expect(progressOf([r(1, 'L1', '2026-12-07', 'BASELINE'), r(2, 'L2', '2027-01-10'), r(3, 'L3', '2027-02-10')]).trend).toBe('IMPROVED')
    expect(progressOf([r(1, 'L2', '2026-12-07', 'BASELINE'), r(2, 'L2', '2027-01-10')]).trend).toBe('SAME')
    const g = progressOf([r(1, 'L3', '2026-12-07', 'BASELINE'), r(2, 'L2', '2027-01-10')]); expect(g.trend).toBe('REGRESSED'); expect(g.regressed).toBe(true); expect(g.reviewFlag).toBe(true)
  })
  it('a single assessment is INSUFFICIENT, never "improved"', () => { expect(progressOf([r(1, 'L2', '2026-12-07', 'BASELINE')]).trend).toBe('INSUFFICIENT'); expect(progressOf([]).current).toBeNull() })
  it('a correction supersedes without deleting history', () => {
    const rows = [r(1, 'L1', '2026-12-07', 'BASELINE'), r(2, 'L3', '2026-12-07', 'BASELINE', 1)]
    expect(effectiveResults(rows as any).map((x) => x.id)).toEqual([2]); expect(rows.length).toBe(2)
  })
  it('support rule: regression, core L1, or stagnation below L3; none when no data', () => {
    expect(needsSupport(progressOf([r(1, 'L3', '2026-12-07', 'BASELINE'), r(2, 'L2', '2027-01-10')]), true).flag).toBe(true)
    expect(needsSupport(progressOf([r(1, 'L1', '2026-12-07', 'BASELINE')]), true).flag).toBe(true)
    expect(needsSupport(progressOf([r(1, 'L1', '2026-12-07', 'BASELINE')]), false).flag).toBe(false)
    expect(needsSupport(progressOf([]), true).flag).toBe(false)
    expect(needsSupport(progressOf([r(1, 'L2', '2026-12-07', 'BASELINE'), r(2, 'L2', '2027-01-10'), r(3, 'L2', '2027-02-10')]), false).flag).toBe(true)
  })
  it('aggregates keep absent/pending apart from levels', () => {
    expect(completion([{ status: 'DONE' }, { status: 'ABSENT' }, { status: 'PENDING' }, { status: 'PENDING' }])).toMatchObject({ total: 4, done: 1, absent: 1, pending: 2, pct: 25 })
    expect(levelDistribution(['L1', 'L3', 'L3', 'X'])).toEqual({ L1: 1, L2: 0, L3: 2, L4: 0 })
  })
})
