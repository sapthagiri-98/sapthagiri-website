// FLN Audit — who may audit, and reading/saving results. Only touches app.fln_rounds and app.fln_results; everything else is read-only.
import { CLASSES, VERSIONS, canon, expected, label, paper, markOral, markPaper, findings, parts, mathsSkills, advice, langsOf, STEP, TONE } from "./fln-engine.ts";

const S = (v: any) => String(v ?? "").trim();
const plain = (n: any) => S(n).toLowerCase().replace(/[^a-z]/g, "").replace(/h/g, "");   // "Satish" and "Sathish" are one person
const PERM = "FLN Audit";

export function createFlnService(db: any) {
  async function rows(make: () => any): Promise<any[]> {
    const out: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await make().range(from, from + 999);
      if (error) throw new Error(error.message);
      out.push(...(data || [])); if (!data || data.length < 1000) return out;
    }
  }
  const isAdmin = (who: any) => who.role === "Management" && who.permissions?.[PERM] !== false && who.permissions?.["Student Management"] !== false;
  function admit(who: any) {
    if (!isAdmin(who) && who.permissions?.[PERM] !== true) throw new Error("The FLN Audit is not enabled for this login. Management can enable it in User Management.");
  }
  /** Classes this person teaches. The audit must be done by someone who does not teach the class. */
  async function teaches(who: any): Promise<Set<string>> {
    if (isAdmin(who)) return new Set();
    const [tt, users, alias] = await Promise.all([
      rows(() => db.from("hw_timetable").select("class,teacher_name").eq("is_activity", false).order("id")),
      rows(() => db.from("users").select("id,name").order("id")), rows(() => db.from("teacher_aliases").select("alias_name,user_id").order("id"))]);
    const me = plain(who.name), ids = users.filter((u) => plain(u.name) === me).map((u) => u.id);
    const mine = new Set([me, ...alias.filter((a) => ids.includes(a.user_id)).map((a) => plain(a.alias_name))]);
    return new Set(tt.filter((t) => mine.has(plain(t.teacher_name))).map((t) => canon(t.class)));
  }
  async function allow(who: any, cls: string) {
    admit(who);
    if (!CLASSES.includes(cls)) throw new Error("Choose a class from Nursery to Class 9.");
    if ((await teaches(who)).has(cls)) throw new Error(`You teach ${label(cls)}. This audit must be done by someone who does not teach the class.`);
  }
  const rounds = () => rows(() => db.from("fln_rounds").select("id,name,academic_year,created_at").order("id", { ascending: false }));
  async function roundOf(id: any) {
    const all = await rounds(); const r = all.find((x) => x.id === Number(id));
    if (!r) throw new Error("This audit was not found."); return { ...r, open: r.id === all[0].id };
  }
  async function roster(year: string, cls?: string) {
    const enr = (await rows(() => db.from("student_enrollments").select("student_uuid,class,roll_number").eq("academic_year", year).is("leaving_date", null).order("id")))
      .map((e) => ({ id: e.student_uuid, cls: canon(e.class), roll: Number(e.roll_number) || 0 })).filter((e) => (cls ? e.cls === cls : CLASSES.includes(e.cls)));
    if (!cls) return enr as any[];
    const names = enr.length ? await rows(() => db.from("students").select("student_uuid,name").in("student_uuid", enr.map((e) => e.id)).order("student_uuid")) : [];
    const by = new Map(names.map((n) => [n.student_uuid, S(n.name)]));
    return enr.filter((e) => by.has(e.id)).map((e) => ({ ...e, name: by.get(e.id)! })).sort((a, b) => (a.roll || 999) - (b.roll || 999) || a.name.localeCompare(b.name));
  }
  async function results(round: number, cls?: string) {
    const r = await rows(() => { let q = db.from("fln_results").select("student_uuid,class,part,data,auditor,audited_at").eq("round_id", round); if (cls) q = q.eq("class", cls); return q.order("id"); });
    const by: Record<string, any> = {};
    for (const x of r) { const o = (by[x.student_uuid] ||= { papers: {}, auditors: new Set(), dates: [] }); if (x.part === "oral") o.oral = x.data; else o.papers[x.part] = x.data; o.auditors.add(x.auditor); o.dates.push(S(x.audited_at).slice(0, 10)); }
    return by;
  }
  const subs = (cls: string) => [...langsOf(cls), "ma"];
  async function save(rowsIn: any[]) {
    const { error } = await db.from("fln_results").upsert(rowsIn, { onConflict: "round_id,student_uuid,part" });
    if (error) throw new Error(error.message);
  }
  function classReport(cls: string, students: any[], res: Record<string, any>) {
    const list = students.map((s) => {
      const r = res[s.id] || { papers: {}, auditors: new Set(), dates: [] };
      return { id: s.id, name: s.name, roll: s.roll, oral: !!r.oral, papers: subs(cls).filter((x) => r.papers[x]).length, cells: findings(cls, r.oral, r.papers), levels: r.oral ? Object.fromEntries(Object.entries(r.oral.read).map(([l, x]: any) => [l, { level: x.level, expected: x.expected, missed: x.missed, wrong: x.wrong }])) : null, skills: mathsSkills(r.oral, r.papers), advice: advice(cls, r.oral, r.papers), missedWriting: Object.fromEntries(langsOf(cls).filter((l) => r.papers[l]).map((l) => [l, r.papers[l].filter((x: any) => !x.ok).map((x: any) => x.q)])), auditors: [...r.auditors], dates: r.dates };
    });
    const seen = list.filter((s) => s.oral || s.papers), dates = seen.flatMap((s) => s.dates).sort();
    const count = parts(cls).map((p, i) => { const t = list.map((s) => s.cells[i].tone); return { ...p, ok: t.filter((x) => x === "ok").length, mid: t.filter((x) => x === "mid").length, low: t.filter((x) => x === "low").length }; });
    const groups = langsOf(cls).map((l) => ({ lang: l, expected: list.find((s) => s.levels)?.levels?.[l]?.expected || 0, steps: STEP.map((t, n) => ({ step: n, title: t, names: list.filter((s) => s.levels && s.levels[l].level === n).map((s) => s.name) })).filter((g) => g.names.length) }));
    const skills: Record<string, any> = {};
    for (const s of list) for (const k of s.skills) { const o = (skills[k.skill] ||= { skill: k.skill, asked: 0, right: 0 }); o.asked += k.asked; o.right += k.right; }
    return { cls, label: label(cls), total: students.length, audited: list.filter((s) => s.oral).length, count, groups, skills: Object.values(skills), students: list, auditors: [...new Set(seen.flatMap((s) => s.auditors))], from: dates[0] || "", to: dates[dates.length - 1] || "", tones: TONE };
  }

  const handlers: Record<string, (a: any[], who: any) => Promise<any>> = {
    async flnHome(a, who) {
      admit(who); const all = await rounds(); if (!all.length) return { rounds: [], round: null, classes: [], admin: isAdmin(who) };
      const round = a[0] ? await roundOf(a[0]) : { ...all[0], open: true };
      const [enr, mine, done] = await Promise.all([roster(round.academic_year), teaches(who), rows(() => db.from("fln_results").select("student_uuid,class,part").eq("round_id", round.id).order("id"))]);
      const classes = CLASSES.map((c) => {
        const ids = new Set(enr.filter((e: any) => e.cls === c).map((e: any) => e.id)), r = done.filter((d) => ids.has(d.student_uuid)), m = paper(c, round.id).minutes;
        return { cls: c, label: label(c), students: ids.size, oral: r.filter((x) => x.part === "oral").length, papers: r.filter((x) => x.part !== "oral").length, papersOf: ids.size * subs(c).length, minutes: m.together + m.each * ids.size, teaches: mine.has(c), expect: langsOf(c).map((l) => [l, STEP[expected(c, l)]]) };
      }).filter((c) => c.students);
      return { rounds: all, round, classes, admin: isAdmin(who) };
    },
    async flnClass(a, who) {
      const cls = canon(a[1]); await allow(who, cls); const round = await roundOf(a[0]);
      const [students, res] = await Promise.all([roster(round.academic_year, cls), results(round.id, cls)]);
      return { round, cls, label: label(cls), subs: subs(cls), paper: paper(cls, round.id),
        students: students.map((s: any, i: number) => ({ id: s.id, name: s.name, roll: s.roll, v: i % VERSIONS, oral: !!res[s.id]?.oral, secs: res[s.id]?.oral?.secs || 0, papers: Object.fromEntries(Object.entries(res[s.id]?.papers || {}).map(([k, x]: any) => [k, x.map((q: any) => q.ok)])) })) };
    },
    async flnSaveOral(a, who) {
      const p = a[0] || {}, cls = canon(p.cls); await allow(who, cls); const round = await roundOf(p.round);
      if (!round.open) throw new Error("This audit is over. Results can be saved only in the latest audit.");
      if (!(await roster(round.academic_year, cls)).some((s: any) => s.id === p.student)) throw new Error("This student is not in " + label(cls) + ".");
      const data = markOral(cls, round.id, p);
      await save([{ round_id: round.id, student_uuid: p.student, class: cls, part: "oral", data, auditor: S(who.name), audited_at: new Date().toISOString() }]);
      return { cells: findings(cls, data, {}).filter((c) => c.tone) };
    },
    async flnSavePapers(a, who) {
      const p = a[0] || {}, cls = canon(p.cls); await allow(who, cls); const round = await roundOf(p.round);
      if (!round.open) throw new Error("This audit is over. Results can be saved only in the latest audit.");
      const ids = new Set((await roster(round.academic_year, cls)).map((s: any) => s.id)), list = Array.isArray(p.marks) ? p.marks : [];
      if (!list.length || list.length > 60 || !list.every((m: any) => ids.has(m?.student)) || new Set(list.map((m: any) => m.student)).size !== list.length) throw new Error("The marks could not be read. Please refresh and try again.");
      const at = new Date().toISOString();
      await save(list.map((m: any) => ({ round_id: round.id, student_uuid: m.student, class: cls, part: S(p.sub), data: markPaper(cls, round.id, S(p.sub), m.ok), auditor: S(who.name), audited_at: at })));
      return { saved: list.length };
    },
    async flnReport(a, who) {
      const cls = canon(a[1]); await allow(who, cls); const round = await roundOf(a[0]);
      const [students, res] = await Promise.all([roster(round.academic_year, cls), results(round.id, cls)]);
      return { round, ...classReport(cls, students, res) };
    },
    async flnSchool(a, who) {
      admit(who); if (!isAdmin(who)) throw new Error("The school report is for management only.");
      const round = await roundOf(a[0]), [enr, res] = await Promise.all([roster(round.academic_year), results(round.id)]);
      return { round, classes: CLASSES.map((c) => { const { students: _s, groups: _g, ...r } = classReport(c, (enr as any[]).filter((e) => e.cls === c).map((e) => ({ ...e, name: "" })), res); return r; }).filter((c) => c.total) };
    },
    async flnNewRound(a, who) {
      admit(who); if (!isAdmin(who)) throw new Error("Only management can start a new audit.");
      const name = S(a[0]).replace(/\s+/g, " "); if (name.length < 3 || name.length > 40) throw new Error("Give the audit a short name, for example February 2027.");
      if ((await rounds()).some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new Error("An audit with this name already exists.");
      const y = await db.from("system_settings").select("value").eq("key", "CurrentYear").maybeSingle();
      if (y.error) throw new Error(y.error.message);
      const { data, error } = await db.from("fln_rounds").insert({ name, academic_year: S(y.data?.value) || "2026-27", created_by: S(who.name) }).select("id").single();
      if (error) throw new Error(error.message); return { id: data.id };
    },
  };
  return { handlers };
}
