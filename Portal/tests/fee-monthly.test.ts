// @vitest-environment node
// Month-wise collections in the real fees-api code, over made-up payments.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { transformSync } from 'esbuild'
import { makeFuDb } from './helpers/fudb'

function api(payments: any[]) {
  const T = makeFuDb({ fee_payments: payments }); let h: any
  const src = fs.readFileSync(path.resolve(__dirname, '../../supabase/functions/fees-api/index.ts'), 'utf8').replace(/^import .*$/mg, '')
  const db = { rpc: async () => ({ data: { name: 'Admin', role: 'Management' }, error: null }), from: (t: string) => { const q: any = T.db.from(t); q.range = (a: number, b: number) => T.db.from(t).select().eq('void', false).then((r: any) => ({ data: r.data.slice(a, b + 1), error: null })); return q } }
  new Function('createClient', 'Deno', transformSync(src, { loader: 'ts' }).code)(() => db, { env: { get: () => 'totals-pw' }, serve: (f: any) => { h = f } })
  return { T, call: async (args: any[]) => JSON.parse(await (await h(new Request('http://x', { method: 'POST', headers: { 'x-session-token': 't' }, body: JSON.stringify({ fn: 'feeMonthlyCollection', args }) }))).text()) }
}
const pay = (id: number, pay_date: string, mode: string, amount: any, receipt_year = '2026-27', v = false) => ({ id, pay_date, mode, amount, receipt_year, void: v })

describe('month-wise collections', () => {
  it('needs the school totals password', async () => {
    const a = api([pay(1, '2026-06-01', 'Cash', 10)])
    for (const pw of ['', 'wrong', undefined]) { const r = await a.call([pw]); expect(r.ok).toBe(false); expect(r.error).toMatch(/Incorrect school totals password/); expect(JSON.stringify(r)).not.toContain('2026-06') }
  })
  it('adds every payment by its date, for both academic years, without cancelled ones, split by mode', async () => {
    const a = api([pay(1, '2026-06-01', 'Cash', '100.50'), pay(2, '2026-06-01', 'UPI', 200), pay(3, '2026-06-20', 'UPI', 300, '2025-26'), pay(4, '2026-06-21', 'Cash', 999, '2026-27', true), pay(5, '2026-05-31', 'Cheque', 40)])
    const { data } = await a.call(['totals-pw'])
    expect(data.months.map((m: any) => m.month)).toEqual(['2026-06', '2026-05'])
    expect(data.months[0]).toMatchObject({ total: 600.5, count: 3, byMode: { Cash: 100.5, UPI: 500 } }); expect(data.months[0].days.map((d: any) => [d.date, d.total])).toEqual([['2026-06-20', 300], ['2026-06-01', 300.5]])
    expect(data.months[1].byMode).toEqual({ Cheque: 40 }); expect(a.T.state.writes).toEqual([])
  })
  it('counts beyond the 1,000-row page', async () => { const { data } = await api(Array.from({ length: 2300 }, (_, i) => pay(i, '2026-07-0' + (1 + i % 9), i % 2 ? 'UPI' : 'Cash', 1))).call(['totals-pw']); expect(data.months[0]).toMatchObject({ total: 2300, count: 2300, byMode: { Cash: 1150, UPI: 1150 } }) })
})
