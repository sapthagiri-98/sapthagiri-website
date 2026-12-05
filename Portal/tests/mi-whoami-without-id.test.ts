// Regression for QA defect D-002: production app.whoami() returns {name, role, permissions, is_active} and NO id.
// The Weekly Verification paths used who.id, so every teacher saw "No class or subject responsibilities" and could not submit.
import { describe, it, expect } from 'vitest'
import { mk, SAT_2100, WK, SES } from './helpers/mi-fixtures'

const productionShape = (tok: string) => { const u: any = (SES as any)[tok]; return { name: u.name, role: u.role, permissions: {}, is_active: true } }   // no id

describe('Weekly Verification works when whoami has no id (production shape)', () => {
  it('resolves the id from the unique user name, lists own responsibilities and saves a verification', async () => {
    const t = mk(SAT_2100); const h = t.svc.handlers as any
    const who = await (t.svc as any).withId(productionShape('tok-t2'))
    expect(typeof who.id).toBe('number')
    const m = await h.miMyVerifications([WK], who)
    expect(m.items.length).toBe(4); expect(m.items.every((i: any) => i.classCode === 'Nursery')).toBe(true)
    await expect(h.miSubmitVerification([{ weekStart: WK, classCode: 'Nursery', area: 'ATTENDANCE', status: 'CONFIRMED' }], who)).resolves.toMatchObject({ saved: true })
  })
  it('an id-less user (the old behaviour) is refused; unknown names never get an id', async () => {
    const t = mk(SAT_2100); const h = t.svc.handlers as any
    await expect(h.miSubmitVerification([{ weekStart: WK, classCode: 'Nursery', area: 'ATTENDANCE', status: 'CONFIRMED' }], productionShape('tok-t2'))).rejects.toThrow(/Not signed in/)
    expect(((await (t.svc as any).withId({ name: 'Nobody', role: 'Teacher' })) as any).id).toBeUndefined()
  })
})
