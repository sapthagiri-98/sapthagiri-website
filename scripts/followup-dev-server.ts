// LOCAL DEV / SCREENSHOT HARNESS ONLY. Never touches production or any real record.
// Serves the REAL Fee Follow-up page (Portal/class-followup.html + followup-presentation.js + class-followup.js + portal.css)
// on top of the REAL followup-api service code running over an in-memory database of SYNTHETIC students (194, same class sizes as the school).
// Run from Portal/:   npx vite-node ../scripts/followup-dev-server.ts       then open  http://localhost:8790/?as=admin  or  ?as=teacher
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { makeFuDb } from '../Portal/tests/helpers/fudb'
import { createFollowupService } from '../supabase/functions/followup-api/followup-service'

const PORTAL = path.resolve(__dirname, '../Portal')
export const TODAY = '2026-12-16'
const SIZES: Record<string, number> = { Nursery: 16, LKG: 14, UKG: 16, '1': 16, '2': 11, '3': 15, '4': 21, '5': 12, '6': 10, '7': 14, '8': 18, '9': 15, '10': 16 }   // = 194
const minus = (d: string, n: number) => new Date(Date.parse(d) - n * 86400000).toISOString().slice(0, 10)
const plus = (d: string, n: number) => minus(d, -n)

export function synthetic() {
  const students: any[] = [], enr: any[] = [], charges: any[] = [], pays: any[] = [], allocs: any[] = [], contacts: any[] = [], holds: any[] = [], ovr: any[] = []
  let sn = 0, pid = 100, cid = 1
  const users: any[] = [{ id: 1, name: 'Principal', role: 'Management', is_active: true }]
  const inch: any[] = []
  Object.keys(SIZES).forEach((cls, ci) => {
    const uid = 10 + ci, tname = cls === '10' ? 'Class Ten Teacher' : 'Class ' + cls + ' Teacher'
    users.push({ id: uid, name: tname, role: 'Teacher', is_active: true })
    inch.push({ id: 500 + ci, class_code: cls, user_id: uid, user_name: tname, is_primary: true, active: true, assigned_at: '2026-06-01T00:00:00Z' })
    for (let k = 0; k < SIZES[cls]; k++) {
      sn++
      const u = 'u' + sn, sid = 'T' + String(sn).padStart(4, '0'), name = 'Student ' + String(sn).padStart(3, '0')
      students.push({ student_uuid: u, student_id: sid, name, father_name: 'Parent ' + sn, phone1: '0000000000', is_active: true })
      enr.push({ id: sn, student_uuid: u, academic_year: '2026-27', class: cls, enrollment_type: 'Regular', leaving_date: null })
      charges.push({ student_id: sid, academic_year: '2026-27', fee_type_code: 'TUITION', amount: 35000 })
      const ct = (on: string, outcome: string, extra: any = {}) => contacts.push({ id: cid++, student_uuid: u, class_code: cls, academic_year: '2026-27', contacted_on: on, outcome, created_by: tname, created_at: on + 'T10:00:00Z', ...extra })
      const pay = (date: string | null, amt: number) => { pays.push({ id: pid, student_id: sid, receipt_year: '2026-27', pay_date: date, amount: amt, void: false }); allocs.push({ payment_id: pid, academic_year: '2026-27', fee_type_code: 'TUITION', amount: amt }); pid++ }
      const m = sn % 20   // deterministic scenario mix
      if (m === 0 || m === 1 || m === 2 || m === 3 || m === 4) { /* unpaid, never contacted -> Call needed */ }
      else if (m === 5 || m === 6) { ct(minus(TODAY, 20), 'PROMISED', { promised_on: minus(TODAY, 6), remark: 'Will pay this week' }) }                 // overdue promise -> Call needed (OVERDUE)
      else if (m === 7) { ct(minus(TODAY, 5), 'NO_ANSWER') }                                                                                      // retry due -> Call needed
      else if (m === 8 || m === 9) { ct(minus(TODAY, 3), 'PROMISED', { promised_on: plus(TODAY, 12), remark: 'Will pay after salary' }) }       // future promise -> Waiting
      else if (m === 10) { ct(minus(TODAY, 4), 'PROMISED', { promised_on: plus(TODAY, 24), remark: 'Harvest money in January' }) }              // promise ~3 weeks out -> Waiting
      else if (m === 11) { ct(minus(TODAY, 2), 'REACHED', { promised_on: plus(TODAY, 30), remark: 'Parent asked to call next month' }) }           // follow-up date -> Waiting
      else if (m === 12) { ct(minus(TODAY, 8), 'REACHED', { remark: 'Spoke to mother' }) }                                                        // recent contact -> Waiting
      else if (m === 13) { holds.push({ id: 700 + sn, student_uuid: u, hold_until: plus(TODAY, 20), reason: 'Family emergency', active: true, set_by: 'Principal' }) }   // admin hold -> Waiting (On hold)
      else if (m === 14) { ct(minus(TODAY, 9), 'REFERRED', { referred: true, remark: 'Parent refuses to pay in instalments' }) }                  // sent to administration -> Resolved/Admin review
      else if (m === 15) { pay(null, 3000) }                                                                                                      // undated payment -> Awaiting verification
      else if (m >= 16) { pay(minus(TODAY, 5), Math.max(3000, 3000 + (m % 3) * 500)) }                                                            // minimum paid -> Requirement met
      if (sn === 3) ovr.push({ id: 900, student_uuid: u, action: 'FOLLOW_UP', reason: 'Too long wait. Last payment in June', teacher_note: 'Last payment was in June. Minimum fee payment is a must.', expires_on: null, active: true, set_by: 'Principal' })
      if (sn === 3) ct(minus(TODAY, 8), 'PROMISED', { promised_on: '2027-01-08', remark: 'Parent will pay after harvest' })                             // override outranks a future promise
    }
  })
  return { users, students, student_enrollments: enr, fee_settings: [{ key: 'CurrentYear', value: '2026-27' }], fee_charges: charges, fee_payments: pays, fee_payment_allocations: allocs,
    fu_contacts: contacts, fu_holds: holds, fu_overrides: ovr, class_incharge: inch }
}

export function start(port = 8790) {
  const T = makeFuDb(synthetic()); const svc = createFollowupService(T.db, { today: () => TODAY })
  const WHO: any = { admin: { name: 'Principal', role: 'Management' }, teacher: { name: 'Class Ten Teacher', role: 'Teacher' }, teacher4: { name: 'Class 4 Teacher', role: 'Teacher' } }
  const MIME: any = { '.css': 'text/css', '.js': 'application/javascript', '.png': 'image/png', '.jpg': 'image/jpeg' }
  const page = () => {
    let h = fs.readFileSync(path.join(PORTAL, 'class-followup.html'), 'utf8')
    h = h.replace(/<script src="config\.js"><\/script>\s*<script src="portal\.js"><\/script>/, `<script>
      window.__fuToday='${TODAY}';
      var q=new URLSearchParams(location.search).get('as')||'admin';
      window.Portal={esc:function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]})},bootPage:function(){},
        api:async function(fn,args){var r=await fetch('/api?as='+q,{method:'POST',body:JSON.stringify({fn:fn,args:args||[]})});var j=await r.json();if(!j.ok)throw new Error(j.error);return j.data}};
    </script>`)
    h = h.replace('</head>', '<style>body{background:#f5f6fa}.app-body{display:block!important}.app-main{width:100%!important;max-width:960px;margin:0 auto!important;padding:20px 16px!important;box-sizing:border-box}@media(max-width:640px){.app-main{padding:12px!important}}</style></head>')   // harness chrome only: the real page sits beside the portal sidebar (~960px wide)
    return h.replace('<nav class="app-mobile-nav" id="mobileNav"></nav>', '').replace('<nav class="pv2-sidebar" id="nav"></nav>', '')
  }
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://x')
    if (u.pathname === '/api' && req.method === 'POST') {
      let raw = ''; for await (const c of req) raw += c
      const b = JSON.parse(raw || '{}'), who = WHO[u.searchParams.get('as') || 'admin']
      res.writeHead(200, { 'Content-Type': 'application/json' })
      try { res.end(JSON.stringify({ ok: true, data: await (svc.handlers as any)[b.fn](b.args || [], who) })) } catch (e: any) { res.end(JSON.stringify({ ok: false, error: String(e.message || e) })) }
      return
    }
    if (u.pathname === '/' || u.pathname === '/class-followup.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(page()) }
    const f = path.join(PORTAL, path.normalize(u.pathname).replace(/^(\.\.[/\\])+/, ''))
    if (f.startsWith(PORTAL) && fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); return res.end(fs.readFileSync(f)) }
    res.writeHead(404); res.end('not found')
  })
  srv.listen(port, () => console.log('Fee follow-up synthetic harness on http://localhost:' + port + '/?as=admin|teacher   (writes: ' + T.state.writes.length + ')'))
  return { srv, T, svc }
}
if (process.argv.some(a => a.includes('followup-dev-server'))) start(Number(process.env.PORT || 8790))
