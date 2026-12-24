// Student / Parent portal: READ ONLY. Every answer is about the one student named inside the signed session token; no function accepts a
// student ID, class or name from the browser. These tokens are separate from staff sessions, so they open nothing in any other API.
import { feeYears, yearShift } from "./student-fees.ts";

const S = (v: any) => (v == null ? "" : String(v)).trim();
const N = (v: any) => { const n = Number(v); return isFinite(n) ? n : 0; };
const R2 = (n: number) => Math.round(n * 100) / 100;
const iso = (v: any) => S(v).slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const monthEnd = (m: string) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
const dow = (d: string) => new Date(d + "T00:00:00Z").getUTCDay();

/* ---- classes ---- */
export const clsCanon = (c: any) => S(c).toUpperCase().replace("GRADE", "").replace("CLASS", "").trim().replace(/\.0$/, "");
function classVariants(c: any): string[] {
  const k = clsCanon(c), n = /^\d+$/.test(k) ? Number(k) : 0;
  return [...new Set(n ? [k, S(c), "Grade " + n, "Class " + n, n + ".0"] : [k, S(c), k.charAt(0) + k.slice(1).toLowerCase()])].filter(Boolean);
}
const isHigh = (c: any) => { const n = Number(clsCanon(c)); return n >= 6; };
const className = (c: any) => { const k = clsCanon(c); return /^\d+$/.test(k) ? "Class " + k : (k === "NURSERY" ? "Nursery" : k); };

/* ---- examinations: same pattern as exams-api ---- */
const BUCKETS = ["FA-1", "FA-2", "SA-1", "FA-3", "FA-4", "SA-2"], FA = ["FA-1", "FA-2", "FA-3", "FA-4"];
const BUCKET_NAMES: Record<string, string> = { "FA-1": "Formative Assessment 1", "FA-2": "Formative Assessment 2", "FA-3": "Formative Assessment 3", "FA-4": "Formative Assessment 4", "SA-1": "Summative Assessment 1", "SA-2": "Summative Assessment 2" };
const isMidTerm = (n: any) => /^MID[\s.\-]*TERM/i.test(S(n));
function bucketOf(name: any): string {
  const m = /^(FA|FORMATIVE ASSESSMENT|SA|SUMMATIVE ASSESSMENT)\s*([1-4])\b/.exec(S(name).toUpperCase().replace(/[\s-]+/g, " "));
  return m ? (m[1][0] === "F" ? "FA-" : "SA-") + m[2] : "";
}
const classTestNo = (name: any) => Number(/^(?:CLASS TEST|CT)[\s-]*(\d+)/i.exec(S(name))?.[1] || 0);
function normSubject(s: any) { const t = S(s); return /^math/i.test(t) ? "Maths" : /^social/i.test(t) ? "Social" : /^(science|general\s*science)$/i.test(t) ? "Science" : t; }
const SUBJECTS = ["Telugu", "Hindi", "English", "Maths", "Physics", "Biology", "Science", "EVS", "Social", "Colouring", "GK", "CS", "Problem Solving"];
const PRIMARY_SUBJECTS = ["Telugu", "Hindi", "English", "Maths", "EVS", "Colouring", "GK", "CS", "Problem Solving"];
const sortBy = (order: string[], list: string[]) => [...new Set(list)].sort((a, b) => { const i = order.indexOf(a), j = order.indexOf(b); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.localeCompare(b); });
const highSubjects = (c: any) => Number(clsCanon(c)) <= 7 ? ["Telugu", "Hindi", "English", "Maths", "Science", "Social"] : ["Telugu", "Hindi", "English", "Maths", "Physics", "Biology", "Social"];
const COMP_MAX: Record<string, number> = { "CT-1": 20, "CT-2": 20, UT: 25, HA: 5, SA: 80 };
const entered = (m: any) => !!m && (m.absent === true || (m.scored != null && S(m.scored) !== ""));
function better(a: any, b: any) {   // the same mark saved twice: a real mark beats a blank one, then the latest save
  if (!a) return b;
  if (entered(a) !== entered(b)) return entered(b) ? b : a;
  return (Date.parse(b.entered_at || "") || 0) > (Date.parse(a.entered_at || "") || 0) ? b : a;
}

/* ---- timetable ---- same period times as the teachers' My Schedule page ---- */
const PRIMARY_TIMES = [["09:20", "10:00"], ["10:00", "10:40"], ["10:50", "11:30"], ["11:30", "12:10"], ["12:55", "13:35"], ["13:35", "14:15"], ["14:25", "15:15"], ["15:15", "16:05"]];
const HIGH_TIMES = [["09:05", "09:50"], ["09:50", "10:30"], ["10:35", "11:15"], ["11:15", "11:55"], ["11:55", "12:40"], ["13:20", "14:05"], ["14:05", "14:45"], ["14:50", "15:30"], ["15:30", "16:30"]];

/* ---- signed session token: <student_uuid>.<expiry>.<signature> ---- */
const enc = new TextEncoder();
async function sign(secret: string, text: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };

const SIGN_IN_AGAIN = "Please sign in again.", BAD_LOGIN = "Student ID or password is not correct.";
const REPORT_SETTING = "StudentPortalReports";   // {"SA-1":["ALL"],"FA-2":["9","10"]}: progress reports the admin has released. Absent = none.
const SESSION_DAYS = 7, MAX_TRIES = 8, TRY_WINDOW = 10 * 60000;

export interface Options { secret: string; password: string; now?: () => number }

export function createStudentService(rawDb: any, opt: Options) {
  const now = opt.now || (() => Date.now());
  const today = () => new Date(now() + 330 * 60000).toISOString().slice(0, 10);   // India date
  const from = (table: string, cols: string) => rawDb.from(table).select(cols);       // the only way this service touches the database
  async function rows(q: any, what: string): Promise<any[]> { const { data, error } = await q; if (error) throw new Error("Unable to load " + what + ". Please try again."); return data || []; }

  const year = async () => S((await rows(from("academic_years", "year_code,is_current").eq("is_current", true), "the academic year"))[0]?.year_code) || "2026-27";
  const startOf = (y: string) => y.slice(0, 4) + "-06-01";

  /* active student = active in Student Management AND studying (not left) this academic year */
  async function active(col: "student_id" | "student_uuid", value: string) {
    if (!value) return null;
    const [st, y] = await Promise.all([rows(from("students", "student_uuid,student_id,admission_number,name,father_name,mother_name,is_active").eq(col, value), "the student"), year()]);
    if (st.length !== 1 || st[0].is_active !== true) return null;
    const enr = (await rows(from("student_enrollments", "class,academic_year,leaving_date,roll_number").eq("student_uuid", st[0].student_uuid).eq("academic_year", y), "the class")).filter((e) => !e.leaving_date);
    if (!enr.length || !S(enr[0].class)) return null;
    return { ...st[0], cls: S(enr[0].class), roll: S(enr[0].roll_number), year: y };
  }
  const publicProfile = (s: any) => ({ id: s.student_id, name: S(s.name), className: className(s.cls), roll: s.roll, year: s.year, father: S(s.father_name), mother: S(s.mother_name), admissionNo: S(s.admission_number) });

  /* ---- sign in ---- */
  const tries = new Map<string, number[]>();
  async function login(idIn: any, pwIn: any) {
    const id = S(idIn).toUpperCase().slice(0, 20), pw = S(pwIn).slice(0, 100);
    if (!opt.password || !opt.secret) throw new Error("Student sign-in is not enabled yet.");
    if (!/^[PST][0-9A-Z-]{2,19}$/.test(id) || !pw) throw new Error(BAD_LOGIN);
    const recent = (tries.get(id) || []).filter((t) => now() - t < TRY_WINDOW);
    if (recent.length >= MAX_TRIES) throw new Error("Too many attempts. Please wait 10 minutes and try again.");
    const s = same(pw, opt.password) ? await active("student_id", id) : null;
    if (!s) { if (tries.size > 5000) tries.clear(); tries.set(id, [...recent, now()]); throw new Error(BAD_LOGIN); }
    tries.delete(id);
    const body = s.student_uuid + "." + (now() + SESSION_DAYS * 86400000);
    return { token: body + "." + await sign(opt.secret, body), profile: publicProfile(s) };
  }
  async function who(token: any) {
    const p = S(token).split(".");
    if (p.length !== 3 || !opt.secret || !same(p[2], await sign(opt.secret, p[0] + "." + p[1])) || !(Number(p[1]) > now())) throw new Error(SIGN_IN_AGAIN);
    const s = await active("student_uuid", p[0]);
    if (!s) throw new Error(SIGN_IN_AGAIN);
    return s;
  }

  /* ---- holidays ---- */
  async function holidays(s: any, a: string, b: string) {
    const list = await rows(from("holidays", "date_from,date_to,classes,session,reason").lte("date_from", b).gte("date_to", a), "holidays");
    return list.filter((h) => { const c = S(h.classes); return !c || c.split(/[,|]/).some((x) => /^all$/i.test(x.trim()) || clsCanon(x) === clsCanon(s.cls)); })
      .map((h) => ({ from: iso(h.date_from), to: iso(h.date_to), reason: S(h.reason), session: /morning/i.test(S(h.session)) ? "Morning" : /afternoon/i.test(S(h.session)) ? "Afternoon" : "Full Day" }))
      .sort((x, y) => x.from < y.from ? -1 : 1);
  }
  const holidayOn = (hs: any[], d: string) => hs.find((h) => h.from <= d && h.to >= d && h.session === "Full Day") || null;

  /* ---- attendance: counted from the sessions actually marked for this student (morning and afternoon = half a day each) ---- */
  async function attendance(s: any) {
    const start = startOf(s.year), end = today();
    const [recs, hs] = await Promise.all([
      rows(from("attendance_records", "att_date,session,status").eq("student_uuid", s.student_uuid).gte("att_date", start).lte("att_date", end).order("att_date"), "attendance"),
      holidays(s, start, addDays(end, 31))]);
    const days: Record<string, any> = {};
    for (const r of recs) { const st = S(r.status).toUpperCase(); if (st === "P" || st === "A") (days[iso(r.att_date)] ??= {})[/after/i.test(S(r.session)) ? "a" : "m"] = st; }
    const months: Record<string, any> = {}, total = { present: 0, marked: 0 };
    for (const [d, v] of Object.entries(days)) {
      const m = (months[d.slice(0, 7)] ??= { month: d.slice(0, 7), present: 0, marked: 0, absentDays: 0, halfDays: 0 });
      const marks = [v.m, v.a].filter(Boolean), p = marks.filter((x) => x === "P").length;
      m.present += p / 2; m.marked += marks.length / 2; total.present += p / 2; total.marked += marks.length / 2;
      if (!p) m.absentDays++; else if (p < marks.length) m.halfDays++;
    }
    const pct = (x: any) => x.marked ? Math.round(x.present / x.marked * 100) : null;
    return { start, today: end, days, holidays: hs, total: { ...total, percent: pct(total) }, months: Object.values(months).sort((a: any, b: any) => a.month < b.month ? 1 : -1).map((m: any) => ({ ...m, percent: pct(m) })) };
  }

  /* ---- examinations ---- */
  const plans = async (s: any) => (await rows(from("exam_plan", "class,exam_name,subject,exam_date,syllabus,max_marks").in("class", classVariants(s.cls)), "the exam schedule")).filter((r) => clsCanon(r.class) === clsCanon(s.cls));
  const marks = (s: any, buckets?: string[]) => { const q = from("exam_marks", "class,bucket,component,subject,scored,max,absent,entered_at").eq("student_id", s.student_id).in("class", classVariants(s.cls)); return rows(buckets ? q.in("bucket", buckets) : q, "marks"); };
  function upcomingOf(plan: any[]) {
    const g: Record<string, any> = {};
    for (const r of plan) {
      const d = iso(r.exam_date); if (!d || d < today()) continue;
      (g[S(r.exam_name)] ??= { name: S(r.exam_name), papers: [] }).papers.push({ date: d, subject: S(r.subject), max: N(r.max_marks) || null, syllabus: S(r.syllabus).split(/[;\n]+/).map((x) => x.trim()).filter(Boolean) });
    }
    return Object.values(g).map((e: any) => { e.papers.sort((a: any, b: any) => a.date < b.date ? -1 : a.date > b.date ? 1 : SUBJECTS.indexOf(a.subject) - SUBJECTS.indexOf(b.subject)); return { ...e, from: e.papers[0].date, to: e.papers[e.papers.length - 1].date }; })
      .sort((a, b) => a.from < b.from ? -1 : 1);
  }
  function resultsOf(s: any, plan: any[], all: any[]) {
    const high = isHigh(s.cls), best: Record<string, any> = {};
    for (const m of all) { const k = [S(m.bucket), S(m.component), normSubject(m.subject)].join("|"); best[k] = better(best[k], m); }
    const exams: Record<string, any> = {};
    for (const [k, m] of Object.entries(best)) {
      if (!entered(m)) continue;
      const [bucket, comp, subject] = k.split("|"), known = BUCKETS.includes(bucket), fa = FA.indexOf(bucket);
      if (!(known || bucket === "MT")) continue;
      if (high ? !highSubjects(s.cls).includes(subject) || comp === "DIRECT" : comp !== "DIRECT") continue;
      const ctNo = fa >= 0 && /^CT-[12]$/.test(comp) ? fa * 2 + Number(comp.slice(3)) : 0;
      const inPlan = plan.filter((p) => bucket === "MT" ? isMidTerm(p.exam_name) : ctNo ? classTestNo(p.exam_name) === ctNo : bucketOf(p.exam_name) === bucket);
      const own = inPlan.find((p) => normSubject(p.subject) === subject);
      const scored = m.absent === true ? 0 : N(m.scored);
      let max = (high && COMP_MAX[comp]) || N(own?.max_marks) || N(m.max); if (scored > max) max = Math.max(N(m.max), scored);
      const label = bucket === "MT" ? "Mid Term Examination" : ctNo ? "Class Test " + ctNo : comp === "UT" ? BUCKET_NAMES[bucket] + " · Unit Test" : comp === "HA" ? BUCKET_NAMES[bucket] + " · Home Assignment" : BUCKET_NAMES[bucket];
      const e = (exams[bucket + "|" + comp] ??= { key: bucket + "|" + comp, label, papers: [], seq: (bucket === "MT" ? 2.5 : BUCKETS.indexOf(bucket)) * 10 + ["CT-1", "CT-2", "UT", "HA"].indexOf(comp), date: inPlan.map((p) => iso(p.exam_date)).filter(Boolean).sort().pop() || "",
        expected: high && bucket !== "MT" ? highSubjects(s.cls).length : new Set(inPlan.map((p) => normSubject(p.subject))).size });
      e.papers.push({ subject, scored, max, absent: m.absent === true });
    }
    return Object.values(exams).map((e: any) => {
      e.papers.sort((a: any, b: any) => SUBJECTS.indexOf(a.subject) - SUBJECTS.indexOf(b.subject));
      const scored = R2(e.papers.reduce((t: number, p: any) => t + p.scored, 0)), max = e.papers.reduce((t: number, p: any) => t + p.max, 0);
      return { key: e.key, label: e.label, date: e.date, seq: e.seq, papers: e.papers, scored, max, percent: max ? Math.round(scored / max * 100) : null, pending: Math.max(0, e.expected - e.papers.length) };
    }).sort((a, b) => b.seq - a.seq).map(({ seq: _s, ...e }) => e);
  }

  /* ---- progress report: only what the admin has released ---- */
  async function released(s: any): Promise<string[]> {
    const raw = S((await rows(from("system_settings", "key,value").eq("key", REPORT_SETTING), "settings"))[0]?.value);
    let v: any = {}; try { v = JSON.parse(raw || "{}") || {}; } catch { /* unreadable setting = nothing released */ }
    return BUCKETS.filter((b) => Array.isArray(v[b]) && v[b].some((c: any) => /^all$/i.test(S(c)) || clsCanon(c) === clsCanon(s.cls)));
  }
  async function report(s: any, bucketIn: any) {
    const open = await released(s), list = open.map((b) => ({ bucket: b, label: BUCKET_NAMES[b] })), bucket = S(bucketIn) || open[open.length - 1] || "";
    if (!open.includes(bucket)) { if (S(bucketIn)) throw new Error("This progress report is not available."); return { list, report: null }; }
    const sa = bucket.startsWith("SA"), high = isHigh(s.cls), src = bucket === "SA-1" ? ["FA-1", "FA-2"] : bucket === "SA-2" ? FA : [];
    const [mk, plan, att] = await Promise.all([marks(s, high ? [bucket, ...src] : [bucket]), high ? [] : plans(s), attendance(s)]);
    const M: Record<string, any> = {};
    for (const m of mk) { const k = [m.bucket, m.component, normSubject(m.subject)].join("|"); M[k] = better(M[k], m); }
    const cell = (b: string, c: string, sub: string, max?: number) => { const m = M[[b, c, sub].join("|")], has = entered(m); return { has, value: !has ? "" : m.absent ? "Ab" : N(m.scored), absent: !!m?.absent, ...(max ? { max } : {}) }; };
    const raw = (b: string, c: string, sub: string) => { const v = cell(b, c, sub).value; return typeof v === "number" ? v : 0; };
    const faTotal = (b: string, sub: string) => R2((raw(b, "CT-1", sub) + raw(b, "CT-2", sub)) / 2 + raw(b, "UT", sub) + raw(b, "HA", sub));
    // exactly the shape exams-api progressGetClassData gives for one student, so the page can use the school's own exam-calc.js
    const subjects: Record<string, any> = {}; let order: string[];
    if (!high) {
      const max: Record<string, number> = {}; for (const p of plan) if (bucketOf(p.exam_name) === bucket && N(p.max_marks) > 0) max[normSubject(p.subject)] = N(p.max_marks);
      order = sortBy(PRIMARY_SUBJECTS, Object.keys(max));
      for (const sub of order) { const c = cell(bucket, "DIRECT", sub, max[sub]); subjects[sub] = { max: max[sub], Direct: c, Tot: c, cells: { Direct: c, Tot: c } }; }
    } else {
      order = highSubjects(s.cls);
      for (const sub of order) {
        if (sa) { const Exam = cell(bucket, "SA", sub), int = R2(src.reduce((t, b) => t + faTotal(b, sub), 0) / (bucket === "SA-1" ? 5 : 10)); subjects[sub] = { Exam, Int: { has: true, value: int }, Tot: { has: Exam.has, value: Exam.has ? R2(raw(bucket, "SA", sub) + int) : "" } }; }
        else { const c: any = { CT1: cell(bucket, "CT-1", sub), CT2: cell(bucket, "CT-2", sub), UT: cell(bucket, "UT", sub), HA: cell(bucket, "HA", sub) }, has = c.CT1.has || c.CT2.has || c.UT.has || c.HA.has; subjects[sub] = { ...c, Tot: { has, value: has ? faTotal(bucket, sub) : "" } }; }
      }
    }
    let holistic: any[] = [];
    if (high) {
      const [par, hm] = await Promise.all([
        rows(from("holistic_parameters", "class,bucket,parameter,max_marks,sort_order").in("class", classVariants(s.cls)).eq("bucket", bucket).order("sort_order"), "co-curricular areas"),
        rows(from("holistic_marks", "class,bucket,parameter,scored,student_id").eq("student_id", s.student_id).in("class", classVariants(s.cls)).eq("bucket", bucket), "co-curricular marks")]);
      holistic = par.map((p) => { const m = hm.find((x) => x.parameter === p.parameter); return { parameter: S(p.parameter), scored: m && m.scored != null && S(m.scored) !== "" ? N(m.scored) : null, max: N(p.max_marks) || 10 }; });
    }
    return { list, report: { bucket, label: BUCKET_NAMES[bucket], className: clsCanon(s.cls), subjectOrder: order, student: { id: s.student_id, name: S(s.name), roll: s.roll, subjects, subjectOrder: order }, holistic, halve: sa && high ? await scienceHalved(s, bucket, src) : false, attendance: att.total } };
  }
  /* Physics and Biology papers of SA are halved when the class was marked out of 80. That is a fact about the class, so the class's
     science marks are looked at here; only yes / no leaves this function. */
  async function scienceHalved(s: any, bucket: string, src: string[]) {
    if (!highSubjects(s.cls).includes("Physics")) return false;
    const all = await rows(from("exam_marks", "student_id,bucket,component,subject,scored,absent").in("class", classVariants(s.cls)).in("bucket", [bucket, ...src]).in("subject", ["Physics", "Biology"]), "marks");
    const v: Record<string, number> = {}, keys = new Set<string>();
    for (const m of all) { keys.add(m.student_id + "|" + m.subject); if (!m.absent) v[[m.student_id, m.subject, m.bucket, m.component].join("|")] = N(m.scored); }
    return [...keys].some((k) => { const g = (b: string, c: string) => v[[k, b, c].join("|")] || 0; const int = src.reduce((t, b) => t + (g(b, "CT-1") + g(b, "CT-2")) / 2 + g(b, "UT") + g(b, "HA"), 0) / (bucket === "SA-1" ? 5 : 10); return g(bucket, "SA") > 40 || int > 10; });
  }

  /* ---- fees ---- */
  async function fees(s: any) {
    const [types, charges, pays, set, enr] = await Promise.all([
      rows(from("fee_types", "code,name,sort_order"), "fees"),
      rows(from("fee_charges", "student_id,academic_year,fee_type_code,amount").eq("student_id", s.student_id), "fees"),
      rows(from("fee_payments", "id,receipt_id,student_id,receipt_year,pay_date,mode,amount,void").eq("student_id", s.student_id).eq("void", false), "payments"),
      rows(from("fee_settings", "key,value").eq("key", "CurrentYear"), "fees"),
      rows(from("student_enrollments", "academic_year,class,student_uuid").eq("student_uuid", s.student_uuid), "classes")]);
    const allocs = pays.length ? await rows(from("fee_payment_allocations", "payment_id,academic_year,fee_type_code,amount").in("payment_id", pays.map((p) => p.id)), "payments") : [];
    const cur = S(set[0]?.value) || s.year, list = feeYears(types, charges, pays, allocs, cur);
    return { currentYear: cur, years: list.map((y) => ({ ...y, className: className(enr.find((e) => e.academic_year === y.year)?.class || ""), carriedTo: y.balance > 0.005 && list.some((n) => n.year === yearShift(y.year, 1)) ? yearShift(y.year, 1) : "" })) };
  }

  /* ---- diary: one month at a time, never beyond today ---- */
  async function diary(s: any, a: string, b: string) {
    const end = b > today() ? today() : b; if (a > end) return [];
    return (await rows(from("homework_entries", "entry_date,class,subject,homework").in("class", classVariants(s.cls)).gte("entry_date", a).lte("entry_date", end).order("entry_date"), "the diary"))
      .filter((r) => clsCanon(r.class) === clsCanon(s.cls) && S(r.homework)).map((r) => ({ date: iso(r.entry_date), subject: S(r.subject), text: S(r.homework) }))
      .sort((x, y) => x.date === y.date ? x.subject.localeCompare(y.subject) : x.date < y.date ? 1 : -1);
  }

  /* ---- timetable ---- */
  async function timetable(s: any) {
    const list = await rows(from("hw_timetable", "class,weekday,period_no,subject,teacher_name,is_activity").in("class", classVariants(s.cls)).order("period_no"), "the timetable");
    const times = isHigh(s.cls) ? HIGH_TIMES : PRIMARY_TIMES, days: Record<string, any[]> = {};
    for (const r of list) if (clsCanon(r.class) === clsCanon(s.cls) && S(r.subject)) (days[r.weekday] ??= []).push({ period: r.period_no, subject: S(r.subject), teacher: S(r.teacher_name), activity: !!r.is_activity, start: times[r.period_no - 1]?.[0] || "", end: times[r.period_no - 1]?.[1] || "" });
    for (const d of Object.values(days)) d.sort((a, b) => a.period - b.period);
    return days;
  }

  /* ---- home: one call ---- */
  async function home(s: any) {
    const t = today();
    const [att, plan, mk, fee, hw, tt, open] = await Promise.all([attendance(s), plans(s), marks(s), fees(s), diary(s, addDays(t, -7), t), timetable(s), released(s)]);
    const cur = fee.years.find((y) => y.current), up = upcomingOf(plan), results = resultsOf(s, plan, mk);
    const hs = await holidays(s, t, addDays(t, 45));
    return {
      profile: publicProfile(s), today: t, holiday: dow(t) === 0 ? { reason: "Sunday" } : holidayOn(hs, t),
      attendance: { today: att.days[t] || null, percent: att.total.percent, present: att.total.present, marked: att.total.marked },
      fee: { year: fee.currentYear, balance: cur?.balance || 0, charged: cur?.charged || 0, collected: cur?.collected || 0 },
      nextExam: up[0] || null, moreExams: up.length > 1 ? up.length - 1 : 0, latest: results[0] ? { label: results[0].label, scored: results[0].scored, max: results[0].max, percent: results[0].percent, pending: results[0].pending } : null,
      diary: hw.filter((h) => h.date === t), lastDiaryDate: hw[0]?.date || "", timetable: tt[dow(t)] || [], holidays: hs.filter((h) => h.to >= t).slice(0, 6), reports: open.length,
    };
  }

  const handlers: Record<string, (args: any[], s: any) => Promise<any>> = {
    spHome: (_a, s) => home(s),
    spAttendance: (_a, s) => attendance(s),
    spExams: async (_a, s) => { const [p, m, open] = await Promise.all([plans(s), marks(s), released(s)]); return { today: today(), upcoming: upcomingOf(p), results: resultsOf(s, p, m), reports: open.length }; },
    spReport: (a, s) => report(s, a[0]),
    spFees: (_a, s) => fees(s),
    spDiary: async (a, s) => { const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(S(a[0])) ? S(a[0]) : today().slice(0, 7); return { today: today(), month: m, start: startOf(s.year), entries: await diary(s, m + "-01", monthEnd(m)), holidays: await holidays(s, m + "-01", monthEnd(m)) }; },
    spTimetable: async (_a, s) => { const t = today(); return { today: t, days: await timetable(s), holidays: await holidays(s, t, addDays(t, 7)) }; },
    spHolidays: async (_a, s) => ({ today: today(), holidays: await holidays(s, startOf(s.year), startOf(yearShift(s.year, 1))) }),
  };
  /** The only entry point: everything except signing in needs a valid student token. */
  async function call(fn: string, args: any[], token: string) {
    if (fn === "spLogin") return login(args[0], args[1]);
    if (!Object.prototype.hasOwnProperty.call(handlers, fn)) throw new Error("Unknown function");
    return handlers[fn](args, await who(token));
  }
  return { call, functions: ["spLogin", ...Object.keys(handlers)] };
}
