// LOCAL FULL-PORTAL PREVIEW. SYNTHETIC DATA ONLY. Never contacts Supabase, Google Apps Script or any production API.
// Serves the REAL Portal/ pages (login, dashboard, navigation, Fee Follow-up ...). config.js is rewritten IN MEMORY so every
// backend URL points at this process; files on disk are never changed. Fee Follow-up runs the real followup-api service code
// over an in-memory database. Pages whose backend is not reproduced get a clear "not available" message.
// Run from Portal/:  PORT=8790 npx vite-node ../scripts/portal-preview-server.ts      then open http://localhost:8790/login.html
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { makeFuDb } from '../Portal/tests/helpers/fudb'
import { createFollowupService } from '../supabase/functions/followup-api/followup-service'
import { synthetic, TODAY } from './followup-synthetic'
import { homeHandle, teacherHandle } from './home-synthetic'
import { flnDb } from '../Portal/tests/helpers/fln-fixtures'
import { createFlnService } from '../supabase/functions/fln-api/fln-service'
import { createStudentService } from '../supabase/functions/student-portal-api/student-service'
import { studentSeed, STUDENT_ACCOUNTS } from './student-synthetic'

const PORTAL = path.resolve(__dirname, '../Portal')
const PORT = Number(process.env.PORT || 8790)
const T = makeFuDb(synthetic())
const svc = createFollowupService(T.db, { today: () => TODAY, nowMin: () => 18 * 60 })
const fln: any = createFlnService(flnDb().db)
const PAYROLL_PW = 'payroll-test'
const studentNow = () => process.env.STUDENT_NOW ? Date.parse(process.env.STUDENT_NOW) : Date.now()   // STUDENT_NOW=2026-12-23T05:00:00Z shows the student pages as on that day
const students = createStudentService(makeFuDb(studentSeed(new Date(studentNow() + 330 * 60000).toISOString().slice(0, 10))).db, { now: studentNow, secret: crypto.randomBytes(24).toString('hex'), adminPassword: PAYROLL_PW })
const ADMIN_PW = 'admin-test', TEACHER_PW = 'teacher-test'
const sessions = new Map<string, { name: string; role: string }>()
const MIME: any = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' }
const teacherNames = (T.db as any) && synthetic().users.filter((u: any) => u.role === 'Teacher').map((u: any) => ({ name: u.name, role: 'Teacher' }))
const FU = new Set(Object.keys((svc as any).handlers))

function config() {
  let c = fs.readFileSync(path.join(PORTAL, 'config.js'), 'utf8')
  c = c.replace(/https:\/\/[a-z0-9.]*supabase\.co\/(?:functions\/v1\/)?([a-z-]+)/g, '/fn/$1').replace(/https:\/\/script\.google\.com\/[^"']+/g, '/fn/apps')
  return c + '\n;window.CONFIG&&(window.CONFIG.SUPABASE_ANON="local-preview");console.info("SYNTHETIC LOCAL PREVIEW - no production connection");'
}
const TAG = 'LOCAL PREVIEW · SYNTHETIC DATA · NOT CONNECTED TO PRODUCTION'
function banner(h: string, page = '') {
  // student.html has buttons along the bottom edge on a phone, so its label sits above the page instead
  if (page === 'student.html') return h.replace('<body>', '<body><div data-preview style="grid-column:1/3;background:#b45309;color:#fff;font:600 11px sans-serif;padding:3px 8px;text-align:center">' + TAG + '</div>')
  const creds = page === 'login.html' ? '<details open id="testAccounts" style="position:fixed;top:56px;right:12px;z-index:99999;background:#fffbeb;border:1px solid #f59e0b;border-radius:10px;padding:10px 12px;font:12px/1.5 sans-serif;color:#78350f;max-width:300px"><summary style="cursor:pointer;font-weight:700">Synthetic test accounts</summary>Admin tab: password <code>admin-test</code><br>Staff tab: pick any teacher (e.g. Class Ten Teacher), password <code>teacher-test</code><br>Parent Feedback: payroll password <code>' + PAYROLL_PW + '</code><br><b>Student tab</b> (mobile, password):' + STUDENT_ACCOUNTS.map((a) => '<br><code>' + a.phone + '</code> <code>' + a.password + '</code> ' + a.note).join('') + '</details><script>if(innerWidth<900)document.getElementById("testAccounts").open=false</script>' : ''
  return h.replace('</body>', creds + '<div style="position:fixed;bottom:0;left:0;z-index:99999;background:#b45309;color:#fff;font:600 11px sans-serif;padding:3px 8px;border-top-right-radius:6px;opacity:.9">' + TAG + '</div></body>')
}

async function handle(b: any, token: string) {
  const fn = b.fn, a = b.args || []
  if (students.functions.includes(fn)) return students.call(fn, a, token)   // Student / Parent portal: its own tokens, never the staff sessions below
  if (fn === 'getUsers') return teacherNames.concat([{ name: 'Admin', role: 'Management' }])
  if (fn === 'validateLogin') {
    const [name, pw] = a
    const isAdmin = String(name).trim().toLowerCase() === 'admin'
    if ((isAdmin && pw === ADMIN_PW) || (!isAdmin && pw === TEACHER_PW && teacherNames.some((t: any) => t.name === name))) {
      const t = crypto.randomBytes(12).toString('hex'); const who = { name: isAdmin ? 'Admin' : name, role: isAdmin ? 'Management' : 'Teacher' }
      sessions.set(t, who)
      return { success: true, name: who.name, role: who.role, shiftType: '', campus: 'Both', permissions: {}, token: t }
    }
    return { success: false }
  }
  const who = sessions.get(token)
  if (!who) throw new Error('Not signed in or session expired.')
  if (students.adminFunctions.includes(fn)) return students.adminCall(fn, a, who)
  if (fln.handlers[fn]) return fln.handlers[fn](a, { ...who, permissions: who.role === 'Management' ? {} : { 'FLN Audit': true } })
  { const h = who.role === 'Management' ? homeHandle(fn, a) : teacherHandle(fn, a); if (h !== undefined) return h }   // Management home dashboard (synthetic)
  if (FU.has(fn)) return (svc.handlers as any)[fn](a, who.role === 'Management' ? { name: 'Principal', role: 'Management' } : who)
  throw new Error('This page needs data that the synthetic local preview does not provide (' + fn + ').')
}

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url || '/', 'http://x')
  if (u.pathname.startsWith('/fn/')) {
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
    let raw = ''; for await (const c of req) raw += c
    res.writeHead(200, { 'Content-Type': 'application/json' })
    try { res.end(JSON.stringify({ ok: true, data: await handle(JSON.parse(raw || '{}'), String(req.headers['x-session-token'] || '')) })) }
    catch (e: any) { res.end(JSON.stringify({ ok: false, error: String(e.message || e) })) }
    return
  }
  if (u.pathname === '/') { res.writeHead(302, { Location: '/login.html' }); return res.end() }
  if (u.pathname === '/__health') { res.writeHead(200); return res.end('synthetic-portal-preview commit=' + (process.env.PREVIEW_COMMIT || 'unknown') + ' writes=' + T.state.writes.length) }
  if (u.pathname === '/config.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(config()) }
  const f = path.join(PORTAL, path.normalize(decodeURIComponent(u.pathname)).replace(/^(\.\.[/\\])+/, ''))
  if (f.startsWith(PORTAL) && fs.existsSync(f) && fs.statSync(f).isFile()) {
    const ext = path.extname(f); res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
    return res.end(ext === '.html' ? banner(fs.readFileSync(f, 'utf8'), path.basename(f)) : fs.readFileSync(f))
  }
  res.writeHead(404); res.end('not found')
})
srv.listen(PORT, () => console.log('Synthetic portal preview: http://localhost:' + PORT + '/login.html'))
