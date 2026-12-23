// @vitest-environment jsdom
// Payroll opening: password answered at once, payroll calculated once, Enter works once. Synthetic data only.
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8')
const w = window as any, settle = (ms = 40) => new Promise((r) => setTimeout(r, ms))
let calls: string[], reply: (fn: string, args: any[]) => any
const month = new Date().toISOString().slice(0, 7)
const row = { userId: 1, name: 'Asha', role: 'Teacher', assignment: {}, salary: 10000, paidLeaveCredit: 5, attendanceLeave: 1, paidLeaveUsed: 1, paidLeaveBalance: 4, unpaidLeave: 0, totalDeduction: 0, netSalary: 10000, status: 'Pending', leaveAdjustments: [] }
const payroll = { month, rows: [row], staff: [{ userId: 1, name: 'Asha', role: 'Teacher', assignment: null }], attendanceSummary: [{ userId: 1, name: 'Asha', present: 20, absent: 1, late: 0, halfDay: 0, totalLeaves: 1 }], totals: {} }
async function boot() {
  document.documentElement.innerHTML = '<head></head><body>' + /<body[^>]*>([\s\S]*)<\/body>/.exec(read('salary-management.html'))![1].replace(/<script[\s\S]*?<\/script>/g, '') + '</body>'
  w.Portal = undefined; calls = []
  w.fetch = async (_u: string, init: any) => { const { fn, args } = JSON.parse(init.body); calls.push(fn); await settle(5); let out: any; try { out = { ok: true, data: await reply(fn, args) } } catch (e: any) { out = { ok: false, error: e.message } } return { text: async () => JSON.stringify(out) } }
  sessionStorage.setItem('pv2_session', JSON.stringify({ name: 'Admin', role: 'Management', token: 't', permissions: {} }))
  for (const f of ['config.js', 'portal.js', 'salary-management.js']) (0, eval)(read(f))
  document.dispatchEvent(new Event('DOMContentLoaded')); await settle(20); calls = []
}
const $ = (id: string) => document.getElementById(id)!
function enter(pw: string) { ($('payrollPassword') as HTMLInputElement).value = pw; for (const t of ['keydown', 'keyup']) $('payrollPassword').dispatchEvent(new KeyboardEvent(t, { key: 'Enter' })) }
const pay = () => calls.filter((c) => c.startsWith('payroll') || c.startsWith('getManagement'))
beforeEach(() => { sessionStorage.clear() })
describe('opening payroll', () => {
  it('pressing Enter checks the password once and loads the payroll once', async () => {
    reply = (fn) => fn === 'payrollUnlock' ? true : payroll
    await boot(); enter('pw'); await settle(80)
    expect(pay()).toEqual(['payrollUnlock', 'payrollBootstrap']); expect($('payrollPasswordModal').classList.contains('show')).toBe(false); expect($('view').textContent).toContain('Asha')
    expect(document.querySelector('.pv2-overlay.show, #pv2-overlay.show')).toBeNull(); expect(document.documentElement.classList.contains('pv2-locked')).toBe(false)
  })
  it('a wrong password never asks for payroll data, and the right one then works', async () => {
    reply = (fn, a) => { if (fn === 'payrollUnlock' && a[0] !== 'pw') throw new Error('Incorrect payroll password.'); return fn === 'payrollUnlock' ? true : payroll }
    await boot(); enter('bad'); await settle(60)
    expect(pay()).toEqual(['payrollUnlock']); expect($('payrollPasswordError').textContent).toBe('Incorrect payroll password.'); expect($('payrollPasswordModal').classList.contains('show')).toBe(true)
    enter('pw'); await settle(80); expect($('view').textContent).toContain('Asha')
  })
  it('if the payroll cannot load, the box stays open with the reason and can be tried again', async () => {
    let fail = true; reply = (fn) => { if (fn === 'payrollBootstrap' && fail) throw new Error('Could not load staff attendance.'); return fn === 'payrollUnlock' ? true : payroll }
    await boot(); enter('pw'); await settle(80)
    expect($('payrollPasswordError').textContent).toBe('Could not load staff attendance.'); expect($('payrollPasswordModal').classList.contains('show')).toBe(true)
    fail = false; enter('pw'); await settle(80); expect($('payrollPasswordModal').classList.contains('show')).toBe(false); expect($('view').textContent).toContain('Asha')
  })
})
describe('payroll-api', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../../supabase/functions/payroll-api/index.ts'), 'utf8')
  it('still checks the password and the role on every payroll load, and never looks staff up one by one', () => {
    expect(/async function bootstrap[\s\S]*?\n}\n/.exec(src)![0]).toMatch(/requireManagement\(who\);\s*await verifyPayrollPassword\(password\);/)
    const calc = /async function calculateMonth[\s\S]*?\n}\n/.exec(src)![0]; expect(calc).not.toMatch(/assignmentFor\(|for \([^)]*\) \{\s*const [^;]*await/)
  })
})
