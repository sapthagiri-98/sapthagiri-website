// LOCAL DEV ONLY. Serves mi-api and student-growth-api from the real service code on top of an in-memory database
// seeded with TEST fixtures, so the new pages can be viewed without deploying anything to production.
// Run from Portal/:  npx vite-node ../scripts/dev-api.ts      (port 8787; tokens tok-admin/tok-t2/tok-t3/tok-off/tok-dtp map to fixture users; any other token is refused)
import http from 'node:http'
import { makeMemDb } from '../Portal/tests/helpers/memdb'
import { seed, MI_UNIQUE } from '../Portal/tests/helpers/mi-fixtures'
import { SG_UNIQUE, SESSIONS } from '../Portal/tests/helpers/fixtures'
import { createMiService } from '../supabase/functions/mi-api/mi-service'
import { createRedesignService } from '../supabase/functions/mi-api/redesign-service'
import { createStudentService } from '../supabase/functions/student-growth-api/student-service'
import { redesignSeed, RD_NOW, RD_TODAY, RD_SESSIONS, RD_UNIQUE, devStaffFetch } from '../Portal/tests/helpers/redesign-fixtures'
import { createStudentGrowthService } from '../supabase/functions/student-growth-api/sg-service'
import * as render from '../supabase/functions/mi-api/render'
import * as pdfLib from 'pdf-lib'
import * as pptx from 'pptxgenjs'

render.useLibs({ 'pdf-lib': pdfLib, pptxgenjs: (pptx as any).default || pptx })
const unique = { ...(MI_UNIQUE as any), ...(SG_UNIQUE as any) }
const m = makeMemDb(seed(), { unique, appendOnly: ['mi_snapshots', 'mi_action_history', 'sg_results'], sessions: SESSIONS })
const mi = createMiService(m.db, { render: render.renderWeekly })
const sg = createStudentGrowthService(m.db)
// Redesign pages run against their OWN synthetic in-memory database (clock fixed to Friday 4 Dec 2026, 16:00 IST).
const rdm = makeMemDb(redesignSeed(), { unique: RD_UNIQUE as any, appendOnly: ['sg_results', 'se_checks'], sessions: RD_SESSIONS })
const rd = createRedesignService(rdm.db, { now: () => RD_NOW, staffFetch: devStaffFetch })
const st = createStudentService(rdm.db, { today: () => RD_TODAY })
const RDH: Record<string, any> = { ...rd.handlers, ...st.handlers }
const admin = SESSIONS['tok-admin']   // tokens tok-t2 / tok-t3 / tok-dtp / tok-off act as those test users
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-session-token, x-cron-secret', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json' }

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end('ok') }
  let raw = ''; for await (const c of req) raw += c
  const send = (o: any) => { res.writeHead(200, CORS); res.end(JSON.stringify(o)) }
  try {
    const body = JSON.parse(raw || '{}'), svc: any = (req.url || '').includes('student-growth') ? sg : mi
    const tok = String(req.headers['x-session-token'] || ''), isRd = Object.prototype.hasOwnProperty.call(RDH, body.fn)
    if (!isRd && !Object.prototype.hasOwnProperty.call(svc.handlers, body.fn)) return send({ ok: false, error: 'Unknown function: ' + body.fn })
    const who = isRd ? (RD_SESSIONS as any)[tok] : (SESSIONS as any)[tok]
    if (!who) return send({ ok: false, error: 'Not signed in or session expired.' })   // like production: unknown token = no session
    send({ ok: true, data: await (isRd ? RDH : svc.handlers)[body.fn](Array.isArray(body.args) ? body.args : [], { ...who, _token: tok }) })
  } catch (e: any) { send({ ok: false, error: String(e?.message || e) }) }
}).listen(8787, () => console.log('dev API on http://localhost:8787  (/mi-api, /student-growth-api) - in-memory test data'))
