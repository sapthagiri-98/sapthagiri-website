// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'

const src = fs.readFileSync('config.js', 'utf8')
function load(url: string) {
  sessionStorage.clear()
  const u = new URL(url)
  const win: any = { location: { hostname: u.hostname, search: u.search } }
  const fn = new Function('window', 'location', 'sessionStorage', 'document', 'URLSearchParams', src)
  fn(win, win.location, sessionStorage, document, URLSearchParams)
  return win.PORTAL_CONFIG
}
describe('dev API isolation', () => {
  beforeEach(() => { document.body.innerHTML = '' })
  it('localhost WITHOUT ?devapi=1 still uses live Supabase', () => {
    const c = load('http://localhost:8080/management-intelligence.html')
    expect(c.SUPABASE_MI_BASE).toContain('supabase.co'); expect(c.SUPABASE_FLN_BASE).toContain('supabase.co'); expect(c.DEV_API).toBe(false)
  })
  it('?devapi=1 on localhost opts in to the synthetic API', () => {
    const c = load('http://localhost:8080/x.html?devapi=1')
    expect(c.SUPABASE_MI_BASE).toContain('localhost:8787'); expect(c.DEV_API).toBe(true)
  })
  it('production host can never use the dev API, even with the flag', () => {
    const c = load('https://portal.example.org/x.html?devapi=1')
    expect(c.SUPABASE_MI_BASE).toContain('supabase.co'); expect(c.DEV_API).toBe(false)
  })
  it('config.js has no hardcoded student fixtures', () => {
    expect(src).not.toMatch(/mi-fixtures|makeMemDb|seed\(/)
  })
})
