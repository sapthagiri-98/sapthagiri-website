// Student / Parent portal. School records are only read; it saves only a parent's own message (app.parent_feedback) and the parent logins (app.parent_logins). Every answer is about the one student named inside the signed session token; no function accepts a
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

/* ---- signed session token: <mobile>.<expiry>.<password version>.<chosen student_uuid>.<signature> ---- */
const enc = new TextEncoder();
async function sign(secret: string, text: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };

const SIGN_IN_AGAIN = "Please sign in again.", BAD_LOGIN = "Mobile number or password is not correct.", TOO_MANY = "Too many attempts. Please wait 10 minutes and try again.", LOCKED = "Too many wrong tries. Please try again later, or ask the school office.";
const SESSION_DAYS = 7, MAX_TRIES = 8, TRY_WINDOW = 10 * 60000;
const FORCE_OWN_PASSWORD = false;   // true: a parent must choose their own password at the first sign-in after a new school password

/* ---- a parent's own password is kept only as a salted PBKDF2 hash: <rounds>:<salt>:<hash> ---- */
const ROUNDS = 100000, hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
async function pbkdf(pw: string, salt: string, iterations: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations }, key, 256)));
}
async function makeHash(pw: string) { const salt = hex(crypto.getRandomValues(new Uint8Array(16))); return ROUNDS + ":" + salt + ":" + await pbkdf(pw, salt, ROUNDS); }
async function matches(pw: string, stored: string) { const [n, salt, h] = S(stored).split(":"); return !!h && same(await pbkdf(pw, salt, Number(n)), h); }
function sixDigits() { const a = new Uint32Array(1); do crypto.getRandomValues(a); while (a[0] >= 4294800000); return String(100000 + a[0] % 900000); }

const KINDS = ["Complaint", "Suggestion", "Other"], MAX_TEXT = 2000, MAX_PER_DAY = 5;

export interface Options { secret: string; adminPassword?: string; now?: () => number }

export function createStudentService(rawDb: any, opt: Options) {
  const now = opt.now || (() => Date.now());
  const today = () => new Date(now() + 330 * 60000).toISOString().slice(0, 10);   // India date
  const from = (table: string, cols: string) => rawDb.from(table).select(cols);       // every read goes through here
  async function rows(q: any, what: string): Promise<any[]> { const { data, error } = await q; if (error) throw new Error("Unable to load " + what + ". Please try again."); return data || []; }

  const year = async () => S((await rows(from("academic_years", "year_code,is_current").eq("is_current", true), "the academic year"))[0]?.year_code) || "2026-27";
  const startOf = (y: string) => y.slice(0, 4) + "-06-01";

  const mobile = (v: any) => { const d = S(v).replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };
  const fatherKey = (s: any) => S(s.father_name).toLowerCase().replace(/[^\p{L}\p{M}]/gu, "");

  /* active student = active in Student Management AND studying (not left) this academic year. Without a number: all of them. */
  async function activeKids(phone = "") {
    const q = from("students", "student_uuid,student_id,admission_number,name,father_name,mother_name,phone1,is_active").eq("is_active", true);
    const [st, y] = await Promise.all([rows(phone ? q.in("phone1", [phone, "0" + phone, "91" + phone, "+91" + phone]) : q, "the student"), year()]);
    if (!st.length) return [];
    const e = from("student_enrollments", "student_uuid,class,academic_year,leaving_date,roll_number").eq("academic_year", y);
    const enr = new Map((await rows(phone ? e.in("student_uuid", st.map((s) => s.student_uuid)) : e, "the class")).filter((x) => !x.leaving_date && S(x.class)).map((x) => [x.student_uuid, x]));
    return st.filter((s) => enr.has(s.student_uuid)).map((s): any => { const x: any = enr.get(s.student_uuid); return { ...s, cls: S(x.class), roll: S(x.roll_number), year: y }; })
      .sort((a, b) => S(a.student_id) < S(b.student_id) ? -1 : 1);
  }
  const publicProfile = (s: any) => ({ id: s.student_id, name: S(s.name), className: className(s.cls), roll: s.roll, year: s.year, father: S(s.father_name), mother: S(s.mother_name), admissionNo: S(s.admission_number) });

  /* ---- wrong payroll passwords ---- */
  const tries = new Map<string, number[]>();
  /** Runs a check and counts the failures: 8 wrong answers for one key close it for 10 minutes. */
  async function guarded<T>(key: string, check: () => Promise<T | null>, wrong: string): Promise<T> {
    const recent = (tries.get(key) || []).filter((t) => now() - t < TRY_WINDOW);
    if (recent.length >= MAX_TRIES) throw new Error(TOO_MANY);
    const ok = await check();
    if (!ok) { if (tries.size > 5000) tries.clear(); tries.set(key, [...recent, now()]); throw new Error(wrong); }
    tries.delete(key); return ok;
  }

  /* ---- parent logins: the registered mobile number, one for every child with exactly that number ---- */
  const iso8 = (t: number) => new Date(t).toISOString(), at = (v: any) => v ? Date.parse(v) : 0;
  const weak = (p: string, phone: string) => p.includes(phone) || /^(.)\1+$/.test(p) || "01234567890".includes(p) || "09876543210".includes(p);
  /* the school's 6-digit passwords can be shown to the office again, so they are encrypted, not hashed; the key never reaches the database */
  let codeKey: Promise<CryptoKey> | null = null;
  const key = () => codeKey ??= crypto.subtle.digest("SHA-256", enc.encode(opt.secret + "|parent-codes")).then((d) => crypto.subtle.importKey("raw", d, "AES-GCM", false, ["encrypt", "decrypt"]));
  const bytes = (h: string) => new Uint8Array((h.match(/../g) || []).map((x) => parseInt(x, 16)));
  async function seal(phone: string, code: string) { const iv = crypto.getRandomValues(new Uint8Array(12)); return hex(iv) + ":" + hex(new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(phone) }, await key(), enc.encode(code)))); }
  async function open(phone: string, sealed: any) {
    if (!sealed) return "";
    try { const [iv, c] = S(sealed).split(":"); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(iv), additionalData: enc.encode(phone) }, await key(), bytes(c))); } catch { return ""; }
  }
  function newCode(phone: string) { let c = sixDigits(); while (weak(c, phone)) c = sixDigits(); return c; }
  const schoolPassword = async (phone: string, code: string) => ({ pass_hash: "", code_enc: await seal(phone, code), must_change: FORCE_OWN_PASSWORD, fails: 0, locked_until: null, changed_at: null, sent_at: null, sent_by: null });

  const LOGIN_COLS = "phone,pass_hash,code_enc,must_change,version,fails,locked_until,issued_at,issued_by,changed_at,last_login_at,sent_at,sent_by";
  /** Every mobile number of a current student has a login: missing ones get a 6-digit password here. Existing ones are never touched. */
  async function ensureLogins(kids?: any[]) {
    kids ||= await activeKids();
    const list = await rows(from("parent_logins", LOGIN_COLS), "logins"), have = new Set(list.map((a) => a.phone));
    const missing = [...new Set(kids.map((k) => mobile(k.phone1)))].filter((p) => p && !have.has(p));
    if (!missing.length) return { kids, list };
    const add = await Promise.all(missing.map(async (phone) => ({ phone, ...await schoolPassword(phone, newCode(phone)), version: 1, issued_at: iso8(now()), issued_by: "Automatic" })));
    const { error } = await rawDb.from("parent_logins").upsert(add, { onConflict: "phone", ignoreDuplicates: true });
    if (error) throw new Error("Could not create the passwords. Please try again.");
    return { kids, list: await rows(from("parent_logins", LOGIN_COLS), "logins") };
  }

  const account = async (phone: string) => (await rows(from("parent_logins", LOGIN_COLS).eq("phone", phone), "the login"))[0] || null;
  async function save(acct: any, patch: any) {   // only if nobody else changed this login in between
    const { data, error } = await rawDb.from("parent_logins").update(patch).eq("phone", acct.phone).eq("version", acct.version).eq("fails", acct.fails).select("phone");
    if (error || !data || !data.length) throw new Error("Please try again.");
    Object.assign(acct, patch);
  }
  /** Each try is counted in the database before the password is looked at, so many tries at once cannot slip through.
      The 8th wrong one closes the login for 10 minutes and every further wrong one for three times longer, up to 12 hours: six digits cannot be guessed that way. */
  async function tryPassword(acct: any, pw: string) {
    if (at(acct.locked_until) > now()) throw new Error(LOCKED);
    const n = (Number(acct.fails) || 0) + 1;
    await save(acct, { fails: n, locked_until: n >= MAX_TRIES ? iso8(now() + Math.min(TRY_WINDOW * 3 ** (n - MAX_TRIES), 12 * 3600000)) : null });
    if (!acct.code_enc) return matches(pw, acct.pass_hash);
    const code = await open(acct.phone, acct.code_enc); return !!code && same(pw, code);
  }
  async function session(acct: any, kids: any[], kid: any) {
    const body = [acct.phone, now() + SESSION_DAYS * 86400000, acct.version, kid.student_uuid].join(".");
    return { token: body + "." + await sign(opt.secret, body), mustChange: !!acct.must_change, ownPassword: !acct.code_enc, children: kids.length, profile: publicProfile(kid) };
  }
  let checkedAt = 0;
  async function login(phoneIn: any, pwIn: any) {
    const phone = mobile(S(phoneIn).slice(0, 20)), pw = S(pwIn).slice(0, 100);
    if (!opt.secret) throw new Error("Student sign-in is not enabled yet.");
    if (!phone || !pw) throw new Error(BAD_LOGIN);
    const acct = await account(phone);
    if (!acct) {
      if (now() - checkedAt > TRY_WINDOW) { checkedAt = now(); await ensureLogins(); }   // a new admission gets its password even before the office opens Parent Logins
      throw new Error(BAD_LOGIN);
    }
    if (!await tryPassword(acct, pw)) throw new Error(BAD_LOGIN);
    const kids = await activeKids(phone);
    if (!kids.length) throw new Error(BAD_LOGIN);
    await save(acct, { fails: 0, locked_until: null, last_login_at: iso8(now()) });
    return session(acct, kids, kids[0]);
  }
  async function who(token: any) {
    const p = S(token).split("."), sig = p.pop() || "";
    if (p.length !== 4 || !opt.secret || !same(sig, await sign(opt.secret, p.join("."))) || !(Number(p[1]) > now())) throw new Error(SIGN_IN_AGAIN);
    const [acct, kids] = await Promise.all([account(p[0]), activeKids(p[0])]), kid = kids.find((k) => k.student_uuid === p[3]);
    if (!acct || String(acct.version) !== p[2] || !kid) throw new Error(SIGN_IN_AGAIN);
    return { acct, kids, kid };
  }
  function checkNew(next: string, phone: string) {
    if (next.length < 6 || next.length > 64) throw new Error("Please choose a password of at least 6 letters or numbers.");
    if (weak(next, phone)) throw new Error("That password is too easy to guess. Please choose another one.");
  }
  async function setPassword(me: any, nextIn: any, currentIn: any) {
    const { acct, kids, kid } = me, next = S(nextIn); checkNew(next, acct.phone);
    if (!acct.code_enc && !await tryPassword(acct, S(currentIn).slice(0, 100))) throw new Error("Your present password is not correct.");
    if (acct.code_enc && same(next, await open(acct.phone, acct.code_enc))) throw new Error("Please choose a password different from the present one.");
    await save(acct, { pass_hash: await makeHash(next), code_enc: null, must_change: false, version: acct.version + 1, fails: 0, locked_until: null, changed_at: iso8(now()) });
    return session(acct, kids, kid);   // the new version signs out every other phone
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
    const [att, plan, mk, fee, hw, tt] = await Promise.all([attendance(s), plans(s), marks(s), fees(s), diary(s, addDays(t, -7), t), timetable(s)]);
    const cur = fee.years.find((y) => y.current), up = upcomingOf(plan), results = resultsOf(s, plan, mk);
    const hs = await holidays(s, t, addDays(t, 45));
    return {
      profile: publicProfile(s), today: t, holiday: dow(t) === 0 ? { reason: "Sunday" } : holidayOn(hs, t),
      attendance: { today: att.days[t] || null, percent: att.total.percent, present: att.total.present, marked: att.total.marked },
      fee: { year: fee.currentYear, balance: cur?.balance || 0, charged: cur?.charged || 0, collected: cur?.collected || 0 },
      nextExam: up[0] || null, moreExams: up.length > 1 ? up.length - 1 : 0, latest: results[0] ? { label: results[0].label, scored: results[0].scored, max: results[0].max, percent: results[0].percent, pending: results[0].pending, papers: results[0].papers.map((p: any) => ({ subject: p.subject, scored: p.scored, max: p.max, absent: p.absent })) } : null,
      diary: hw.filter((h) => h.date === t), lastDiaryDate: hw[0]?.date || "", timetable: tt[dow(t)] || [], holidays: hs.filter((h) => h.to >= t).slice(0, 6),
    };
  }

  /* ---- private message from the parent to the management. Old messages are never shown in the student portal: a teacher who knows
     the father's number could otherwise sign in and read them. ---- */
  async function sendFeedback(s: any, kindIn: any, textIn: any) {
    const kind = S(kindIn), message = S(textIn);
    if (!KINDS.includes(kind)) throw new Error("Please choose complaint, suggestion or other.");
    if (!message) throw new Error("Please write your message.");
    if (message.length > MAX_TEXT) throw new Error("Please keep the message within " + MAX_TEXT + " letters.");
    const dayStart = new Date(Date.parse(today() + "T00:00:00Z") - 330 * 60000).toISOString();
    if ((await rows(from("parent_feedback", "id,student_uuid,created_at").eq("student_uuid", s.student_uuid).gte("created_at", dayStart), "messages")).length >= MAX_PER_DAY) throw new Error("You have already sent " + MAX_PER_DAY + " messages today. Please send the next one tomorrow.");
    const { error } = await rawDb.from("parent_feedback").insert({ student_uuid: s.student_uuid, class: className(s.cls), kind, message });
    if (error) throw new Error("Your message could not be sent. Please try again.");
    return { sent: true };
  }
  /* The management side: a Management login AND the payroll password, checked on every call. */
  const adminHandlers: Record<string, (args: any[], admin: any) => Promise<any>> = {
    async pfList() {
      const list = await rows(from("parent_feedback", "id,student_uuid,class,kind,message,created_at,read_at,read_by").order("created_at", { ascending: false }).limit(500), "messages");
      const ids = [...new Set(list.map((f) => f.student_uuid))], st: any[] = [];
      for (let i = 0; i < ids.length; i += 100) st.push(...await rows(from("students", "student_uuid,student_id,name,father_name,phone1").in("student_uuid", ids.slice(i, i + 100)), "students"));
      const by = new Map(st.map((x) => [x.student_uuid, x]));
      return list.map((f) => { const x: any = by.get(f.student_uuid) || {}; return { id: f.id, kind: f.kind, message: f.message, at: f.created_at, readAt: f.read_at || null, readBy: S(f.read_by), className: f.class, student: S(x.name), studentId: S(x.student_id), father: S(x.father_name), phone: S(x.phone1) }; });
    },
    async pfMarkRead(a, admin) {
      const { error } = await rawDb.from("parent_feedback").update({ read_at: new Date(now()).toISOString(), read_by: S(admin.name) }).eq("id", Number(a[0]));
      if (error) throw new Error("Could not save. Please try again.");
      return { ok: true };
    },
  };
  /* The office side of the logins: Management with Student Management. A school password can be shown and changed; one chosen by a parent can only be replaced. */
  const loginHandlers: Record<string, (args: any[], admin: any) => Promise<any>> = {
    async plList() {
      const { kids, list } = await ensureLogins(), by = new Map(list.map((a) => [a.phone, a])), groups = new Map<string, any[]>(), noPhone: any[] = [];
      const show = (k: any) => ({ name: S(k.name), className: className(k.cls), studentId: S(k.student_id), father: S(k.father_name) });
      for (const k of kids) { const p = mobile(k.phone1); if (!p) noPhone.push(show(k)); else groups.set(p, [...(groups.get(p) || []), k]); }
      return { noPhone, families: await Promise.all([...groups].map(async ([phone, ks]) => { const a: any = by.get(phone) || {}; return { phone, children: ks.map(show), fathersDiffer: new Set(ks.map(fatherKey)).size > 1,
        code: await open(phone, a.code_enc), own: !a.code_enc, locked: at(a.locked_until) > now(), changedAt: a.changed_at || null, lastLogin: a.last_login_at || null, sentAt: a.sent_at || null, sentBy: S(a.sent_by) }; })) };
    },
    async plSet(a, admin) {
      const phone = mobile(a[0]), acct = phone ? await account(phone) : null; if (!acct) throw new Error("No login has this mobile number.");
      const code = S(a[1]) || newCode(phone); checkNew(code, phone);
      await save(acct, { ...await schoolPassword(phone, code), version: acct.version + 1, issued_at: iso8(now()), issued_by: S(admin.name) });
      return { phone, code };
    },
    async plUnlock(a) { const acct = await account(mobile(a[0])); if (!acct) throw new Error("No login has this mobile number."); await save(acct, { fails: 0, locked_until: null }); return { ok: true }; },
    async plSent(a, admin) { const acct = await account(mobile(a[0])); if (!acct) throw new Error("No login has this mobile number."); await save(acct, { sent_at: iso8(now()), sent_by: S(admin.name) }); return { ok: true }; },
  };
  async function adminCall(fn: string, args: any[], admin: any) {
    const has = (o: any) => Object.prototype.hasOwnProperty.call(o, fn);
    if (!has(adminHandlers) && !has(loginHandlers)) throw new Error("Unknown function");
    if (!admin || admin.is_active === false) throw new Error("Not signed in or session expired.");
    if (S(admin.role) !== "Management") throw new Error("Management only.");
    if (has(loginHandlers)) {
      if (admin.permissions?.["Student Management"] === false) throw new Error("You do not have access to Student Management.");
      return loginHandlers[fn](args, admin);
    }
    const expected = S(opt.adminPassword); if (!expected) throw new Error("Payroll module password has not been configured.");
    await guarded("admin:" + S(admin.name), async () => same(S(args[0]), expected) || null, "Incorrect payroll password.");
    return adminHandlers[fn](args.slice(1), admin);
  }

  const handlers: Record<string, (args: any[], s: any) => Promise<any>> = {
    spHome: (_a, s) => home(s),
    spAttendance: (_a, s) => attendance(s),
    spExams: async (_a, s) => { const [p, m] = await Promise.all([plans(s), marks(s)]); return { today: today(), upcoming: upcomingOf(p), results: resultsOf(s, p, m) }; },
    spFees: (_a, s) => fees(s),
    spDiary: async (a, s) => { const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(S(a[0])) ? S(a[0]) : today().slice(0, 7); return { today: today(), month: m, start: startOf(s.year), entries: await diary(s, m + "-01", monthEnd(m)), holidays: await holidays(s, m + "-01", monthEnd(m)) }; },
    spTimetable: async (_a, s) => { const t = today(); return { today: t, days: await timetable(s), holidays: await holidays(s, t, addDays(t, 7)) }; },
    spHolidays: async (_a, s) => ({ today: today(), holidays: await holidays(s, startOf(s.year), startOf(yearShift(s.year, 1))) }),
    spSendFeedback: (a, s) => sendFeedback(s, a[0], a[1]),
  };
  /** The only entry point: everything except signing in needs a valid student token. */
  async function call(fn: string, args: any[], token: string) {
    if (fn === "spLogin") return login(args[0], args[1]);
    const own = Object.prototype.hasOwnProperty.call(handlers, fn);
    if (!own && fn !== "spSetPassword" && fn !== "spSwitch") throw new Error("Unknown function");
    const me = await who(token);
    if (fn === "spSetPassword") return setPassword(me, args[0], args[1]);
    if (me.acct.must_change) throw new Error("Please choose your own password first.");
    if (fn === "spSwitch") {   // only among the children of this login
      const kid = me.kids.find((k) => S(k.student_id) === S(args[0])); if (!kid) throw new Error("This student is not part of your login.");
      return session(me.acct, me.kids, kid);
    }
    const out = await handlers[fn](args, me.kid);
    return fn === "spHome" ? { ...out, family: me.kids.map((k) => ({ id: S(k.student_id), name: S(k.name), className: className(k.cls) })) } : out;
  }
  return { call, adminCall, functions: ["spLogin", "spSetPassword", "spSwitch", ...Object.keys(handlers)], adminFunctions: [...Object.keys(adminHandlers), ...Object.keys(loginHandlers)] };
}
