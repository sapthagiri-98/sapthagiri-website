// Minimal in-memory stand-in for the parts of supabase-js the Spoken English service uses.
// It is a TEST DOUBLE — nothing here talks to a real Supabase project.
export type Row = Record<string, any>
type Hook = (op: string, table: string, payload: any) => { message: string } | undefined

export function makeDb(opts: { yieldEvery?: () => Promise<void> } = {}) {
  const tables: Record<string, Row[]> = { syllabus_lessons: [], syllabus_session_tasks: [], syllabus_lesson_progress: [] }
  const files = new Map<string, Uint8Array>()
  const buckets = new Set<string>()
  const state = { nextId: 1, hook: undefined as Hook | undefined, log: [] as string[] }
  const tick = opts.yieldEvery || (async () => {})

  const like = (v: any, pat: string) => new RegExp('^' + pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$', 'i').test(String(v ?? ''))

  class Q {
    f: Array<(r: Row) => boolean> = []; op = 'select'; payload: any; lim = 0; one = false
    constructor(public t: string) {}
    select(_c?: string) { return this }
    insert(p: any) { this.op = 'insert'; this.payload = p; return this }
    update(p: any) { this.op = 'update'; this.payload = p; return this }
    delete() { this.op = 'delete'; return this }
    upsert(p: any) { this.op = 'upsert'; this.payload = p; return this }
    eq(k: string, v: any) { this.f.push((r) => r[k] === v); return this }
    in(k: string, vs: any[]) { this.f.push((r) => vs.includes(r[k])); return this }
    ilike(k: string, pat: string) { this.f.push((r) => like(r[k], pat)); return this }
    like(k: string, pat: string) { this.f.push((r) => like(r[k], pat)); return this }
    limit(n: number) { this.lim = n; return this }
    range() { return this }
    order() { return this }
    single() { this.one = true; return this }
    then(res: any, rej?: any) { return this.exec().then(res, rej) }
    async exec(): Promise<any> {
      await tick()
      const err = state.hook?.(this.op, this.t, this.payload)
      if (err) return { data: null, error: err }
      const rows = tables[this.t]
      const m = rows.filter((r) => this.f.every((f) => f(r)))
      if (this.op === 'insert') {
        const arr = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((p: Row) => ({ ...(this.t === 'syllabus_lessons' ? { id: state.nextId++ } : {}), ...p }))
        rows.push(...arr)
        await tick()
        return { data: this.one ? arr[0] : arr, error: null }
      }
      if (this.op === 'update') { m.forEach((r) => Object.assign(r, this.payload)); return { data: m, error: null } }
      if (this.op === 'delete') { tables[this.t] = rows.filter((r) => !m.includes(r)); return { data: null, error: null } }
      if (this.op === 'upsert') { rows.push({ ...this.payload }); return { data: null, error: null } }
      const out = this.lim ? m.slice(0, this.lim) : m
      return { data: this.one ? out[0] : out.map((r) => ({ ...r })), error: null }
    }
  }

  const BASE = 'https://test.supabase.co/storage/v1/object/public/'
  const db: any = {
    from: (t: string) => new Q(t),
    storage: {
      getBucket: async (b: string) => ({ data: buckets.has(b) ? { id: b } : null }),
      createBucket: async (b: string) => { buckets.add(b); return { error: null } },
      from: (b: string) => ({
        getPublicUrl: (p: string) => ({ data: { publicUrl: BASE + b + '/' + p } }),
        upload: async (p: string, bytes: Uint8Array) => {
          if (state.hook?.('upload', 'storage', p)) return { error: { message: 'simulated upload failure' } }
          if (files.has(b + '/' + p)) return { error: { message: 'The resource already exists' } }
          files.set(b + '/' + p, bytes); return { error: null }
        },
        list: async (folder: string, o: { search?: string } = {}) => ({
          data: [...files.keys()].filter((k) => k.startsWith(b + '/' + folder + '/')).map((k) => k.split('/').pop()!)
            .filter((n) => !o.search || n.includes(o.search)).map((name) => ({ name })), error: null,
        }),
        remove: async (paths: string[]) => { paths.forEach((p) => files.delete(b + '/' + p)); return { error: null } },
      }),
    },
  }
  return { db, tables, files, state, BASE: BASE + 'spoken-english-pdfs/', snapshot: () => JSON.stringify(tables) }
}

// ---- Added for Management Intelligence / Student Growth tests (makeMemDb); makeDb above is unchanged. ----
// In-memory TEST DOUBLE of the supabase-js calls used by mi-service / sg-service. Never talks to a real project.
// Supports: select/insert/update/delete/upsert, eq neq in is gte lte gt lt, order, range, limit, single/maybeSingle,
// unique-constraint emulation (23505) and append-only tables (update/delete rejected), like the SQL triggers.
export interface MemOpts { unique?: Record<string, string[][]>; appendOnly?: string[]; sessions?: Record<string, Row>; autoId?: string[] }

export function makeMemDb(seed: Record<string, Row[]> = {}, opts: MemOpts = {}) {
  const tables: Record<string, Row[]> = {}
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }))
  const state = { id: 1000, audits: [] as any[], writes: [] as string[], failAudit: false, rpcCalls: [] as any[] }
  const T = (n: string) => (tables[n] ||= [])
  const uniq = opts.unique || {}, ro = new Set(opts.appendOnly || [])
  const same = (a: any, b: any) => (a ?? null) === (b ?? null)

  class Q {
    f: Array<(r: Row) => boolean> = []; op = 'select'; payload: any; lim = 0; from = -1; to = -1
    one: '' | 'single' | 'maybe' = ''; ord: Array<[string, boolean]> = []; oc = ''; ignoreDup = false; sel: string[] | null = null
    constructor(public t: string) {}
    // Like PostgREST, a read returns ONLY the requested columns (a double that returns whole rows hides "column not selected" bugs: QA defect D-010).
    select(c?: string) { if (c && c.trim() !== '*') this.sel = c.split(',').map((x) => x.trim()).filter(Boolean); return this }
    insert(p: any) { this.op = 'insert'; this.payload = p; return this }
    update(p: any) { this.op = 'update'; this.payload = p; return this }
    delete() { this.op = 'delete'; return this }
    upsert(p: any, o?: any) { this.op = 'upsert'; this.payload = p; this.oc = o?.onConflict || ''; this.ignoreDup = !!o?.ignoreDuplicates; return this }
    eq(k: string, v: any) { this.f.push((r) => same(r[k], v)); return this }
    neq(k: string, v: any) { this.f.push((r) => !same(r[k], v)); return this }
    in(k: string, vs: any[]) { this.f.push((r) => vs.includes(r[k])); return this }
    is(k: string, v: any) { this.f.push((r) => same(r[k], v)); return this }
    gte(k: string, v: any) { this.f.push((r) => r[k] != null && r[k] >= v); return this }
    lte(k: string, v: any) { this.f.push((r) => r[k] != null && r[k] <= v); return this }
    gt(k: string, v: any) { this.f.push((r) => r[k] != null && r[k] > v); return this }
    lt(k: string, v: any) { this.f.push((r) => r[k] != null && r[k] < v); return this }
    order(k: string, o?: any) { this.ord.push([k, !!(o && o.ascending === false)]); return this }
    range(a: number, b: number) { this.from = a; this.to = b; return this }
    limit(n: number) { this.lim = n; return this }
    single() { this.one = 'single'; return this }
    maybeSingle() { this.one = 'maybe'; return this }
    then(res: any, rej?: any) { return this.exec().then(res, rej) }
    violates(rows: Row[], n: Row, self?: Row) {
      for (const cols of uniq[this.t] || []) {
        // a column written 'name|0' is compared as coalesce(name,0) like the production unique index on (…, coalesce(supersedes_id,0))
        const val = (r: Row, c: string) => (c.endsWith('|0') ? r[c.slice(0, -2)] ?? 0 : r[c])
        if (cols.some((c) => !c.endsWith('|0') && n[c] == null)) continue
        if (rows.some((r) => r !== self && cols.every((c) => same(val(r, c), val(n, c))))) return cols.join(',')
      }
      return ''
    }
    async exec(): Promise<any> {
      const rows = T(this.t)
      if (this.op !== 'select') state.writes.push(this.op + ':' + this.t)
      if ((this.op === 'update' || this.op === 'delete') && ro.has(this.t)) return { data: null, error: { message: this.t + ' is append-only' } }
      if (this.op === 'insert' || this.op === 'upsert') {
        const out: Row[] = []
        for (const p of (Array.isArray(this.payload) ? this.payload : [this.payload])) {
          if (this.op === 'upsert') {
            const cols = this.oc ? this.oc.split(',') : ['id']
            const ex = rows.find((r) => cols.every((c) => same(r[c], p[c])))
            if (ex) { if (!this.ignoreDup) Object.assign(ex, p); if (!this.ignoreDup) out.push(ex); continue }
          }
          const n: Row = { ...p }
          if (n.id === undefined && (opts.autoId ? opts.autoId.includes(this.t) : true) && !['sg_areas', 'sg_settings', 'mi_settings', 'fu_settings'].includes(this.t)) n.id = ++state.id
          if (n.created_at === undefined) n.created_at = new Date(1e12 + (++state.id) * 1000).toISOString()
          const bad = this.violates(rows, n)
          if (bad) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint (' + bad + ')' } }
          rows.push(n); out.push(n)
        }
        return { data: this.one ? out[0] ?? null : out, error: null }
      }
      const m = rows.filter((r) => this.f.every((f) => f(r)))
      if (this.op === 'update') { for (const r of m) { const n = { ...r, ...this.payload }; const bad = this.violates(rows, n, r); if (bad) return { data: null, error: { code: '23505', message: 'duplicate key (' + bad + ')' } }; Object.assign(r, this.payload) } return { data: m, error: null } }
      if (this.op === 'delete') { for (const r of m) rows.splice(rows.indexOf(r), 1); return { data: m, error: null } }
      let out = m.map((r) => ({ ...r }))
      for (const [k, desc] of [...this.ord].reverse()) out.sort((a, b) => (a[k] === b[k] ? 0 : (a[k] ?? '') < (b[k] ?? '') ? -1 : 1) * (desc ? -1 : 1))
      if (this.from >= 0) out = out.slice(this.from, this.to + 1)
      if (this.lim) out = out.slice(0, this.lim)
      if (this.sel && this.op === 'select') { const cols = this.sel; out = out.map((r) => Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]]))) }
      // PostgREST: .single()/.maybeSingle() fail when MORE than one row matches (code PGRST116) — QA defect D-008 hid behind a lenient double.
      if (this.one && out.length > 1) return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } }
      return { data: this.one ? out[0] ?? null : out, error: this.one === 'single' && !out.length ? { message: 'no rows' } : null }
    }
  }
  const db: any = {
    from: (t: string) => new Q(t),
    rpc: async (fn: string, a: any) => {
      state.rpcCalls.push(fn)
      if (fn === 'audit') {
        if (state.failAudit) return { error: { message: 'audit down' } }
        state.audits.push(a); T('audit_logs').push({ ts: 'x', user_name: a.p_user, action: a.p_action, entity: a.p_entity, entity_id: a.p_entity_id, module: a.p_module }); return { error: null }
      }
      if (fn === 'whoami') { const w = (opts.sessions || {})[a.p_token]; return { data: w || null, error: null } }
      return { data: null, error: { message: 'unknown rpc ' + fn } }
    },
    storage: {
      from: (_b: string) => ({
        files: tables.__storage ||= [],
        upload: async (path: string, body: any, o?: any) => { const s = T('__storage'); if (s.some((x) => x.path === path) && !o?.upsert) return { error: { message: 'exists' } }; const i = s.findIndex((x) => x.path === path); const row = { path, size: body?.length ?? body?.byteLength ?? 0, body }; if (i >= 0) s[i] = row; else s.push(row); return { error: null } },
        createSignedUrl: async (path: string, _ttl: number) => ({ data: { signedUrl: 'https://signed.test/' + path + '?t=1' }, error: null }),
        remove: async (paths: string[]) => { tables.__storage = T('__storage').filter((x) => !paths.includes(x.path)); return { error: null } },
      }),
    },
  }
  return { db, tables, state }
}
