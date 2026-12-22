// LOCAL DEV / SCREENSHOT HARNESS ONLY. Never touches production or any real record.
// Serves the REAL Fee Follow-up page (Portal/class-followup.html + followup-presentation.js + class-followup.js + portal.css)
// on top of the REAL followup-api service code running over an in-memory database of SYNTHETIC students (194, same class sizes as the school).
// Run from Portal/:   npx vite-node ../scripts/followup-dev-server.ts       then open  http://localhost:8790/?as=admin  or  ?as=teacher
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { makeFuDb } from '../Portal/tests/helpers/fudb'
import { createFollowupService } from '../supabase/functions/followup-api/followup-service'
import { synthetic, TODAY } from './followup-synthetic'

const PORTAL = path.resolve(__dirname, '../Portal')
export function start(port = 8790) {
  const T = makeFuDb(synthetic()); const svc = createFollowupService(T.db, { today: () => TODAY, nowMin: () => 18 * 60 })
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
start(Number(process.env.PORT || 8790))
