import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
// Repository-side TeamOffice remediation: no fallback credential literals anywhere in tracked source, and the function fails closed.
const root = join(__dirname, '..', '..')
const fn = readFileSync(join(root, 'supabase/functions/staff-attendance-api/index.ts'), 'utf8')
function walk(d: string, out: string[] = []) { for (const n of readdirSync(d)) { if (['node_modules', '.git', 'coverage', '.vite'].includes(n)) continue; const p = join(d, n), s = statSync(p); s.isDirectory() ? walk(p, out) : /\.(ts|js|mjs|html|sql|json|md|sh|bat)$/.test(n) && out.push(p) } return out }
describe('staff-attendance-api credential handling', () => {
  it('reads the three TeamOffice secrets from the environment with no fallback value', () => {
    for (const name of ['TEAMOFFICE_CORP_ID', 'TEAMOFFICE_USERNAME', 'TEAMOFFICE_PASSWORD']) { expect(fn).toContain(`need("${name}")`); expect(fn).not.toMatch(new RegExp(`Deno\\.env\\.get\\("${name}"\\)\\s*(\\|\\||\\?\\?)`)) }
    expect(fn).toMatch(/throw new Error\(`Missing required secret/)
  })
  it('fails visibly: the secret read is outside the try/catch that returns an empty punch list', () => {
    const i = fn.indexOf('async function downloadPunches'), body = fn.slice(i, fn.indexOf('\n}\n', i)); expect(body.indexOf('need(')).toBeGreaterThan(-1); expect(body.indexOf('need(')).toBeLessThan(body.indexOf('try {'))
  })
  it('no source file assigns a literal to a TEAMOFFICE_* setting', () => {
    const bad = walk(root).filter((f) => !f.endsWith('staff-attendance-secrets.test.ts') && /TEAMOFFICE_(PASSWORD|USERNAME|CORP_ID)["']?\)?\s*(\|\||\?\?|=)\s*["'`][^"'`$]/.test(readFileSync(f, 'utf8')))
    expect(bad).toEqual([])
  })
})
