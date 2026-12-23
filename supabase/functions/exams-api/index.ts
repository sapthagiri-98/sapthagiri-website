// =============================================================================
// Supabase Edge Function: exams-api  (v3.0 — unified pattern + admin locks)
// -----------------------------------------------------------------------------
// ONE module. Exam pattern (as confirmed):
//   FA-1  -> CT-1, CT-2, UT, HA          (Class Tests 1-2)
//   FA-2  -> CT-3, CT-4, UT, HA          (Class Tests 3-4)
//   SA-1  -> internal (20) = avg(FA-1,FA-2 totals) scaled to 20  + SA exam (80)
//   FA-3  -> CT-5, CT-6, UT, HA          (Class Tests 5-6)
//   FA-4  -> CT-7, CT-8, UT, HA          (Class Tests 7-8)
//   SA-2  -> internal (20) = avg(FA-1..FA-4 totals) scaled to 20 + SA exam (80)
// Every FA bucket: CT-1 (20) + CT-2 (20) + UT (25) + HA (5) -> bucket total 50
// (CT-1/CT-2 average, so bucket max = 20 + 25 + 5 = 50). Component *keys*
// stay CT-1/CT-2/UT/HA in the DB (so storage + saving is identical across
// buckets) — only the human-facing LABEL changes per bucket ("Class Test 3"
// instead of "Class Test 1") so teachers/admins see the correct running
// number across the year.
//
// LOCKS: one lock per (class, bucket) — locking a bucket blocks BOTH academic
// AND holistic marks entry for that class+bucket for teachers. Management can
// always edit regardless of lock. New: locksGetMatrix / locksSetBucket power
// a dedicated admin "Locks" screen (class x bucket grid).
//
// Deploy: Edge Functions -> exams-api -> Via Editor -> paste ALL of this ->
// Deploy. Function must be named exactly "exams-api" (config.js routes to it).
// =============================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false }, db: { schema: "app" } }
);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-session-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "7200", // the browser may reuse its permission check for 2 hours instead of asking before every call
  "Content-Type": "application/json",
};
const okJson = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { headers: CORS });
const errJson = (e: string) => new Response(JSON.stringify({ ok: false, error: e }), { headers: CORS });

const S = (v: any) => (v == null ? "" : String(v)).trim();
const N = (v: any) => { const n = Number(v); return isFinite(n) ? n : 0; };
const today = () => new Date().toISOString().slice(0, 10);

/* ---------------------------------------------------------------------------
   paginated table reads
   Supabase/PostgREST commonly caps one response at 1,000 rows. Reports combine
   multiple subjects and assessment buckets, so a single select() can silently
   omit later rows (including all SA exam marks). Every page is fetched in a
   stable, unique order before calculations are performed.
   ------------------------------------------------------------------------ */
async function fetchAllRows(
  table: string,
  columns: string,
  buildQuery: (query: any) => any,
  orderColumns: string[] = []
): Promise<any[]> {
  const PAGE_SIZE = 1000;
  const all: any[] = [];
  let from = 0;

  for (;;) {
    let query: any = db.from(table).select(columns);
    query = buildQuery(query);
    for (const column of orderColumns) {
      query = query.order(column, { ascending: true });
    }

    const { data, error } = await query.range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Unable to load ${table}: ${error.message}`);

    const page = data || [];
    all.push(...page);
    if (page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return all;
}

/* ---------------------------------------------------------------------------
   class / grade helpers
   ------------------------------------------------------------------------ */
function clsCanon(c: any) {
  const s = S(c).toUpperCase().replace("GRADE", "").replace("CLASS", "").trim();
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}
function classVariants(c: any): string[] {
  const canon = clsCanon(c);
  const set = new Set<string>([canon, S(c)]);
  const n = parseInt(canon.replace(/\D/g, ""), 10);
  if (!isNaN(n) && /^\d+(?:st|nd|rd|th)?$/i.test(canon)) {
    set.add(String(n)); set.add(n + ".0"); set.add("Grade " + n); set.add("Grade-" + n);
    set.add("Grade" + n); set.add("Class " + n); set.add(("0" + n).slice(-2));
    // Also match ordinal class labels used by some syllabus imports: 7th, 8th, 9th.
    const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as any)[n % 10] || "th";
    const ordinal = String(n) + suffix;
    set.add(ordinal); set.add("Grade " + ordinal); set.add("Grade-" + ordinal); set.add("Grade" + ordinal);
    set.add("Class " + ordinal); set.add("Class-" + ordinal); set.add("Class" + ordinal);
  } else if (canon) {
    set.add(canon); set.add(canon.charAt(0) + canon.slice(1).toLowerCase());
  }
  return [...set].filter(Boolean);
}
const GRADE_ORDER: Record<string, number> = { NURSERY: 1, LKG: 2, UKG: 3 };
function gw(n: any) {
  const k = clsCanon(n).toUpperCase();
  if (GRADE_ORDER[k] !== undefined) return GRADE_ORDER[k];
  const m = k.match(/\d+/);
  return m ? 100 + parseInt(m[0], 10) : 999;
}
const isHS = (c: string) => gw(c) >= 106 && gw(c) <= 115;
const isSA = (b: string) => S(b).toUpperCase().startsWith("SA");
const PRIMARY_CLASSES = new Set(["NURSERY", "LKG", "UKG", "1", "2", "3", "4", "5"]);
const isPrimaryClass = (c: string) => PRIMARY_CLASSES.has(clsCanon(c).toUpperCase());
const PRIMARY_BUCKET_NAMES: Record<string, string> = {
  "FA-1": "Formative Assessment 1",
  "FA-2": "Formative Assessment 2",
  "FA-3": "Formative Assessment 3",
  "FA-4": "Formative Assessment 4",
  "SA-1": "Summative Assessment 1",
  "SA-2": "Summative Assessment 2",
};
function primaryExamNameForBucket(bucket: string): string {
  return PRIMARY_BUCKET_NAMES[S(bucket).toUpperCase()] || "";
}
function bucketForExamName(name: any): string {
  const raw = S(name).toUpperCase().replace(/\s+/g, " ").replace(/-/g, " ").trim();
  if (/^(FA|FORMATIVE ASSESSMENT)\s*1\b/.test(raw)) return "FA-1";
  if (/^(FA|FORMATIVE ASSESSMENT)\s*2\b/.test(raw)) return "FA-2";
  if (/^(SA|SUMMATIVE ASSESSMENT)\s*1\b/.test(raw)) return "SA-1";
  if (/^(FA|FORMATIVE ASSESSMENT)\s*3\b/.test(raw)) return "FA-3";
  if (/^(FA|FORMATIVE ASSESSMENT)\s*4\b/.test(raw)) return "FA-4";
  if (/^(SA|SUMMATIVE ASSESSMENT)\s*2\b/.test(raw)) return "SA-2";
  if (/^(CLASS TEST|CT)\s*[12]\b/.test(raw) || /^UNIT TEST\s*1\b|^UT\s*1\b/.test(raw)) return "FA-1";
  if (/^(CLASS TEST|CT)\s*[34]\b/.test(raw) || /^UNIT TEST\s*2\b|^UT\s*2\b/.test(raw)) return "FA-2";
  if (/^(CLASS TEST|CT)\s*[56]\b/.test(raw) || /^UNIT TEST\s*3\b|^UT\s*3\b/.test(raw)) return "FA-3";
  if (/^(CLASS TEST|CT)\s*[78]\b/.test(raw) || /^UNIT TEST\s*4\b|^UT\s*4\b/.test(raw)) return "FA-4";
  return "";
}
const PRIMARY_SUBJECT_ORDER = ["Telugu", "Hindi", "English", "Maths", "EVS", "Colouring", "GK", "CS", "Problem Solving"];
function sortPrimarySubjects(list: string[]) {
  return [...new Set(list)].sort((a, b) => {
    const ai = PRIMARY_SUBJECT_ORDER.indexOf(a), bi = PRIMARY_SUBJECT_ORDER.indexOf(b);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.localeCompare(b);
  });
}

/* ---------------------------------------------------------------------------
   exam pattern: buckets + components (with per-bucket CT numbering)
   ------------------------------------------------------------------------ */
const BUCKET_SEQ = ["FA-1", "FA-2", "SA-1", "FA-3", "FA-4", "SA-2"];
const FA_BUCKETS = ["FA-1", "FA-2", "FA-3", "FA-4"]; // order drives CT numbering
const SA_MAX = 80;
const INTERNAL_MAX = 20;

function faComponentDefs(bucket: string) {
  const idx = FA_BUCKETS.indexOf(bucket);      // 0..3, or -1
  const base = idx >= 0 ? idx * 2 + 1 : 1;      // FA-1->1, FA-2->3, FA-3->5, FA-4->7
  return [
    { key: "CT-1", label: `Class Test ${base}`, max: 20 },
    { key: "CT-2", label: `Class Test ${base + 1}`, max: 20 },
    { key: "UT", label: "Unit Test", max: 25 },
    { key: "HA", label: "Home Assignment", max: 5 },
  ];
}
function compMax(bucket: string, comp: string): number {
  if (isSA(bucket) && comp === "SA") return SA_MAX;
  const c = faComponentDefs(bucket).find((x) => x.key === comp);
  return c ? c.max : 0;
}
function compLabel(bucket: string, comp: string): string {
  if (comp === "SA") return `Summative Exam (${SA_MAX})`;
  const c = faComponentDefs(bucket).find((x) => x.key === comp);
  return c ? `${c.label} (${c.max})` : comp;
}
const FA_BUCKET_MAX = 50; // (CT-1+CT-2)/2 [max 20] + UT [25] + HA [5]

/* ---------------------------------------------------------------------------
   MID TERM — a standalone examination (bucket "MT", component "MT") for the
   high-school classes. Marks are entered per subject out of the maximum that
   is scheduled in exam_plan; it is not part of the FA/SA calculation.
   ------------------------------------------------------------------------ */
const MT_BUCKET = "MT";
const isMidTermName = (n: any) => /^MID[\s.\-]*TERM/i.test(S(n).trim());
async function mtPlanRows(cls: string) {
  const c = clsCanon(cls);
  const { data, error } = await db.from("exam_plan").select("class, exam_name, subject, exam_date, max_marks").in("class", classVariants(c));
  if (error) throw new Error(`Unable to load Mid Term schedule: ${error.message}`);
  return (data || []).filter((r: any) => clsCanon(r.class) === c && isMidTermName(r.exam_name));
}
async function mtSubjectMaxes(cls: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const r of await mtPlanRows(cls)) {
    const max = Number(r.max_marks);
    if (Number.isFinite(max) && max > 0) out[normSubject(S(r.subject))] = max;
  }
  return out;
}

/* ---------------------------------------------------------------------------
   subjects
   ------------------------------------------------------------------------ */
const NON_EXAM_SUBJECTS = new Set([
  "SPORTS", "VEDIC MATHS", "EEL", "EE", "GAMES", "KARATE", "ART ZONE", "DANCE",
  "STORIES", "RHYMES", "SPOKEN ENGLISH", "PS", "ABACUS", "CS", "COMPUTER SCIENCE",
]);
function normSubject(s: string) {
  const t = S(s);
  if (/^math/i.test(t)) return "Maths";
  if (/^social/i.test(t)) return "Social";
  if (/^(science|general\s*science)$/i.test(t)) return "Science";
  return t;
}
const SUBJECT_ORDER = ["Telugu", "Hindi", "English", "Maths", "Physics", "Biology", "Science", "Social"];
function subjIdx(s: string) { const i = SUBJECT_ORDER.indexOf(s); return i < 0 ? 99 : i; }
function sortSubjects(list: string[]) { return [...new Set(list)].sort((a, b) => subjIdx(a) - subjIdx(b) || a.localeCompare(b)); }
function defaultSubjects(cls: string) {
  const n = gw(cls);
  if (n === 106 || n === 107) return ["Telugu", "Hindi", "English", "Maths", "Science", "Social"];
  if (n >= 108 && n <= 115) return ["Telugu", "Hindi", "English", "Maths", "Physics", "Biology", "Social"];
  return [];
}

/* ---------------------------------------------------------------------------
   current academic year
   ------------------------------------------------------------------------ */
let curYear: string | null = null;
async function currentYear(): Promise<string> {
  if (curYear) return curYear;
  const { data: s } = await db.from("system_settings").select("value").eq("key", "CurrentYear").maybeSingle();
  if (s?.value) return (curYear = S(s.value));
  const { data: y } = await db.from("academic_years").select("year_code").eq("is_current", true).maybeSingle();
  return (curYear = S(y?.year_code) || "2026-27");
}

/* ---------------------------------------------------------------------------
   ROSTER — Student Management is the ONLY student/roll source.
   ----------------------------------------------------------------------------
   Student identity:
     app.students.student_uuid / student_id / name

   Academic-year roster:
     app.student_enrollments.student_uuid / class / academic_year /
     roll_number / leaving_date

   IMPORTANT:
   exam_marks and holistic_marks are MARK DATA ONLY.
   Their legacy student_name / roll columns are deliberately NOT used to
   construct the roster and are NOT used as a fallback.

   Single point of truth:
     Student Management -> students + student_enrollments -> Exams
   ------------------------------------------------------------------------ */
async function roster(cls: string) {
  const c = clsCanon(cls);
  const yr = await currentYear();

  const { data: enr, error: enrError } = await db.from("student_enrollments")
    .select("student_uuid, class, roll_number, academic_year, leaving_date")
    .in("class", classVariants(c))
    .eq("academic_year", yr)
    .is("leaving_date", null);

  if (enrError) {
    throw new Error(`Unable to load Student Management roster: ${enrError.message}`);
  }

  const uuids = [...new Set(
    (enr || []).map((e: any) => S(e.student_uuid)).filter(Boolean)
  )];

  if (!uuids.length) return [];

  const { data: studs, error: studError } = await db.from("students")
    .select("student_uuid, student_id, name")
    .in("student_uuid", uuids);

  if (studError) {
    throw new Error(`Unable to load students from Student Management: ${studError.message}`);
  }

  const byUuid: Record<string, any> = {};
  for (const s of studs || []) byUuid[s.student_uuid] = s;

  const out: any[] = [];

  for (const e of enr || []) {
    const s = byUuid[e.student_uuid];
    if (!s) continue;

    const id = S(s.student_id);
    if (!id) continue;

    out.push({
      id,
      uuid: S(e.student_uuid),
      name: S(s.name),
      roll: e.roll_number == null ? 0 : N(e.roll_number),
    });
  }

  return out.sort(
    (a: any, b: any) =>
      (a.roll - b.roll) || a.name.localeCompare(b.name)
  );
}

async function subjectsForClass(cls: string) {
  const c = clsCanon(cls);
  const n = gw(c);

  // Primary-school assessment subjects are defined by the scheduled exam
  // rows, not by every timetable subject. This intentionally includes CS,
  // GK, Problem Solving and Colouring while excluding Abacus/EEL/activities.
  if (isPrimaryClass(c)) {
    const { data, error } = await db.from("exam_plan")
      .select("subject, class")
      .in("class", classVariants(c));
    if (error) throw new Error(`Unable to load primary examination subjects: ${error.message}`);
    return sortPrimarySubjects((data || [])
      .filter((r: any) => clsCanon(r.class) === c)
      .map((r: any) => normSubject(S(r.subject)))
      .filter(Boolean));
  }

  // Grades 6-10 have a fixed academic subject structure.
  // Do NOT derive these subjects from the timetable because a missing
  // timetable entry must not remove a valid academic subject.
  if (n >= 106 && n <= 115) {
    return defaultSubjects(c);
  }

  // For other classes, retain the existing timetable-driven behaviour.
  const { data: tt } = await db
    .from("hw_timetable")
    .select("class, subject, is_activity")
    .in("class", classVariants(c));

  const set = new Set<string>();

  for (const r of tt || []) {
    if (r.is_activity) continue;

    const raw = S(r.subject);
    if (!raw || NON_EXAM_SUBJECTS.has(raw.toUpperCase())) continue;

    set.add(normSubject(raw));
  }

  if (set.size) return sortSubjects([...set]);

  const { data: m } = await db
    .from("exam_marks")
    .select("subject")
    .in("class", classVariants(c));

  for (const r of m || []) {
    if (r.subject) set.add(normSubject(S(r.subject)));
  }

  if (set.size) return sortSubjects([...set]);

  return defaultSubjects(c);
}

/* ---------------------------------------------------------------------------
   LOCKS — one row per (class, bucket). Locking blocks teacher edits to BOTH
   academic and holistic marks for that class+bucket.
   ------------------------------------------------------------------------ */
async function lockState(cls: string, bucket: string) {
  const { data } = await db.from("exam_locks").select("locked").in("class", classVariants(cls)).eq("bucket", bucket).maybeSingle();
  return !!data?.locked;
}
async function setLock(cls: string, bucket: string, locked: boolean, user: string) {
  const { error } = await db.from("exam_locks").upsert(
    { class: clsCanon(cls), bucket, locked, locked_by: user, locked_at: new Date().toISOString() },
    { onConflict: "class,bucket" }
  );
  if (error) throw new Error(error.message);
  return { success: true, locked };
}
async function getLockState(cls: string, bucket: string) {
  const locked = await lockState(cls, bucket);
  return { locked, manualLocked: locked, dateLocked: false };
}
async function hsClasses() {
  const set = new Set<string>();
  const lists = await Promise.all(["exam_marks", "exam_plan", "hw_timetable", "holistic_parameters"].map((t) => db.from(t).select("class")));
  for (const { data } of lists) for (const r of data || []) { const c = clsCanon(r.class); if (isHS(c)) set.add(c); }
  return [...set].sort((a, b) => gw(a) - gw(b));
}
async function marksGetAcademicClasses() {
  const [hs, { data, error }] = await Promise.all([hsClasses(), db.from("exam_plan").select("class")]);
  const set = new Set<string>(hs);
  if (error) throw new Error(`Unable to load examination classes: ${error.message}`);
  for (const row of data || []) {
    const c = clsCanon(row.class);
    if (isPrimaryClass(c) || isHS(c)) set.add(c);
  }
  return [...set].sort((a, b) => gw(a) - gw(b));
}
async function locksGetMatrix() {
  // Use the same authoritative class list as marks entry so the lock matrix
  // covers Nursery–Grade 5 as well as Grades 6–10.
  const [classes, { data, error }] = await Promise.all([marksGetAcademicClasses(), db.from("exam_locks").select("*")]);
  if (error) throw new Error(`Unable to load examination locks: ${error.message}`);
  const map: Record<string, boolean> = {};
  for (const r of data || []) map[clsCanon(r.class) + "|" + r.bucket] = !!r.locked;
  return {
    buckets: BUCKET_SEQ,
    rows: classes.map((c) => ({ class: c, locks: Object.fromEntries(BUCKET_SEQ.map((b) => [b, !!map[c + "|" + b]])) })),
  };
}

/* ---------------------------------------------------------------------------
   ADMIN — exam/assessment picker + class-wide marks grid
   ------------------------------------------------------------------------ */
async function primaryPlanRowsForBucket(cls: string, bucket: string) {
  const c = clsCanon(cls);
  const examName = primaryExamNameForBucket(bucket);
  if (!isPrimaryClass(c) || !examName) return [];
  const { data, error } = await db.from("exam_plan")
    .select("class, exam_name, subject, exam_date, max_marks")
    .in("class", classVariants(c))
    .eq("exam_name", examName);
  if (error) throw new Error(`Unable to load ${examName} schedule for ${c}: ${error.message}`);
  return (data || []).filter((r: any) => clsCanon(r.class) === c);
}

async function primarySubjectMax(cls: string, bucket: string, subject: string): Promise<number> {
  const c = clsCanon(cls), subj = S(subject);
  const rows = await primaryPlanRowsForBucket(c, bucket);
  const row = rows.find((r: any) => S(r.subject) === subj);
  if (!row) throw new Error(`No scheduled subject row found for ${c} · ${primaryExamNameForBucket(bucket)} · ${subj}.`);
  const max = Number(row.max_marks);
  if (!Number.isFinite(max) || max <= 0) {
    throw new Error(`Maximum marks are not configured for ${c} · ${primaryExamNameForBucket(bucket)} · ${subj}.`);
  }
  return max;
}

async function marksGetAdminExamOptions(cls: string) {
  const c = clsCanon(cls);
  const buckets = new Set<string>();
  const pairs = new Set<string>();
  const variants = classVariants(c);

  // Primary classes use one direct component per assessment. Keep this path
  // separate from the FA component/SA internal-mark structure used in 6-10.
  if (isPrimaryClass(c)) {
    const { data, error } = await db.from("exam_plan")
      .select("class, exam_name, subject, max_marks")
      .in("class", variants);
    if (error) throw new Error(`Unable to load primary examination options: ${error.message}`);
    const byBucket: Record<string, { rows: any[]; max: number }> = {};
    for (const row of data || []) {
      if (clsCanon(row.class) !== c) continue;
      const bucket = bucketForExamName(row.exam_name);
      if (!BUCKET_SEQ.includes(bucket)) continue;
      const slot = (byBucket[bucket] ??= { rows: [], max: 0 });
      slot.rows.push(row);
      slot.max += N(row.max_marks);
    }
    return await Promise.all(BUCKET_SEQ.filter((b) => byBucket[b]?.rows.length).map(async (bucket) => ({
      label: `${primaryExamNameForBucket(bucket)} · All subjects (${byBucket[bucket].max} marks)`,
      bucket,
      bucketLabel: primaryExamNameForBucket(bucket),
      component: "DIRECT",
      examName: primaryExamNameForBucket(bucket),
      isPrimary: true,
      max: byBucket[bucket].max,
      locked: await lockState(c, bucket),
    })));
  }

  // Marks data may contain buckets from earlier/manual entry.
  // Keep supporting those records, but do not depend on them for
  // displaying an assessment that has only been scheduled in exam_plan.
  const { data: markRows, error: markError } = await db
    .from("exam_marks")
    .select("bucket, component")
    .in("class", variants);
  if (markError) throw new Error(`Unable to load exam marks: ${markError.message}`);

  for (const r of markRows || []) {
    const bucket = S(r.bucket);
    const component = S(r.component);
    if (!bucket) continue;
    buckets.add(bucket);
    if (component) pairs.add(bucket + "|" + component);
  }

  // Scheduled exams are the source of truth for which assessments exist.
  // This is important for a newly scheduled SA-1: exam_plan has the rows,
  // but exam_marks is still empty until marks are actually entered.
  const { data: plans, error: planError } = await db
    .from("exam_plan")
    .select("exam_name, class, subject, exam_date")
    .in("class", variants);
  if (planError) throw new Error(`Unable to load scheduled exams: ${planError.message}`);

  for (const r of plans || []) {
    if (clsCanon(r.class) !== c) continue;

    const rawName = S(r.exam_name);
    const upper = rawName.toUpperCase().replace(/\s+/g, " ").replace(/-/g, " ").trim();
    let bucket = "";

    if (/^(FA|FORMATIVE ASSESSMENT)\s*1\b/.test(upper)) bucket = "FA-1";
    else if (/^(FA|FORMATIVE ASSESSMENT)\s*2\b/.test(upper)) bucket = "FA-2";
    else if (/^(SA|SUMMATIVE ASSESSMENT)\s*1\b/.test(upper)) bucket = "SA-1";
    else if (/^(FA|FORMATIVE ASSESSMENT)\s*3\b/.test(upper)) bucket = "FA-3";
    else if (/^(FA|FORMATIVE ASSESSMENT)\s*4\b/.test(upper)) bucket = "FA-4";
    else if (/^(SA|SUMMATIVE ASSESSMENT)\s*2\b/.test(upper)) bucket = "SA-2";
    else if (/^(CLASS TEST|CT)\s*[12]\b/.test(upper)) bucket = "FA-1";
    else if (/^(CLASS TEST|CT)\s*[34]\b/.test(upper)) bucket = "FA-2";
    else if (/^(CLASS TEST|CT)\s*[56]\b/.test(upper)) bucket = "FA-3";
    else if (/^(CLASS TEST|CT)\s*[78]\b/.test(upper)) bucket = "FA-4";
    else if (/^UNIT TEST\s*1\b|^UT\s*1\b/.test(upper)) bucket = "FA-1";
    else if (/^UNIT TEST\s*2\b|^UT\s*2\b/.test(upper)) bucket = "FA-2";
    else if (/^UNIT TEST\s*3\b|^UT\s*3\b/.test(upper)) bucket = "FA-3";
    else if (/^UNIT TEST\s*4\b|^UT\s*4\b/.test(upper)) bucket = "FA-4";

    if (!BUCKET_SEQ.includes(bucket)) continue;

    buckets.add(bucket);
    if (isSA(bucket)) {
      pairs.add(bucket + "|SA");
    } else {
      for (const comp of ["CT-1", "CT-2", "UT", "HA"]) {
        pairs.add(bucket + "|" + comp);
      }
    }
  }

  // Keep the original fallback for an otherwise empty class.
  if (!buckets.size) {
    for (const b of BUCKET_SEQ) buckets.add(b);
  }

  for (const b of buckets) {
    if (isSA(b)) pairs.add(b + "|SA");
    else for (const comp of ["CT-1", "CT-2", "UT", "HA"]) pairs.add(b + "|" + comp);
  }

  const { data: holP, error: holPError } = await db
    .from("holistic_parameters")
    .select("bucket")
    .in("class", variants);
  if (holPError) throw new Error(`Unable to load holistic parameters: ${holPError.message}`);

  const holB = new Set((holP || []).map((r: any) => r.bucket));
  const { data: holM, error: holMError } = await db
    .from("holistic_marks")
    .select("bucket")
    .in("class", variants);
  if (holMError) throw new Error(`Unable to load holistic marks: ${holMError.message}`);
  for (const r of holM || []) holB.add(r.bucket);

  const out: any[] = [];
  const ordered = [...buckets].sort((a, b) => BUCKET_SEQ.indexOf(a) - BUCKET_SEQ.indexOf(b));

  for (const b of ordered) {
    const comps = isSA(b) ? ["SA"] : ["CT-1", "CT-2", "UT", "HA"];
    for (const comp of comps) {
      if (pairs.has(b + "|" + comp)) {
        out.push({ label: `${b} · ${compLabel(b, comp)}`, bucket: b, component: comp });
      }
    }
    if (holB.has(b)) {
      out.push({ label: `${b} · Holistic Indicators`, bucket: b, component: "HOLISTIC" });
    }
  }

  if (Object.keys(await mtSubjectMaxes(c)).length) {
    out.push({ label: "Mid Term · All subjects", bucket: MT_BUCKET, component: "MT", bucketLabel: "Mid Term Examination", locked: await lockState(c, MT_BUCKET) });
  }

  return out;
}

// ---- ADMIN CLASS GRID (all subjects at once / holistic indicators) ----
async function marksGetClassGrid(cls: string, bucket: string, comp: string) {
  const c = clsCanon(cls);
  const r = await roster(c);
  const locked = await lockState(c, bucket);

  if (isPrimaryClass(c)) {
    if (comp !== "DIRECT") throw new Error("Primary-school assessments use direct marks entry only.");
    const plans = await primaryPlanRowsForBucket(c, bucket);
    if (!plans.length) throw new Error(`No ${primaryExamNameForBucket(bucket)} schedule found for ${c}.`);
    const subjectMaxes: Record<string, number> = {};
    for (const plan of plans) {
      const subject = S(plan.subject);
      const max = Number(plan.max_marks);
      if (!subject || !Number.isFinite(max) || max <= 0) {
        throw new Error(`Invalid maximum marks in ${c} · ${primaryExamNameForBucket(bucket)} schedule for ${subject || "an unnamed subject"}.`);
      }
      subjectMaxes[subject] = max;
    }
    const subjects = sortPrimarySubjects(Object.keys(subjectMaxes));
    const marks = await fetchAllRows(
      "exam_marks",
      "*",
      (q) => q.in("class", classVariants(c)).eq("bucket", bucket).eq("component", "DIRECT"),
      ["class", "student_id", "bucket", "component", "subject"]
    );
    const byKey: Record<string, any> = {};
    for (const m of marks) {
      if (!subjectMaxes[S(m.subject)]) continue;
      const key = S(m.student_id) + "|" + S(m.subject);
      byKey[key] = preferMark(byKey[key], m, c);
    }
    const examName = primaryExamNameForBucket(bucket);
    return {
      mode: "academic",
      isPrimary: true,
      className: c,
      bucket,
      bucketLabel: examName,
      component: "DIRECT",
      componentLabel: "Direct Marks",
      max: null,
      subjectMaxes,
      locked,
      subjects,
      rows: r.map((student: any) => ({
        id: student.id,
        name: student.name,
        roll: student.roll,
        cells: Object.fromEntries(subjects.map((subject: string) => {
          const mark = byKey[S(student.id) + "|" + subject];
          return [subject, {
            scored: mark?.absent ? "" : (mark?.scored ?? ""),
            absent: !!mark?.absent,
            max: subjectMaxes[subject],
          }];
        })),
      })),
    };
  }

  if (bucket === MT_BUCKET) {
    const subjectMaxes = await mtSubjectMaxes(c);
    const subjects = sortSubjects(Object.keys(subjectMaxes));
    if (!subjects.length) throw new Error(`No Mid Term schedule found for ${c}.`);
    const marks = await fetchAllRows(
      "exam_marks", "*",
      (q) => q.in("class", classVariants(c)).eq("bucket", MT_BUCKET).eq("component", "MT"),
      ["class", "student_id", "bucket", "component", "subject"]
    );
    const byKey: Record<string, any> = {};
    for (const m of marks) {
      const key = S(m.student_id) + "|" + normSubject(S(m.subject));
      byKey[key] = preferMark(byKey[key], m, c);
    }
    return {
      mode: "academic", perSubjectMax: true, className: c, bucket: MT_BUCKET, bucketLabel: "Mid Term Examination",
      component: "MT", componentLabel: "Marks", max: null, subjectMaxes, locked, subjects,
      rows: r.map((s: any) => ({
        id: s.id, name: s.name, roll: s.roll,
        cells: Object.fromEntries(subjects.map((subj: string) => {
          const m = byKey[S(s.id) + "|" + subj];
          return [subj, { scored: m?.absent ? "" : (m?.scored ?? ""), absent: !!m?.absent, max: subjectMaxes[subj] }];
        })),
      })),
    };
  }

  if (comp === "HOLISTIC") {
    const { data: params } = await db.from("holistic_parameters").select("*").in("class", classVariants(c)).eq("bucket", bucket).order("sort_order");
    let inds = (params || []).map((p: any) => ({ key: p.parameter, label: `${p.parameter} (${p.max_marks})`, max: N(p.max_marks) }));
    if (!inds.length) {
      const { data: hm } = await db.from("holistic_marks").select("parameter, max").in("class", classVariants(c)).eq("bucket", bucket);
      const seen: Record<string, number> = {};
      for (const h of hm || []) if (!(h.parameter in seen)) seen[h.parameter] = N(h.max) || 10;
      inds = Object.keys(seen).map((k) => ({ key: k, label: `${k} (${seen[k]})`, max: seen[k] }));
    }
    const { data: scores } = await db.from("holistic_marks").select("*").in("class", classVariants(c)).eq("bucket", bucket);
    const byKey: Record<string, any> = {};
    for (const s of scores || []) byKey[s.student_id + "|" + s.parameter] = s.scored;
    return {
      mode: "holistic", className: c, bucket, component: "HOLISTIC", componentLabel: "Holistic Indicators", locked,
      indicators: inds,
      rows: r.map((s: any) => ({
        id: s.id, name: s.name, roll: s.roll,
        cells: Object.fromEntries(inds.map((i: any) => [i.key, { scored: byKey[s.id + "|" + i.key] ?? "" }])),
      })),
    };
  }

  const subjects = await subjectsForClass(c);
  const marks = await fetchAllRows(
    "exam_marks",
    "*",
    (q) => q.in("class", classVariants(c)).eq("bucket", bucket).eq("component", comp),
    ["class", "student_id", "bucket", "component", "subject"]
  );
  const byKey: Record<string, any> = {};
  for (const m of marks) {
    const key = S(m.student_id) + "|" + normSubject(S(m.subject));
    byKey[key] = preferMark(byKey[key], m, c);
  }
  const max = compMax(bucket, comp);
  const label = compLabel(bucket, comp) || comp;
  return {
    mode: "academic", className: c, bucket, component: comp, componentLabel: label, max, locked, subjects,
    rows: r.map((s: any) => ({
      id: s.id, name: s.name, roll: s.roll,
      cells: Object.fromEntries(subjects.map((subj: string) => {
        const m = byKey[S(s.id) + "|" + subj];
        return [subj, { scored: m?.absent ? "" : (m?.scored ?? ""), absent: !!m?.absent, max }];
      })),
    })),
  };
}

// ---- SAVE (writes canonical class + subject; normalises on the way in) ----
async function marksSaveBulk(payload: any) {
  const { className, entries, enteredBy, isManagement } = payload || {};
  const c = clsCanon(className);
  const buckets = new Set((entries || []).map((e: any) => S(e.bucket)).filter(Boolean));
  for (const b of buckets) {
    if (!isManagement && await lockState(c, b)) {
      const visibleName = isPrimaryClass(c) ? (primaryExamNameForBucket(b) || b) : b;
      throw new Error(`${visibleName} is locked. Contact management.`);
    }
  }

  // Load primary subject maxima once per assessment. Management may save an
  // entire class (hundreds of cells) in one request; do not query exam_plan
  // separately for every student/subject cell.
  const primaryMaxByBucket: Record<string, Record<string, number>> = {};
  if (isPrimaryClass(c)) {
    for (const b of buckets) {
      if (!PRIMARY_BUCKET_NAMES[b]) throw new Error(`Unknown primary assessment bucket: ${b}.`);
      const plans = await primaryPlanRowsForBucket(c, b);
      if (!plans.length) throw new Error(`No ${primaryExamNameForBucket(b)} schedule found for ${c}.`);
      const subjectMaxes: Record<string, number> = {};
      for (const plan of plans) {
        const subject = S(plan.subject), max = Number(plan.max_marks);
        if (!subject || !Number.isFinite(max) || max <= 0) {
          throw new Error(`Maximum marks are not configured for ${c} · ${primaryExamNameForBucket(b)} · ${subject || "an unnamed subject"}.`);
        }
        subjectMaxes[subject] = max;
      }
      primaryMaxByBucket[b] = subjectMaxes;
    }
  }

  const mtMaxes: Record<string, number> = buckets.has(MT_BUCKET) ? await mtSubjectMaxes(c) : {};
  if (buckets.has(MT_BUCKET) && isPrimaryClass(c)) throw new Error("Mid Term marks apply to high-school classes only.");
  const acad: any[] = [], hol: any[] = [];
  await roster(c);
  for (const en of entries || []) {
    const bucket = S(en.bucket), comp = S(en.component), subj = normSubject(S(en.subject));
    const sid = S(en.id);
    if (comp && comp !== "HOLISTIC" && subj) {
      const absent = !!en.absent;
      const rawScored = S(en.scored);
      const scored: number | null = absent ? null : (rawScored !== "" ? Number(rawScored) : null);
      let max = compMax(bucket, comp);
      if (bucket === MT_BUCKET) {
        max = Number(mtMaxes[subj]);
        if (comp !== "MT" || !Number.isFinite(max) || max <= 0) throw new Error(`${subj} is not part of the Mid Term examination for ${c}.`);
      }
      if (isPrimaryClass(c)) {
        if (comp !== "DIRECT") throw new Error("Primary-school marks must use the DIRECT component.");
        max = Number((primaryMaxByBucket[bucket] || {})[subj]);
        if (!Number.isFinite(max) || max <= 0) {
          throw new Error(`Subject ${subj} is not part of ${primaryExamNameForBucket(bucket)} for ${c}.`);
        }
      }

      if (scored != null && (!Number.isFinite(scored) || (max > 0 && scored > max) || scored < 0)) {
        throw new Error(`Invalid mark for ${subj} · ${bucket} · ${comp}.`);
      }

      // Blank means not entered. Do not persist a null placeholder row.
      // Remove any existing record across legacy/canonical class spellings
      // so an old blank or old class variant cannot hide a real mark later.
      if (!absent && scored == null) {
        const { error } = await db.from("exam_marks")
          .delete()
          .in("class", classVariants(c))
          .eq("student_id", sid)
          .eq("bucket", bucket)
          .eq("component", comp)
          .eq("subject", subj);
        if (error) throw new Error(error.message);
        continue;
      }

      acad.push({ class: c, student_id: sid, bucket, component: comp, subject: subj, scored, max, absent, entered_by: enteredBy, entered_at: new Date().toISOString() });
    } else {
      if (isPrimaryClass(c)) {
        throw new Error("Primary-school marks entry accepts scheduled academic subjects only.");
      }
      const parameter = S(en.parameter) || S(en.component) || S(en.subject);
      if (!parameter) continue;
      let scored: number | null = S(en.scored) !== "" ? Number(en.scored) : null;
      if (scored != null && scored > 10) scored = 10;
      if (scored != null && scored < 0) scored = 0;
      hol.push({ class: c, student_id: sid, bucket, parameter, scored, max: 10, entered_by: enteredBy, entered_at: new Date().toISOString() });
    }
  }
  let saved = 0;
  if (acad.length) {
    const { error } = await db.from("exam_marks").upsert(acad, { onConflict: "class,student_id,bucket,component,subject" });
    if (error) throw new Error(error.message);
    saved += acad.length;
  }
  if (hol.length) {
    const { error } = await db.from("holistic_marks").upsert(hol, { onConflict: "class,student_id,bucket,parameter" });
    if (error) throw new Error(error.message);
    saved += hol.length;
  }
  return { success: true, message: `Saved ${saved} mark(s).` };
}

/* ---------------------------------------------------------------------------
   TEACHER — academic marks entry
   ------------------------------------------------------------------------ */
/* ---------------------------------------------------------------------------
   TEACHER CONTEXT — who the teacher is in the timetable, resolved once per
   request and shared by every section (marks options, schedule, syllabus).
   ------------------------------------------------------------------------ */
interface TeacherCtx { subjects: { class: string; subject: string }[]; primary: Set<string> }

async function teacherNames(user: string): Promise<string[]> {
  const rawName = S(user);
  if (!rawName) return [];
  const clean = rawName
    .replace(/^(?:MR\.|MRS\.|MS\.|DR\.|SIR|MADAM)\s+/i, "")
    .replace(/\s+(?:SIR|MADAM)$/i, "")
    .trim();
  const names = new Set<string>([clean, rawName]);
  const lower = clean.toLowerCase();

  // Known phonetic and ERP spelling variants
  if (lower === "sathish" || lower === "satish") { names.add("Sathish"); names.add("Satish"); }
  if (lower === "knr" || lower.includes("narsimha")) {
    names.add("KNR"); names.add("Narsimha Reddy Kasireddy"); names.add("Narsimha Reddy");
  }
  if (lower === "santosh" || lower === "santhosh") { names.add("Santosh"); names.add("Santhosh"); }
  if (lower.startsWith("srinivas")) {
    names.add("Srinivas"); names.add("Srinivas Kodipunjula");
    names.add("Srinivas Pulloori"); names.add("Srinivas Vallakati");
  }
  if (lower.startsWith("ramana")) { names.add("Ramana Prasad"); names.add("Ramana"); }

  // Configured teacher aliases (a very small table, read once)
  try {
    const [{ data: u }, { data: aliasRows }] = await Promise.all([
      db.from("users").select("id, name").ilike("name", clean).maybeSingle(),
      db.from("teacher_aliases").select("user_id, alias_name"),
    ]);
    const aliases: any[] = aliasRows || [];
    let userId: any = null;
    if (u) { userId = u.id; names.add(S(u.name)); }
    else {
      const hit = aliases.filter((a) => S(a.alias_name).toLowerCase() === lower);
      if (hit.length === 1 && hit[0].user_id) {
        userId = hit[0].user_id;
        const { data: u2 } = await db.from("users").select("name").eq("id", userId).maybeSingle();
        if (u2) names.add(S(u2.name));
      }
    }
    if (userId != null) for (const a of aliases) if (a.user_id === userId && S(a.alias_name)) names.add(S(a.alias_name));
  } catch (_) {}
  return [...names].filter(Boolean);
}

// Grades 6-10: class + subject pairs from the timetable.
async function subjectsForNames(names: string[]) {
  let q = db.from("hw_timetable").select("class, subject").eq("is_activity", false);
  if (names.length === 1) q = q.ilike("teacher_name", `%${names[0]}%`);
  else q = q.or(names.map((v) => `teacher_name.ilike.%${v}%`).join(","));
  const { data } = await q;
  const seen = new Set<string>(); const out: { class: string; subject: string }[] = [];
  for (const r of data || []) {
    const c = clsCanon(r.class), raw = S(r.subject);
    if (!isHS(c) || NON_EXAM_SUBJECTS.has(raw.toUpperCase())) continue;
    const s = normSubject(raw), k = c + "|" + s;
    if (!seen.has(k)) { seen.add(k); out.push({ class: c, subject: s }); }
  }
  return out;
}

// Nursery-Grade 5: exact, case-insensitive teacher-name matching. Substring
// matching would treat names such as "Padma" and "Padmaja" as the same teacher
// and could expose another teacher's primary rows.
async function primaryForNames(names: string[]) {
  const filters = names.map((name) => `teacher_name.ilike."${name.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`);
  const { data, error } = await db.from("hw_timetable")
    .select("class, subject, is_activity, teacher_name")
    .not("teacher_name", "is", null)
    .or(filters.join(","));
  if (error) throw new Error(`Unable to load teacher timetable assignments: ${error.message}`);
  const assigned = new Set<string>();
  for (const row of data || []) {
    const c = clsCanon(row.class);
    if (!isPrimaryClass(c)) continue;
    const raw = S(row.subject);
    let subject = "";
    // Colouring is the visible examination subject; Art Zone is its timetable
    // teacher source. Do not expose Art Zone as a marks subject.
    if (["NURSERY", "LKG", "UKG"].includes(c) && raw.toUpperCase() === "ART ZONE" && row.is_activity === true) subject = "Colouring";
    else if (row.is_activity === false) subject = normSubject(raw);
    if (subject) assigned.add(c + "|" + subject);
  }
  return assigned;
}

async function teacherCtx(user: string): Promise<TeacherCtx> {
  const names = await teacherNames(user);
  if (!names.length) return { subjects: [], primary: new Set() };
  const [subjects, primary] = await Promise.all([subjectsForNames(names), primaryForNames(names)]);
  return { subjects, primary };
}
const ctxWanted = (ctx: TeacherCtx) => new Set<string>([...ctx.subjects.map((x) => x.class + "|" + x.subject), ...ctx.primary]);
const ctxClasses = (ctx: TeacherCtx) => [...new Set([...ctxWanted(ctx)].map((k) => k.split("|")[0]))];

// Every exam_plan row of the teacher's classes (all subjects), in one read.
async function plansForClasses(classes: string[]): Promise<any[]> {
  if (!classes.length) return [];
  const { data, error } = await db.from("exam_plan").select("*").in("class", [...new Set(classes.flatMap(classVariants))]);
  if (error) throw new Error(`Unable to load teacher exam schedule: ${error.message}`);
  return data || [];
}
async function allLocks(): Promise<any[]> {
  const { data, error } = await db.from("exam_locks").select("class, bucket, locked");
  if (error) throw new Error(`Unable to load examination locks: ${error.message}`);
  return data || [];
}

// Convert the human-facing exam name stored in exam_plan into the canonical
// bucket used by Marks Entry.
function canonicalBucket(name: any): string {
  const raw = S(name).toUpperCase().replace(/\s+/g, " ").replace(/-/g, " ").trim();

  // Direct Formative / Summative Assessment mappings
  if (/^(FA|FORMATIVE ASSESSMENT)\s*1\b/.test(raw)) return "FA-1";
  if (/^(FA|FORMATIVE ASSESSMENT)\s*2\b/.test(raw)) return "FA-2";
  if (/^(SA|SUMMATIVE ASSESSMENT)\s*1\b/.test(raw)) return "SA-1";
  if (/^(FA|FORMATIVE ASSESSMENT)\s*3\b/.test(raw)) return "FA-3";
  if (/^(FA|FORMATIVE ASSESSMENT)\s*4\b/.test(raw)) return "FA-4";
  if (/^(SA|SUMMATIVE ASSESSMENT)\s*2\b/.test(raw)) return "SA-2";

  // Individual component mappings to parent FA buckets:
  // Class Tests 1-2 -> FA-1
  if (/^(CLASS TEST|CT)\s*[12]\b/.test(raw)) return "FA-1";
  // Class Tests 3-4 -> FA-2
  if (/^(CLASS TEST|CT)\s*[34]\b/.test(raw)) return "FA-2";
  // Class Tests 5-6 -> FA-3
  if (/^(CLASS TEST|CT)\s*[56]\b/.test(raw)) return "FA-3";
  // Class Tests 7-8 -> FA-4
  if (/^(CLASS TEST|CT)\s*[78]\b/.test(raw)) return "FA-4";

  // Unit Tests:
  if (/^UNIT TEST\s*1\b|^UT\s*1\b/.test(raw)) return "FA-1";
  if (/^UNIT TEST\s*2\b|^UT\s*2\b/.test(raw)) return "FA-2";
  if (/^UNIT TEST\s*3\b|^UT\s*3\b/.test(raw)) return "FA-3";
  if (/^UNIT TEST\s*4\b|^UT\s*4\b/.test(raw)) return "FA-4";

  return S(name);
}

function primaryOptions(ctx: TeacherCtx, plans: any[], locks: any[]) {
  const lockMap: Record<string, boolean> = {};
  for (const row of locks) lockMap[clsCanon(row.class) + "|" + S(row.bucket)] = !!row.locked;
  const out: any[] = [];
  for (const row of plans) {
    const c = clsCanon(row.class);
    const subject = S(row.subject);
    if (!isPrimaryClass(c) || !ctx.primary.has(c + "|" + subject)) continue;
    const bucket = bucketForExamName(row.exam_name);
    if (!BUCKET_SEQ.includes(bucket)) continue;
    // Match the existing teacher workflow: marks entry becomes available
    // after the scheduled examination date has passed.
    if (!row.exam_date || S(row.exam_date) >= today()) continue;
    const max = Number(row.max_marks);
    if (!Number.isFinite(max) || max <= 0) continue;
    out.push({
      label: `${row.exam_name} · ${subject} · Direct Marks (${max})`,
      className: c,
      subject,
      bucket,
      bucketLabel: S(row.exam_name),
      examName: S(row.exam_name),
      component: "DIRECT",
      componentLabel: `Direct Marks (${max})`,
      max,
      isPrimary: true,
      locked: !!lockMap[c + "|" + bucket],
      gated: false,
      gateMsg: "",
    });
  }
  return out;
}

// exam_plan is the ONLY source used to decide whether a teacher can enter
// marks; exam_marks is deliberately NOT checked here.
function buildTeacherExamOptions(ctx: TeacherCtx, plans: any[], locks: any[]) {
  const classes: string[] = [];
  const options: Record<string, any[]> = {};
  const FA_COMPONENTS = ["CT-1", "CT-2", "UT", "HA"];
  const SA_COMPONENTS = ["SA"];
  const lockedFor = (c: string, bucket: string) => {
    const variants = classVariants(c), hit = locks.filter((r) => r.bucket === bucket && variants.includes(r.class));
    return hit.length === 1 && !!hit[0].locked;
  };

  for (const { class: c, subject } of ctx.subjects) {
    if (!classes.includes(c)) classes.push(c);
    // A completed exam exists when its exam_plan row matches the teacher's
    // class + subject and its exam date has passed. Marks need not exist yet.
    const mine = plans.filter((r) => clsCanon(r.class) === c && normSubject(S(r.subject)) === subject && r.exam_date && S(r.exam_date) < today());

    // Mid Term: one direct mark per subject, out of the scheduled maximum.
    for (const r of mine) {
      if (!isMidTermName(r.exam_name)) continue;
      const mx = Number(r.max_marks);
      if (!Number.isFinite(mx) || mx <= 0) continue;
      (options[c] ??= []).push({
        label: `Mid Term · ${subject} · Marks (${mx})`,
        className: c, subject, bucket: MT_BUCKET, component: "MT",
        locked: lockedFor(c, MT_BUCKET), gated: false, gateMsg: ""
      });
    }

    // Preserve the standard exam sequence.
    const buckets = new Set<string>(mine.map((r) => canonicalBucket(r.exam_name)).filter((b) => BUCKET_SEQ.includes(b)));
    for (const bucket of BUCKET_SEQ.filter((b) => buckets.has(b))) {
      const locked = lockedFor(c, bucket);
      for (const comp of isSA(bucket) ? SA_COMPONENTS : FA_COMPONENTS) {
        (options[c] ??= []).push({
          label: `${bucket} · ${subject} · ${compLabel(bucket, comp)}`,
          className: c, subject, bucket, component: comp,
          locked, gated: false, gateMsg: ""
        });
      }
    }
  }

  // Primary classes use one direct mark per scheduled subject.
  for (const option of primaryOptions(ctx, plans, locks)) {
    if (!classes.includes(option.className)) classes.push(option.className);
    (options[option.className] ??= []).push(option);
  }
  classes.sort((a, b) => gw(a) - gw(b));
  return { classes, options };
}

async function marksGetTeacherExamOptions(user: string) {
  const ctx = await teacherCtx(user);
  const [plans, locks] = await Promise.all([plansForClasses(ctxClasses(ctx)), allLocks()]);
  return buildTeacherExamOptions(ctx, plans, locks);
}

/* Which of the teacher's open mark sheets already hold at least one mark?
   Same answer as opening every sheet with marksGetGrid, from one roster read
   and one marks read: true = has marks, false = empty, null = cannot tell. */
async function marksStatusFor(options: Record<string, any[]>, plans: any[]): Promise<Record<string, boolean | null>> {
  const seen = new Set<string>(), sheets: any[] = [], out: Record<string, boolean | null> = {};
  for (const o of Object.values(options).flat()) {
    const k = [o.className, o.subject, o.bucket, o.component].join("|");
    if (o.locked || seen.has(k)) continue;
    seen.add(k);
    if (o.isPrimary) {
      // the sheet needs a scheduled maximum, exactly like primarySubjectMax()
      const exam = primaryExamNameForBucket(o.bucket), subj = normSubject(o.subject);
      const row = plans.find((r) => clsCanon(r.class) === o.className && r.exam_name === exam && S(r.subject) === subj);
      if (!row || !(Number(row.max_marks) > 0)) { out[k] = null; continue; }
    }
    out[k] = false; sheets.push({ ...o, k });
  }
  if (!sheets.length) return out;

  const classes = [...new Set(sheets.map((o) => o.className as string))], subjects = [...new Set(sheets.map((o) => normSubject(o.subject)))];
  const variants = [...new Set(classes.flatMap(classVariants))];
  const like = (p: string) => `subject.ilike."${p.replace(/["\\]/g, "")}%"`;
  const subjectFilter = subjects.flatMap((s) => s === "Maths" ? [like("math")] : s === "Social" ? [like("social")] : s === "Science" ? [like("science"), like("general")] : [like(s)]).join(",");
  const [ids, marks] = await Promise.all([
    rosterIds(classes),
    fetchAllRows("exam_marks", "id, class, student_id, bucket, component, subject, scored, absent",
      (q) => q.in("class", variants).in("bucket", [...new Set(sheets.map((o) => o.bucket))]).or(subjectFilter), ["id"]),
  ]);
  const byKey: Record<string, any> = {};
  for (const o of sheets) byKey[[o.className, normSubject(o.subject), o.bucket, o.component].join("|")] = o;
  for (const m of marks) {
    if (m.absent !== true && (m.scored == null || S(m.scored) === "")) continue; // blank placeholder
    const c = clsCanon(m.class);
    const direct = byKey[[c, S(m.subject), m.bucket, m.component].join("|")];
    const o = direct || byKey[[c, normSubject(S(m.subject)), m.bucket, m.component].join("|")];
    if (!o || (o.isPrimary && m.subject !== normSubject(o.subject))) continue;
    if (ids[c]?.has(S(m.student_id))) out[o.k] = true;
  }
  return out;
}

// student ids on the current roster, per class (same source as roster())
async function rosterIds(classes: string[]): Promise<Record<string, Set<string>>> {
  const yr = await currentYear();
  const { data: enr, error } = await db.from("student_enrollments")
    .select("student_uuid, class")
    .in("class", [...new Set(classes.flatMap(classVariants))]).eq("academic_year", yr).is("leaving_date", null);
  if (error) throw new Error(`Unable to load Student Management roster: ${error.message}`);
  const uuids = [...new Set((enr || []).map((e: any) => S(e.student_uuid)).filter(Boolean))], parts: string[][] = [];
  for (let i = 0; i < uuids.length; i += 150) parts.push(uuids.slice(i, i + 150));
  const idBy: Record<string, string> = {};
  for (const r of await Promise.all(parts.map((p) => db.from("students").select("student_uuid, student_id").in("student_uuid", p)))) {
    if (r.error) throw new Error(`Unable to load students from Student Management: ${r.error.message}`);
    for (const st of r.data || []) idBy[st.student_uuid] = S(st.student_id);
  }
  const out: Record<string, Set<string>> = {};
  for (const e of enr || []) { const id = idBy[e.student_uuid]; if (id) (out[clsCanon(e.class)] ??= new Set()).add(id); }
  return out;
}
function preferMark(current: any, candidate: any, canonicalClass: string): any {
  if (!current) return candidate;

  const hasMeaningfulValue = (m: any) => {
    if (!m) return false;
    if (m.absent === true) return true;
    return m.scored != null && S(m.scored) !== "";
  };

  const currentHas = hasMeaningfulValue(current);
  const candidateHas = hasMeaningfulValue(candidate);

  // A real mark or Absent status must always beat a blank placeholder.
  if (currentHas !== candidateHas) return candidateHas ? candidate : current;

  // When both records contain real data, use the latest save.
  const currentTime = current.entered_at ? Date.parse(String(current.entered_at)) : 0;
  const candidateTime = candidate.entered_at ? Date.parse(String(candidate.entered_at)) : 0;
  if (currentTime !== candidateTime) return candidateTime > currentTime ? candidate : current;

  // Canonical class is the final deterministic tie-breaker.
  const currentCanonical = clsCanon(current.class) === canonicalClass;
  const candidateCanonical = clsCanon(candidate.class) === canonicalClass;
  if (currentCanonical !== candidateCanonical) return candidateCanonical ? candidate : current;

  return candidate;
}

async function marksGetGrid(className: string, subject: string, bucket: string, component: string) {
  const c = clsCanon(className); const subj = normSubject(subject);
  if (isPrimaryClass(c)) {
    if (component !== "DIRECT") throw new Error("Primary-school marks use direct entry only.");
    const [r, max, marks, locked] = await Promise.all([
      roster(c),
      primarySubjectMax(c, bucket, subj),
      fetchAllRows(
        "exam_marks",
        "*",
        (q) => q.in("class", classVariants(c)).eq("bucket", bucket).eq("component", "DIRECT").eq("subject", subj),
        ["class", "student_id", "bucket", "component", "subject"]
      ),
      lockState(c, bucket),
    ]);
    const byId: Record<string, any> = {};
    for (const m of marks) byId[S(m.student_id)] = preferMark(byId[S(m.student_id)], m, c);
    return {
      className: c,
      subject: subj,
      bucket,
      bucketLabel: primaryExamNameForBucket(bucket),
      component: "DIRECT",
      componentLabel: `Direct Marks (${max})`,
      max,
      isPrimary: true,
      locked,
      rows: r.map((student: any) => ({
        id: student.id,
        name: student.name,
        roll: student.roll,
        scored: byId[S(student.id)]?.absent ? "" : (byId[S(student.id)]?.scored ?? ""),
        absent: !!byId[S(student.id)]?.absent,
      })),
    };
  }
  const [r, mtMaxes, { data: marks }, locked] = await Promise.all([
    roster(c),
    bucket === MT_BUCKET ? mtSubjectMaxes(c) : Promise.resolve({} as Record<string, number>),
    db.from("exam_marks").select("*").in("class", classVariants(c)).eq("bucket", bucket).eq("component", component),
    lockState(c, bucket),
  ]);
  const mtMax: number | null = bucket === MT_BUCKET ? mtMaxes[subj] ?? null : null;
  if (bucket === MT_BUCKET && !mtMax) throw new Error(`${subj} is not part of the Mid Term examination for ${c}.`);
  const byId: Record<string, any> = {};
  for (const m of marks || []) {
    if (normSubject(S(m.subject)) !== subj) continue;
    const sid = S(m.student_id);
    byId[sid] = preferMark(byId[sid], m, c);
  }
  return {
    className: c, subject: subj, bucket, component,
    componentLabel: mtMax ? `Mid Term (${mtMax})` : compLabel(bucket, component),
    bucketLabel: mtMax ? "Mid Term Examination" : undefined,
    max: mtMax ?? compMax(bucket, component), locked,
    rows: r.map((s: any) => ({ id: s.id, name: s.name, roll: s.roll, scored: byId[s.id]?.absent ? "" : (byId[s.id]?.scored ?? ""), absent: !!byId[s.id]?.absent })),
  };
}

/* ---------------------------------------------------------------------------
   SYLLABUS MASTER + EXAM (schedule) CRUD
   ------------------------------------------------------------------------ */
async function getSyllabusMasterLessons(grade: string, subject: string) {
  const c = clsCanon(grade);
  const { data } = await db.from("syllabus_lessons").select("lesson_no, name, target_month, sort_order")
    .in("class", classVariants(c)).eq("subject", subject).order("sort_order").order("lesson_no");
  const rows = (data || []).slice().sort((a: any, b: any) => {
    const av = Number(String(a.lesson_no || "").match(/\d+(?:\.\d+)?/)?.[0]);
    const bv = Number(String(b.lesson_no || "").match(/\d+(?:\.\d+)?/)?.[0]);
    const ah = Number.isFinite(av), bh = Number.isFinite(bv);
    if (ah && bh && av !== bv) return av - bv;
    if (ah !== bh) return ah ? -1 : 1;
    return N(a.sort_order) - N(b.sort_order);
  });
  return rows.map((l: any) => ({ lessonNo: l.lesson_no, name: l.name, targetMonth: l.target_month }));
}
async function getAdminSubjectsForGrade(grade: string) {
  const subs = await subjectsForClass(grade);
  return subs.length ? subs : ["General"];
}
async function getExamNamePresets() {
  const { data } = await db.from("exam_plan").select("exam_name, max_marks");
  const agg: Record<string, Record<string, number>> = {};
  for (const r of data || []) {
    const n = S(r.exam_name); if (!n) continue;
    (agg[n] ??= {});
    const m = r.max_marks == null ? "" : String(r.max_marks);
    if (m) agg[n][m] = (agg[n][m] || 0) + 1;
  }
  // seed with the canonical bucket names so admins can pick them consistently
  for (const b of BUCKET_SEQ) if (!agg[b]) agg[b] = {};
  return Object.keys(agg).sort().map((name) => {
    const entries = Object.entries(agg[name]).sort((a, b) => b[1] - a[1]);
    return { name, defaultMarks: entries.length ? entries[0][0] : "" };
  });
}
async function createAdminExam(p: any) {
  const syllabus = (p.lessons && p.lessons.length) ? p.lessons.join("; ") : S(p.syllabusText);
  const { error } = await db.from("exam_plan").insert({
    exam_name: S(p.examName), class: clsCanon(p.grade), subject: S(p.subject),
    exam_date: S(p.date) || null, max_marks: S(p.marks) !== "" ? Number(p.marks) : null, syllabus: syllabus || null,
  });
  if (error) throw new Error(error.message);
  return { success: true };
}
async function updateAdminExam(rowId: any, p: any) {
  const syllabus = (p.lessons && p.lessons.length) ? p.lessons.join("; ") : S(p.syllabusText);
  const { error } = await db.from("exam_plan").update({
    exam_name: S(p.examName), class: clsCanon(p.grade), subject: S(p.subject),
    exam_date: S(p.date) || null, max_marks: S(p.marks) !== "" ? Number(p.marks) : null, syllabus: syllabus || null,
  }).eq("id", rowId);
  if (error) throw new Error(error.message);
  return { success: true };
}
async function deleteAdminExam(rowId: any) {
  const { error } = await db.from("exam_plan").delete().eq("id", rowId);
  if (error) throw new Error(error.message);
  return { success: true };
}
async function getAdminExamById(rowId: any) {
  const { data: e } = await db.from("exam_plan").select("*").eq("id", rowId).maybeSingle();
  if (!e) return null;
  const lessons = S(e.syllabus) ? S(e.syllabus).split(";").map((x: string) => x.trim()).filter(Boolean) : [];
  return { examName: e.exam_name, grade: clsCanon(e.class), subject: e.subject, date: e.exam_date || "", marks: e.max_marks ?? "", lessons, lessonsRaw: e.syllabus || "" };
}

/* ---------------------------------------------------------------------------
   HOLISTIC — teacher entry
   ------------------------------------------------------------------------ */
async function getHolisticBuckets(cls: string) {
  const c = clsCanon(cls);
  const set = new Set<string>();
  const { data } = await db.from("holistic_parameters").select("bucket").in("class", classVariants(c));
  for (const r of data || []) set.add(r.bucket);
  const { data: m } = await db.from("holistic_marks").select("bucket").in("class", classVariants(c));
  for (const r of m || []) set.add(r.bucket);
  const buckets: any[] = [];
  for (const b of [...set].sort((a, b) => BUCKET_SEQ.indexOf(a) - BUCKET_SEQ.indexOf(b))) buckets.push({ bucket: b, locked: await lockState(c, b) });
  return { buckets, activeBucket: buckets.find((b) => !b.locked)?.bucket || buckets[0]?.bucket || "" };
}
async function getHolisticAssignments(user: string, cls: string, bucket: string) {
  const c = clsCanon(cls);
  const { data } = await db.from("holistic_parameters").select("*").in("class", classVariants(c)).eq("bucket", bucket).ilike("teacher_name", S(user)).order("sort_order");
  const params = (data || []).map((p: any) => ({ parameter: p.parameter, automatic: p.automatic, max: N(p.max_marks) }));
  const { data: all } = await db.from("holistic_parameters").select("bucket").ilike("teacher_name", S(user)).in("class", classVariants(c));
  return {
    parameters: params, hasAnyAssignment: (all || []).length > 0,
    teacherBuckets: [...new Set((all || []).map((r: any) => r.bucket))].map((b) => ({ bucket: b, available: true, visible: true })),
  };
}
async function getHolisticStudents(cls: string, bucket: string, parameter: string) {
  const c = clsCanon(cls);
  const r = await roster(c);
  const { data: scores } = await db.from("holistic_marks").select("*").in("class", classVariants(c)).eq("bucket", bucket).eq("parameter", parameter);
  const byId: Record<string, any> = {};
  for (const s of scores || []) byId[s.student_id] = s;
  const { data: p } = await db.from("holistic_parameters").select("max_marks, automatic").in("class", classVariants(c)).eq("bucket", bucket).eq("parameter", parameter).maybeSingle();
  return {
    className: c, bucket, parameter, max: N(p?.max_marks) || 10, automatic: !!p?.automatic, locked: await lockState(c, bucket),
    rows: r.map((s: any) => ({ id: s.id, name: s.name, roll: s.roll, scored: byId[s.id]?.scored ?? "" })),
  };
}
async function saveHolisticMarks(payload: any) {
  const { className, bucket, parameter, entries, enteredBy, isManagement } = payload || {};
  const c = clsCanon(className);
  const b = S(bucket);
  const rawParam = S(parameter);
  if (!isManagement && await lockState(c, b)) throw new Error("This assessment is locked.");

  const automatic = rawParam.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "") === "attendanceandpunctuality";
  const attendance = automatic ? await attendanceScoreMap(c) : null;
  const now = new Date().toISOString();

  const rows = (entries || []).map((en: any) => {
    const sid = S(en.id);
    let scored: number | null;

    if (automatic) {
      const value = attendance?.scores[S(sid)];
      scored = value === "" || value == null ? null : N(value);
    } else {
      scored = S(en.scored) !== "" ? Number(en.scored) : null;
      if (scored != null && !isFinite(scored)) scored = null;
      if (scored != null) scored = Math.max(0, Math.min(10, scored));
    }

    return {
      class: c,
      student_id: sid,
      bucket: b,
      parameter: rawParam,
      scored,
      max: 10,
      entered_by: enteredBy,
      entered_at: now,
    };
  }).filter((x: any) => x.student_id);

  if (!rows.length) return { success: true, message: "Nothing to save." };
  const { error } = await db.from("holistic_marks").upsert(rows, { onConflict: "class,student_id,bucket,parameter" });
  if (error) throw new Error(error.message);
  return { success: true, message: `Saved ${rows.length} mark(s).` };
}
// -------------------------------------------------------------------------
// Attendance -> holistic score
// -------------------------------------------------------------------------
// The previous implementation treated every automatic parameter as a
// max-score field, so Attendance & Punctuality became 10 for every student.
// The original attendance logic is:
//   attendance % = Present attendance rows / Total attendance rows * 100
//   score        = attendance % * 10 / 100, rounded to the nearest 0.5
// Attendance is limited to the current academic year (June 1 -> today).
// -------------------------------------------------------------------------
function attendanceAcademicStart(year: string) {
  const m = String(year || "").match(/^(\d{4})/);
  const startYear = m ? Number(m[1]) : new Date().getFullYear();
  return `${startYear}-06-01`;
}

async function attendancePercentByUuid(studentUuids: string[]) {
  const result: Record<string, { present: number; total: number }> = {};
  if (!studentUuids.length) return result;

  const year = await currentYear();
  const from = attendanceAcademicStart(year);
  const to = today();
  const CHUNK = 300;
  const PAGE = 1000;

  for (let i = 0; i < studentUuids.length; i += CHUNK) {
    const chunk = studentUuids.slice(i, i + CHUNK);
    let start = 0;

    while (true) {
      const { data, error } = await db.from("attendance_records")
        .select("student_uuid, att_date, session, status")
        .gte("att_date", from)
        .lte("att_date", to)
        .in("student_uuid", chunk)
        .order("att_date", { ascending: true })
        .range(start, start + PAGE - 1);

      if (error) throw new Error(`Unable to load attendance records: ${error.message}`);

      for (const row of data || []) {
        const uuid = S(row.student_uuid);
        if (!uuid) continue;
        const x = (result[uuid] ??= { present: 0, total: 0 });
        x.total++;
        if (S(row.status).toUpperCase() === "P") x.present++;
      }

      if (!data || data.length < PAGE) break;
      start += PAGE;
    }
  }

  return result;
}

async function attendanceScoreMap(className: string) {
  const r = await roster(className);
  const stats = await attendancePercentByUuid(r.map((s: any) => S(s.uuid)).filter(Boolean));
  const out: Record<string, number | ""> = {};

  for (const s of r) {
    const st = stats[S(s.uuid)];
    if (!st || st.total <= 0) {
      out[S(s.id)] = "";
      continue;
    }

    const pct = Math.round((st.present / st.total) * 100);
    const score = (pct * 10) / 100;
    out[S(s.id)] = Math.round(score * 2) / 2;
  }

  return { roster: r, scores: out };
}

async function runHolisticAutoAttendance(cls: string, bucket: string, user: string) {
  const c = clsCanon(cls);
  const b = S(bucket);

  if (!c || !b) return { success: false, message: "Pick a class and assessment." };
  if (isSA(b)) return { success: false, message: "Attendance & Punctuality applies to Formative (FA) assessments only." };

  const { data: params, error: paramError } = await db.from("holistic_parameters")
    .select("*")
    .in("class", classVariants(c))
    .eq("bucket", b);

  if (paramError) throw new Error(`Unable to load holistic parameters: ${paramError.message}`);

  const attendanceParam = (params || []).find((p: any) => {
    const k = S(p.parameter).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "");
    return k === "attendanceandpunctuality";
  });

  if (!attendanceParam) return { success: false, message: `Attendance & Punctuality is not configured for ${b}.` };

  const data = await attendanceScoreMap(c);
  if (!data.roster.length) return { success: false, message: `No students found for ${c}.` };

  const now = new Date().toISOString();
  let updated = 0;
  let withoutAttendance = 0;

  const rows = [];
  for (const s of data.roster) {
    const score = data.scores[S(s.id)];
    if (score === "") {
      withoutAttendance++;
      continue;
    }
    rows.push({
      class: c,
      student_id: S(s.id),
      bucket: b,
      parameter: attendanceParam.parameter,
      scored: score,
      max: N(attendanceParam.max_marks) || 10,
      entered_by: user,
      entered_at: now,
    });
  }

  if (rows.length) {
    const { error } = await db.from("holistic_marks").upsert(rows, {
      onConflict: "class,student_id,bucket,parameter",
    });
    if (error) throw new Error(`Unable to save auto-attendance: ${error.message}`);
    updated = rows.length;
  }

  return {
    success: true,
    message: `Auto-attendance filled for ${updated}/${data.roster.length} students · ${c} · ${b}.${withoutAttendance ? ` ${withoutAttendance} student(s) have no attendance records yet.` : ""}`,
  };
}

/* ---------------------------------------------------------------------------
   HOLISTIC MANAGEMENT (admin) — configure parameters per class/bucket
   ------------------------------------------------------------------------ */
async function holisticListClasses() {
  const set = new Set<string>();
  const { data: p } = await db.from("holistic_parameters").select("class");
  for (const r of p || []) set.add(clsCanon(r.class));
  for (const c of await hsClasses()) set.add(c);
  return [...set].sort((a, b) => gw(a) - gw(b));
}
async function holisticListTeachers() {
  const set = new Set<string>();
  const { data: u } = await db.from("users").select("name, is_active");
  for (const r of u || []) if (r.is_active !== false && S(r.name) && S(r.name).toLowerCase() !== "admin") set.add(S(r.name));
  const { data: tt } = await db.from("hw_timetable").select("teacher_name");
  for (const r of tt || []) if (S(r.teacher_name)) set.add(S(r.teacher_name));
  return [...set].sort((a, b) => a.localeCompare(b));
}
async function holisticParamsForClass(cls: string) {
  const c = clsCanon(cls);
  const { data } = await db.from("holistic_parameters").select("*").in("class", classVariants(c)).order("bucket").order("sort_order");
  const byBucket: Record<string, any[]> = {};
  for (const p of data || []) (byBucket[p.bucket] ??= []).push({
    parameter: p.parameter, teacher: p.teacher_name || "", automatic: !!p.automatic, max: N(p.max_marks) || 10, sortOrder: p.sort_order ?? 0,
  });
  return { className: c, buckets: BUCKET_SEQ, params: byBucket };
}
async function holisticParamSave(p: any, _by: string) {
  const c = clsCanon(p.class);
  const automatic = !!p.automatic;
  const row = {
    class: c, bucket: S(p.bucket), parameter: S(p.parameter),
    teacher_name: automatic ? null : (S(p.teacher) || null), automatic,
    max_marks: N(p.max) || 10, sort_order: p.sortOrder == null ? 100 : N(p.sortOrder),
  };
  if (!row.bucket || !row.parameter) throw new Error("Bucket and parameter are required.");
  const { error } = await db.from("holistic_parameters").upsert(row, { onConflict: "class,bucket,parameter" });
  if (error) throw new Error(error.message);
  return { success: true };
}
async function holisticParamDelete(cls: string, bucket: string, parameter: string) {
  const { error } = await db.from("holistic_parameters").delete().eq("class", clsCanon(cls)).eq("bucket", S(bucket)).eq("parameter", S(parameter));
  if (error) throw new Error(error.message);
  return { success: true };
}

/* ---------------------------------------------------------------------------
   REPORTS — class tabulation (progress reports)
   ------------------------------------------------------------------------ */
function gradeFor(pct: number): string {
  if (pct >= 91) return "A1"; if (pct >= 81) return "A2"; if (pct >= 71) return "B1"; if (pct >= 61) return "B2";
  if (pct >= 51) return "C1"; if (pct >= 41) return "C2"; if (pct >= 33) return "D"; return "E";
}
async function progressGetClasses() { return await marksGetAcademicClasses(); }
async function progressGetBucketList(className?: string) {
  const c = clsCanon(className || "");
  if (isPrimaryClass(c)) {
    const { data, error } = await db.from("exam_plan").select("class, exam_name").in("class", classVariants(c));
    if (error) throw new Error(`Unable to load primary assessments for ${c}: ${error.message}`);
    const buckets = new Set<string>();
    for (const row of data || []) {
      if (clsCanon(row.class) !== c) continue;
      const bucket = bucketForExamName(row.exam_name);
      if (BUCKET_SEQ.includes(bucket)) buckets.add(bucket);
    }
    return BUCKET_SEQ.filter((b) => buckets.has(b)).map((b) => ({
      label: primaryExamNameForBucket(b), value: b, bucket: b, isSA: isSA(b), isPrimary: true,
    }));
  }

  const set = new Set<string>();
  const { data } = await db.from("exam_marks").select("bucket");
  for (const r of data || []) set.add(r.bucket);

  // Include scheduled assessments even before any marks are entered. This
  // prevents SA-1 disappearing from the Grades 6-10 report dropdown when its
  // exam_marks rows are not yet present.
  const { data: scheduledRows, error: scheduleError } = await db.from("exam_plan")
    .select("class, exam_name")
    .in("class", classVariants(c));
  if (scheduleError) throw new Error(`Unable to load scheduled assessments for ${c}: ${scheduleError.message}`);
  for (const row of scheduledRows || []) {
    if (clsCanon(row.class) !== c) continue;
    const bucket = bucketForExamName(row.exam_name);
    if (BUCKET_SEQ.includes(bucket)) set.add(bucket);
  }

  if (!set.size) for (const b of BUCKET_SEQ) set.add(b);
  return BUCKET_SEQ.filter((b) => set.has(b)).map((b) => ({ label: b, value: b, bucket: b, isSA: isSA(b) }));
}
function cellVal(M: Record<string, any>, key: string) {
  const m = M[key];
  if (!m) return { has: false, value: "", raw: 0 };
  if (m.absent) return { has: true, value: "Ab", raw: 0 };
  if (m.scored == null || m.scored === "") return { has: false, value: "", raw: 0 };
  return { has: true, value: m.scored, raw: N(m.scored) };
}
function faTotalRaw(M: Record<string, any>, c: string, bucket: string, subj: string, sid: string) {
  const g = (comp: string) => cellVal(M, [c, sid, bucket, comp, subj].join("|")).raw;
  return Math.round(((g("CT-1") + g("CT-2")) / 2 + g("UT") + g("HA")) * 100) / 100;
}
async function progressGetClassData(cls: string, bucket: string) {
  const c = clsCanon(cls);
  if (isPrimaryClass(c)) {
    const plans = await primaryPlanRowsForBucket(c, bucket);
    if (!plans.length) throw new Error(`No ${primaryExamNameForBucket(bucket)} schedule found for ${c}.`);
    const subjectMaxes: Record<string, number> = {};
    for (const plan of plans) {
      const subject = S(plan.subject), max = Number(plan.max_marks);
      if (!subject || !Number.isFinite(max) || max <= 0) {
        throw new Error(`Invalid maximum marks in ${c} · ${primaryExamNameForBucket(bucket)} schedule for ${subject || "an unnamed subject"}.`);
      }
      subjectMaxes[subject] = max;
    }
    const subjects = sortPrimarySubjects(Object.keys(subjectMaxes));
    const studentsRoster = await roster(c);
    const allMarks = await fetchAllRows(
      "exam_marks",
      "*",
      (q) => q.in("class", classVariants(c)).eq("bucket", bucket).eq("component", "DIRECT"),
      ["class", "student_id", "bucket", "component", "subject"]
    );
    const markMap: Record<string, any> = {};
    for (const mark of allMarks) {
      if (!subjectMaxes[S(mark.subject)]) continue;
      const key = S(mark.student_id) + "|" + S(mark.subject);
      markMap[key] = preferMark(markMap[key], mark, c);
    }
    const totalMax = subjects.reduce((sum, subject) => sum + subjectMaxes[subject], 0);
    const students = studentsRoster.map((student: any) => {
      const bySubject: Record<string, any> = {};
      const missingSubjects: string[] = [];
      let totalScored = 0, hasAny = false;
      for (const subject of subjects) {
        const mark = markMap[S(student.id) + "|" + subject];
        const absent = !!mark?.absent;
        const has = absent || (mark?.scored != null && S(mark.scored) !== "");
        const scored = has && !absent ? N(mark.scored) : (absent ? 0 : null);
        if (has) { hasAny = true; totalScored += scored || 0; }
        else missingSubjects.push(subject);
        const direct = {
          has,
          value: absent ? "Ab" : (has ? scored : ""),
          scored,
          absent,
          max: subjectMaxes[subject],
        };
        bySubject[subject] = {
          max: subjectMaxes[subject],
          Direct: direct,
          Tot: direct,
          cells: { Direct: direct, Tot: direct },
        };
      }
      const isComplete = missingSubjects.length === 0;
      const roundedTotal = Math.round(totalScored * 100) / 100;
      return {
        id: student.id,
        studentId: student.id,
        name: student.name,
        roll: student.roll,
        hasAny,
        isComplete,
        missingSubjects,
        subjects: bySubject,
        subjectOrder: subjects,
        totalScored: isComplete ? roundedTotal : null,
        totalMax,
        percent: isComplete && totalMax > 0 ? Math.round((roundedTotal / totalMax) * 10000) / 100 : null,
        status: isComplete ? "COMPLETE" : "INCOMPLETE",
      };
    });
    return {
      class: c,
      bucket,
      bucketLabel: primaryExamNameForBucket(bucket),
      isSA: isSA(bucket),
      isPrimary: true,
      subjects,
      subjectMaxes,
      colLabels: { Direct: "Marks", Tot: "Total" },
      maxPerSubject: totalMax,
      holisticParams: [],
      students,
    };
  }

  const sa = isSA(bucket);
  const subjects = await subjectsForClass(c);
  const r = await roster(c);
  // SA internal marks are calculated from earlier FA buckets. Load those
  // source rows together with the current SA exam marks; filtering only by
  // the selected SA bucket silently made the internal 20 marks equal zero.
  const sourceFaBuckets = bucket === "SA-1"
    ? ["FA-1", "FA-2"]
    : (bucket === "SA-2" ? FA_BUCKETS : []);
  const marksBuckets = sa ? [bucket, ...sourceFaBuckets] : [bucket];

  // Fetch every page. SA reports need both the current SA exam rows and the
  // earlier FA rows used for Internal(20); ordinary FA reports are paginated
  // too, because a large class can exceed the same 1,000-row response cap.
  const allMarks = await fetchAllRows(
    "exam_marks",
    "*",
    (q) => q.in("class", classVariants(c)).in("bucket", marksBuckets),
    ["class", "student_id", "bucket", "component", "subject"]
  );

  const M: Record<string, any> = {};
  for (const m of allMarks) {
    const key = [c, S(m.student_id), S(m.bucket), S(m.component), normSubject(S(m.subject))].join("|");
    M[key] = preferMark(M[key], m, c);
  }

  // holistic indicators shown as extra read-only columns (not part of the % total)
  const { data: holP } = await db.from("holistic_parameters").select("parameter, max_marks, sort_order").in("class", classVariants(c)).eq("bucket", bucket).order("sort_order");
  const holisticParams = (holP || []).map((p: any) => ({ parameter: p.parameter, max: N(p.max_marks) || 10 }));
  const { data: holM } = await db.from("holistic_marks").select("*").in("class", classVariants(c)).eq("bucket", bucket);
  const HM: Record<string, any> = {};
  for (const h of holM || []) HM[S(h.student_id) + "|" + h.parameter] = h;

  const colLabels = sa
    ? { Exam: `SA (${SA_MAX})`, Int: `Internal (${INTERNAL_MAX})`, Tot: `Total (${SA_MAX + INTERNAL_MAX})` }
    : (() => {
        const defs = faComponentDefs(bucket);
        return { CT1: `${defs[0].label} (${defs[0].max})`, CT2: `${defs[1].label} (${defs[1].max})`, UT: `${defs[2].label} (${defs[2].max})`, HA: `${defs[3].label} (${defs[3].max})`, Tot: `Total (${FA_BUCKET_MAX})` };
      })();
  const maxPerSubject = sa ? (SA_MAX + INTERNAL_MAX) : FA_BUCKET_MAX;

  const students = r.map((s: any) => {
    let hasAny = false, totalScored = 0;
    const bySubject: Record<string, any> = {};
    for (const subj of subjects) {
      const cells: Record<string, any> = {};
      let tot = 0, totHas = false;
      if (sa) {
        const exam = cellVal(M, [c, s.id, bucket, "SA", subj].join("|"));
        const faBuckets = bucket === "SA-1" ? ["FA-1", "FA-2"] : FA_BUCKETS;
        const div = bucket === "SA-1" ? 5 : 10;
        let sum = 0; for (const fb of faBuckets) sum += faTotalRaw(M, c, fb, subj, s.id);
        const intVal = Math.round((sum / div) * 100) / 100;
        cells.Exam = exam; cells.Int = { has: true, value: intVal };
        tot = (exam.has ? exam.raw : 0) + intVal; totHas = exam.has;
      } else {
        cells.CT1 = cellVal(M, [c, s.id, bucket, "CT-1", subj].join("|"));
        cells.CT2 = cellVal(M, [c, s.id, bucket, "CT-2", subj].join("|"));
        cells.UT = cellVal(M, [c, s.id, bucket, "UT", subj].join("|"));
        cells.HA = cellVal(M, [c, s.id, bucket, "HA", subj].join("|"));
        tot = faTotalRaw(M, c, bucket, subj, s.id);
        totHas = cells.CT1.has || cells.CT2.has || cells.UT.has || cells.HA.has;
      }
      cells.Tot = { has: totHas, value: totHas ? tot : "" };
      if (totHas) { hasAny = true; totalScored += tot; }
      bySubject[subj] = cells;
    }
    const holistic: Record<string, any> = {};
    for (const p of holisticParams) {
      const h = HM[s.id + "|" + p.parameter];
      holistic[p.parameter] = h ? { has: true, value: h.scored ?? "" } : { has: false, value: "" };
    }
    const totalMax = subjects.length * maxPerSubject;
    const percent = (totalMax > 0 && hasAny) ? Math.round((totalScored / totalMax) * 1000) / 10 : 0;
    return {
      id: s.id, roll: s.roll, name: s.name, hasAny, subjects: bySubject, holistic,
      totalScored: Math.round(totalScored * 100) / 100, totalMax, percent, grade: hasAny ? gradeFor(percent) : "-",
    };
  });

  return { class: c, bucket, isSA: sa, subjects, colLabels, maxPerSubject, holisticParams, students };
}

/* ---------------------------------------------------------------------------
   SCHEDULE / OVERVIEW / CALENDAR (exam_plan: dates + syllabus per class+subject)
   ------------------------------------------------------------------------ */
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayName = (iso: string) => { if (!iso) return ""; const d = new Date(iso + "T00:00:00"); return isNaN(d.getTime()) ? "" : DAY[d.getDay()]; };
function planStatus(e: any) {
  if (e.exam_date && e.exam_date < today()) return "COMPLETED";
  if (!e.exam_date) return "PENDING_DATE";
  if (!S(e.syllabus)) return "PENDING_SYLLABUS";
  return "SCHEDULED";
}
async function examGetScheduleFilters() {
  const { data } = await db.from("exam_plan").select("exam_name, class");
  const names = new Set<string>(), classes = new Set<string>();
  for (const r of data || []) { if (r.exam_name) names.add(r.exam_name); if (r.class) classes.add(clsCanon(r.class)); }
  return { examNames: [...names].sort(), classes: [...classes].sort((a, b) => gw(a) - gw(b)) };
}
async function examGetScheduleTable(examName: string, className: string) {
  let qb = db.from("exam_plan").select("*");
  if (examName) qb = qb.eq("exam_name", examName);
  if (className) qb = qb.in("class", classVariants(className));
  const { data } = await qb.order("exam_date").order("class").order("subject");
  return (data || []).map((e: any) => ({
    rowId: e.id, grade: clsCanon(e.class), gradeLabel: clsCanon(e.class), subject: e.subject, examName: e.exam_name,
    date: e.exam_date || "", day: e.day || dayName(e.exam_date || ""), syllabus: e.syllabus || "",
    marks: e.max_marks ?? "", max: e.max_marks ?? "", status: planStatus(e),
  }));
}
async function examBulkSaveSchedule(updates: any[]) {
  let saved = 0;
  for (const u of updates || []) {
    const patch: any = {};
    if ("date" in u) patch.exam_date = S(u.date) || null;
    if ("marks" in u) patch.max_marks = S(u.marks) !== "" ? Number(u.marks) : null;
    if ("syllabus" in u) patch.syllabus = S(u.syllabus) || null;
    const { error } = await db.from("exam_plan").update(patch).eq("id", u.rowId);
    if (!error) saved++;
  }
  return { success: true, saved };
}
async function getAdminExamCalendarPayload(month: string) {
  const [y, m] = month.split("-").map((x) => parseInt(x, 10));
  const first = `${y}-${String(m).padStart(2, "0")}-01`;
  const last = `${y}-${String(m).padStart(2, "0")}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
  const { data } = await db.from("exam_plan").select("*").gte("exam_date", first).lte("exam_date", last).not("exam_date", "is", null);
  const events: Record<string, any[]> = {};
  for (const e of data || []) (events[e.exam_date] ??= []).push({ grade: clsCanon(e.class), gradeLabel: clsCanon(e.class), subject: e.subject, examName: e.exam_name, marks: e.max_marks });
  return { events };
}
async function getAdminExamsForDate(date: string) {
  const { data } = await db.from("exam_plan").select("*").eq("exam_date", S(date)).order("class").order("subject");
  return (data || []).map((e: any) => ({ rowId: e.id, grade: clsCanon(e.class), gradeLabel: clsCanon(e.class), subject: e.subject, examName: e.exam_name, syllabus: e.syllabus || "", marks: e.max_marks ?? "" }));
}
async function getAdminExamSummaryStats() {
  const { data } = await db.from("exam_plan").select("exam_date, syllabus");
  const rows = data || []; const t = today();
  return {
    todayCount: rows.filter((r: any) => r.exam_date === t).length,
    scheduled: rows.filter((r: any) => planStatus(r) === "SCHEDULED").length,
    pendingDate: rows.filter((r: any) => planStatus(r) === "PENDING_DATE").length,
    pendingSyllabus: rows.filter((r: any) => planStatus(r) === "PENDING_SYLLABUS").length,
    completed: rows.filter((r: any) => planStatus(r) === "COMPLETED").length,
  };
}

/* ---------------------------------------------------------------------------
   TEACHER TRACKER — upcoming exams, calendar, syllabus assignment
   ------------------------------------------------------------------------ */
// The teacher's own schedule rows: Grades 6-10 plus Nursery-Grade 5 subjects
// they teach in the live timetable.
function plansForTeacher(ctx: TeacherCtx, plans: any[]) {
  const wanted = ctxWanted(ctx);
  return plans.filter((e: any) => wanted.has(clsCanon(e.class) + "|" + normSubject(S(e.subject))));
}
async function planForTeacher(user: string) {
  const ctx = await teacherCtx(user);
  return plansForTeacher(ctx, await plansForClasses(ctxClasses(ctx)));
}
function upcomingFrom(rows: any[]) {
  const t = new Date(today());
  const grouped: Record<string, any> = {};
  for (const e of rows) {
    if (!e.exam_date) continue;
    const d = new Date(e.exam_date);
    const daysLeft = Math.round((+d - +t) / 86400000);
    if (daysLeft < 0) continue;
    const key = clsCanon(e.class) + "|" + normSubject(S(e.subject));
    if (!grouped[key] || daysLeft < grouped[key].daysLeft) grouped[key] = { grade: clsCanon(e.class), subject: normSubject(S(e.subject)), daysLeft, allCompleted: false, dateStr: e.exam_date };
  }
  return Object.values(grouped).sort((a: any, b: any) => a.daysLeft - b.daysLeft).slice(0, 12);
}
function calendarFrom(rows: any[], month: string) {
  const pref = month + "-";
  const events: Record<string, any[]> = {};
  for (const e of rows) if (e.exam_date && String(e.exam_date).startsWith(pref))
    (events[e.exam_date] ??= []).push({ rowId: e.id, examName: e.exam_name, grade: clsCanon(e.class), subject: normSubject(S(e.subject)), syllabus: e.syllabus || "", dayName: e.day || dayName(e.exam_date), completed: e.exam_date < today() });
  return { events };
}
function assignedFrom(rows: any[]) {
  return rows.map((e: any) => ({
    rowId: e.id, examName: e.exam_name, grade: clsCanon(e.class), gradeLabel: clsCanon(e.class), subject: normSubject(S(e.subject)),
    date: e.exam_date || "", marks: e.max_marks ?? "", isCompleted: e.exam_date ? e.exam_date < today() : false,
    hasSyllabus: !!S(e.syllabus), lessons: S(e.syllabus) ? S(e.syllabus).split(";").map((x: string) => x.trim()).filter(Boolean) : [],
  }));
}
async function getTeacherUpcomingExamsSummary(user: string) { return upcomingFrom(await planForTeacher(user)); }
async function getTeacherExamCalendarPayload(user: string, month: string) { return calendarFrom(await planForTeacher(user), month); }
async function getTeacherAssignedExamsForSyllabus(user: string) { return assignedFrom(await planForTeacher(user)); }

/* Everything the staff Examinations page (and the teacher home card) shows on
   opening, in ONE call. Previously the browser made 6 calls plus one more for
   every class, subject and test. Read-only. A part that cannot be read is null,
   so the other sections still appear. */
async function getTeacherExamsHome(user: string, month: string) {
  const ctx = await teacherCtx(user);
  const [plans, locks] = await Promise.all([plansForClasses(ctxClasses(ctx)), allLocks()]);
  const rows = plansForTeacher(ctx, plans);
  const marksOptions = buildTeacherExamOptions(ctx, plans, locks);
  let marksStatus: Record<string, boolean | null> | null = null;
  try { marksStatus = await marksStatusFor(marksOptions.options, plans); } catch (_) { marksStatus = null; }
  const lockRows: Record<string, Record<string, boolean>> = {};
  for (const r of locks) if (BUCKET_SEQ.includes(r.bucket)) (lockRows[clsCanon(r.class)] ??= {})[r.bucket] = !!r.locked;
  return {
    assigned: assignedFrom(rows),
    upcoming: upcomingFrom(rows),
    calendar: month ? calendarFrom(rows, month) : null,
    locks: { buckets: BUCKET_SEQ, rows: Object.keys(lockRows).sort((a, b) => gw(a) - gw(b)).map((c) => ({ class: c, locks: lockRows[c] })) },
    marksOptions,
    marksStatus,
  };
}
async function teacherAddExamSyllabus(rowId: any, lessons: any[], _user: string) {
  const { error } = await db.from("exam_plan").update({ syllabus: (lessons || []).join("; ") }).eq("id", rowId);
  if (error) throw new Error(error.message);
  return { success: true };
}

/* =============================================================================
   HANDLERS + server
   ============================================================================= */
const HANDLERS: Record<string, (a: any[], who: any) => Promise<any>> = {
  // academic — admin
  marksGetHighSchoolClasses: () => hsClasses(),
  marksGetAcademicClasses: () => marksGetAcademicClasses(),
  marksGetAdminExamOptions: (a) => marksGetAdminExamOptions(S(a[0])),
  marksGetClassGrid: (a) => marksGetClassGrid(S(a[0]), S(a[1]), S(a[2])),
  marksSaveBulk: (a) => marksSaveBulk(a[0]),
  marksSetLock: (a) => setLock(S(a[0]), S(a[1]), !!a[2], S(a[3])),

  // locks (shared: academic + holistic use the SAME class+bucket lock)
  getHolisticLockState: (a) => getLockState(S(a[0]), S(a[1])),
  holisticSetLock: (a) => setLock(S(a[0]), S(a[1]), !!a[2], S(a[3])),
  locksGetMatrix: () => locksGetMatrix(),
  locksSetBucket: (a) => setLock(S(a[0]), S(a[1]), !!a[2], S(a[3])),

  // academic — teacher
  marksGetTeacherExamOptions: (a) => marksGetTeacherExamOptions(S(a[0])),
  marksGetGrid: (a) => marksGetGrid(S(a[0]), S(a[1]), S(a[2]), S(a[3])),

  // holistic — teacher
  getHolisticBuckets: (a) => getHolisticBuckets(S(a[0])),
  getHolisticAssignments: (a) => getHolisticAssignments(S(a[0]), S(a[1]), S(a[2])),
  getHolisticStudents: (a) => getHolisticStudents(S(a[0]), S(a[1]), S(a[2])),
  saveHolisticMarks: (a) => saveHolisticMarks(a[0]),
  runHolisticAutoAttendance: (a) => runHolisticAutoAttendance(S(a[0]), S(a[1]), S(a[2])),

  // holistic — admin management
  holisticListClasses: () => holisticListClasses(),
  holisticListTeachers: () => holisticListTeachers(),
  holisticParamsForClass: (a) => holisticParamsForClass(S(a[0])),
  holisticParamSave: (a, w) => holisticParamSave(a[0], (w && w.name) || "Admin"),
  holisticParamDelete: (a) => holisticParamDelete(S(a[0]), S(a[1]), S(a[2])),

  // syllabus master + exam CRUD
  getSyllabusMasterLessons: (a) => getSyllabusMasterLessons(S(a[0]), S(a[1])),
  getAdminSubjectsForGrade: (a) => getAdminSubjectsForGrade(S(a[0])),
  getExamNamePresets: () => getExamNamePresets(),
  createAdminExam: (a) => createAdminExam(a[0]),
  updateAdminExam: (a) => updateAdminExam(a[0], a[1]),
  deleteAdminExam: (a) => deleteAdminExam(a[0]),
  getAdminExamById: (a) => getAdminExamById(a[0]),

  // reports
  progressGetClasses: () => progressGetClasses(),
  progressGetBucketList: (a) => progressGetBucketList(S(a[0])),
  progressGetClassData: (a) => progressGetClassData(S(a[0]), S(a[1])),

  // overview / schedule / calendar
  getAdminExamSummaryStats: () => getAdminExamSummaryStats(),
  getAdminExamCalendarPayload: (a) => getAdminExamCalendarPayload(S(a[0])),
  getAdminExamsForDate: (a) => getAdminExamsForDate(S(a[0])),
  examGetScheduleFilters: () => examGetScheduleFilters(),
  examGetScheduleTable: (a) => examGetScheduleTable(S(a[0]), S(a[1])),
  examBulkSaveSchedule: (a) => examBulkSaveSchedule(a[0]),

  // teacher tracker
  getTeacherExamsHome: (a) => getTeacherExamsHome(S(a[0]), S(a[1])),
  getTeacherUpcomingExamsSummary: (a) => getTeacherUpcomingExamsSummary(S(a[0])),
  getTeacherExamCalendarPayload: (a) => getTeacherExamCalendarPayload(S(a[0]), S(a[1])),
  getTeacherAssignedExamsForSyllabus: (a) => getTeacherAssignedExamsForSyllabus(S(a[0])),
  teacherAddExamSyllabus: (a) => teacherAddExamSyllabus(a[0], a[1], S(a[2])),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return errJson("POST only");
  let body: any;
  try { body = await req.json(); } catch { return errJson("Invalid JSON body"); }
  const fn = body.fn; const args = body.args || [];
  const h = HANDLERS[fn];
  if (!h) return errJson("Unknown function: " + fn);
  try {
    const token = (req.headers.get("x-session-token") || "").trim();
    const who = token ? (await db.rpc("whoami", { p_token: token })).data : null;
    if (!who) return errJson("Not signed in or session expired.");
    return okJson(await h(args, who));
  } catch (e) {
    return errJson(String((e as any)?.message || e));
  }
});
