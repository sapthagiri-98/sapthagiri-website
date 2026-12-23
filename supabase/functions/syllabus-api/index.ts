// =========================================================================
// Supabase Edge Function: syllabus-api   (v4.1 — Gemini-wired)
// Same as the v4 you deployed, EXCEPT the optional AI layer now calls Google
// Gemini directly (the model your old Apps Script used) instead of an
// OpenAI-style endpoint. Everything else — the STRICT SUBJECT MATCHER,
// pagination, ID-based Manual keys, bulk management audit — is unchanged.
//
// Deploy: Edge Functions → syllabus-api → Via Editor → paste this whole file → Deploy.
// Secrets (Project → Settings → Edge Functions):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   (auto)
//   SYLLABUS_GEMINI_KEY   = <your Google Generative Language API key>   (or GEMINI_API_KEY)
//   SYLLABUS_GEMINI_MODEL = gemini-3.1-flash-lite   (optional override)
// AI is OPTIONAL: if the key is unset, tracking still works; only the Telugu
// translate / explain buttons return a friendly "not configured" message.
// =========================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createAssessmentService } from "../_shared/assessment-service.ts";
import { spokenStatusFromRows, computeSpokenStatus, filterLegacySyncPayload } from "./spoken-status.ts";
import { createSpokenService, SPOKEN_BUCKET } from "./spoken-service.ts";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false }, db: { schema: "app" } });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-session-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "7200", // the browser may reuse its permission check for 2 hours
  "Content-Type": "application/json",
};
const okJson  = (data: unknown) => new Response(JSON.stringify({ ok: true,  data }),  { headers: CORS });
const errJson = (e: string)     => new Response(JSON.stringify({ ok: false, error: e }), { headers: CORS });

const S = (v: any) => (v == null ? "" : String(v)).trim();
const numText = (v: any) => S(v).replace(/\.0+$/, "");

function syllabusLessonNoValue(value: any): number {
  const match = S(value).match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : NaN;
}
function compareSyllabusLessons(a: any, b: any): number {
  const an = syllabusLessonNoValue(a.lesson_no), bn = syllabusLessonNoValue(b.lesson_no);
  if (Number.isFinite(an) && Number.isFinite(bn) && an !== bn) return an - bn;
  if (Number.isFinite(an) !== Number.isFinite(bn)) return Number.isFinite(an) ? -1 : 1;
  const as = Number(a.sort_order), bs = Number(b.sort_order);
  return (Number.isFinite(as) ? as : 999999999) - (Number.isFinite(bs) ? bs : 999999999) || S(a.name).localeCompare(S(b.name));
}

const today = () => new Date().toISOString().slice(0, 10);

function normalizeManualState(value: any): "TRUE" | "IN_PROGRESS" | "FALSE" {
  if (value === true) return "TRUE";
  const state = S(value).toUpperCase().replace(/[\s-]+/g, "_");
  if (state === "TRUE" || state === "DONE" || state === "COMPLETED") return "TRUE";
  if (state === "IN_PROGRESS" || state === "INPROGRESS") return "IN_PROGRESS";
  return "FALSE";
}

// ---- class-format bridge -------------------------------------------------
// hw_timetable stores high-school classes as bare "7".."10", but
// syllabus_lessons/tasks store "Grade 7".."Grade 10" (and Nursery/LKG/UKG).
// This returns every plausible spelling so .in("class", …) matches regardless
// of which convention produced the value. Used for ALL class filters below.
function classVariants(grade: any): string[] {
  const raw = S(grade);
  const set = new Set<string>([raw, numText(raw), raw.toUpperCase(), raw.toLowerCase()]);
  const n = gradeToNumber(grade);
  if (n !== null) {
    const sN = String(n);
    set.add(sN);
    set.add(("0" + n).slice(-2));           // "01", "07"
    set.add(sN + ".0");

    // Grade forms with all casings
    set.add("Grade " + n); set.add("Grade-" + n); set.add("Grade" + n);
    set.add("GRADE " + n); set.add("GRADE-" + n); set.add("GRADE" + n);
    set.add("grade " + n); set.add("grade-" + n); set.add("grade" + n);

    // Class forms with all casings
    set.add("Class " + n); set.add("Class-" + n); set.add("Class" + n);
    set.add("CLASS " + n); set.add("CLASS-" + n); set.add("CLASS" + n);
    set.add("class " + n); set.add("class-" + n); set.add("class" + n);

    // Ordinal forms (1st, 2nd, etc.)
    const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as any)[n % 10] || "th";
    const ordinal = String(n) + suffix;
    const ordinalU = ordinal.toUpperCase();
    set.add(ordinal); set.add(ordinalU); set.add(ordinal.toLowerCase());

    // Ordinal + Class / Grade (e.g. "1st Class", "1ST CLASS", "1st Grade")
    set.add(ordinal + " Class"); set.add(ordinalU + " CLASS"); set.add(ordinal.toLowerCase() + " class");
    set.add(ordinal + "-Class"); set.add(ordinalU + "-CLASS"); set.add(ordinal.toLowerCase() + "-class");
    set.add(ordinal + " Grade"); set.add(ordinalU + " GRADE"); set.add(ordinal.toLowerCase() + " grade");
    set.add(ordinal + "-Grade"); set.add(ordinalU + "-GRADE"); set.add(ordinal.toLowerCase() + "-grade");

    // Class / Grade + Ordinal (e.g. "Class 1st", "Grade 1st")
    set.add("Class " + ordinal); set.add("CLASS " + ordinalU); set.add("Class-" + ordinal); set.add("CLASS-" + ordinalU);
    set.add("Grade " + ordinal); set.add("GRADE " + ordinalU); set.add("Grade-" + ordinal); set.add("GRADE-" + ordinalU);
  } else {
    // pre-primary: cover common casings of Nursery/LKG/UKG
    const u = raw.toUpperCase();
    set.add(u); set.add(raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase());
    set.add(raw.toLowerCase());
  }
  return [...set].filter(Boolean);
}

// =========================================================================
// STRICT SUBJECT MATCHER (Telangana State + JEE-NEET Foundation)
// Ported verbatim from the legacy Apps Script matchesSyllabusRow_.
// =========================================================================
function normSubjKey(v: any): string {
  return S(v).toLowerCase().replace(/\s+/g, "");
}
function gradeToNumber(v: any): number | null {
  const s = S(v).toLowerCase().replace(/\s+/g, "");
  const cleaned = s.replace(/^grade-?/, "").replace(/^class-?/, "").replace(/class$/, "").replace(/grade$/, "");
  const num = parseFloat(cleaned);
  if (!isNaN(num) && isFinite(num)) return Math.floor(num);
  return null;
}
function isJeeStrand(subKey: string): boolean {
  return subKey === "physics" || subKey === "chemistry" || subKey === "biology";
}
function classesEqual(a: any, b: any): boolean {
  const na = gradeToNumber(a), nb = gradeToNumber(b);
  if (na !== null && nb !== null) return na === nb;
  return normSubjKey(a) === normSubjKey(b);
}
function matchesSyllabusRow(teacherSubject: string, grade: any, rowSubject: string, rowStrand: string): boolean {
  const ts = normSubjKey(teacherSubject);
  const b = normSubjKey(rowSubject);
  const f = normSubjKey(rowStrand);

  // Spoken English and Spoken Skills are treated as the same subject
  if (ts === "spokenenglish" || ts === "spokenskills") {
    return b === "spokenenglish" || b === "spokenskills";
  }

  // Problem Solving synonyms (PS, Problem Solving, Problem Skills)
  if (ts === "ps" || ts === "problemsolving" || ts === "problemsolving(ps)" || ts === "problemskills") {
    if (b === "ps" || b === "problemsolving" || b === "problemsolving(ps)" || b === "problemskills") {
      return true;
    }
  }

  // Telugu language matching:
  // Handles "1st Telugu", "Telugu", "Telugu (SL)", "Telugu (FL)", "Telugu SL", "Telugu FL", etc.
  if (ts === "telugu" || ts === "1sttelugu" || ts.includes("telugu")) {
    if (b === "telugu" || b === "1sttelugu" || b.includes("telugu")) {
      return true;
    }
  }

  const gNum = gradeToNumber(grade);
  if (gNum !== null && gNum >= 6 && gNum <= 10) {
    if (ts === "maths" || ts === "maths-1") return (b === "maths" || b === "maths-1") && f !== "maths-2";
    // Maths-2 exists in two valid legacy shapes:
    //   1) subject="Maths", strand_subject="Maths-2"
    //   2) subject="Maths-2", strand_subject=NULL
    // Match both without leaking Maths-1 rows into the Maths-2 tracker.
    if (ts === "maths-2") return f === "maths-2" || (!f && b === "maths-2");
  }
  if (gNum === 6 || gNum === 7) {
    if (ts === "science") return b === "science";
    return b === ts;
  }
  if (gNum === 8 || gNum === 9 || gNum === 10) {
    if (isJeeStrand(ts)) {
      if (f) return f === ts;
      return b === ts;
    }
    return b === ts && !f;
  }
  return b === ts;
}

// ---- paginated fetch: PostgREST caps a single select() at 1000 rows. ----
async function fetchAll(table: string, columns: string, build?: (q: any) => any): Promise<any[]> {
  const PAGE = 1000, AT_ONCE = 8;
  const page = async (n: number): Promise<any[]> => {
    let q = db.from(table).select(columns);
    if (build) q = build(q);
    const { data, error } = await q.range(n * PAGE, n * PAGE + PAGE - 1);
    if (error) throw new Error(error.message);
    return data || [];
  };
  // First page alone (most reads need only one), then the rest several at a time, kept in order.
  const all = await page(0);
  if (all.length < PAGE) return all;
  for (let n = 1; ; n += AT_ONCE) {
    const batch = await Promise.all(Array.from({ length: AT_ONCE }, (_, i) => page(n + i)));
    for (const rows of batch) { all.push(...rows); if (rows.length < PAGE) return all; }
  }
}

// ---- resolve a teacher's raw name via alias ----
async function resolveTeacherNames(rawOrReal: string): Promise<string[]> {
  const clean = S(rawOrReal)
    .replace(/^(?:MR\.|MRS\.|MS\.|DR\.|SIR|MADAM)\s+/i, "")
    .replace(/\s+(?:SIR|MADAM)$/i, "")
    .trim();

  const names = new Set<string>([clean, S(rawOrReal)]);
  const lower = clean.toLowerCase();

  // Known phonetic and ERP spelling variants
  if (lower === "sathish" || lower === "satish") {
    names.add("Sathish");
    names.add("Satish");
  }
  if (lower === "knr" || lower.includes("narsimha")) {
    names.add("KNR");
    names.add("Narsimha Reddy Kasireddy");
    names.add("Narsimha Reddy");
  }
  if (lower === "santosh" || lower === "santhosh") {
    names.add("Santosh");
    names.add("Santhosh");
  }
  if (lower.startsWith("srinivas")) {
    names.add("Srinivas");
    names.add("Srinivas Kodipunjula");
    names.add("Srinivas Pulloori");
    names.add("Srinivas Vallakati");
  }
  if (lower.startsWith("ramana")) {
    names.add("Ramana Prasad");
    names.add("Ramana");
  }

  try {
    const { data: u } = await db.from("users").select("id,name").ilike("name", clean).maybeSingle();
    if (u) {
      names.add(S(u.name));
      const { data: aliases } = await db.from("teacher_aliases").select("alias_name").eq("user_id", u.id);
      for (const a of aliases || []) if (S(a.alias_name)) names.add(S(a.alias_name));
    } else {
      const { data: alias } = await db.from("teacher_aliases").select("user_id").ilike("alias_name", clean).maybeSingle();
      if (alias?.user_id) {
        const { data: u2 } = await db.from("users").select("name").eq("id", alias.user_id).maybeSingle();
        if (u2) names.add(S(u2.name));
        const { data: aliases2 } = await db.from("teacher_aliases").select("alias_name").eq("user_id", alias.user_id);
        for (const a of aliases2 || []) if (S(a.alias_name)) names.add(S(a.alias_name));
      }
    }
  } catch (_) {}

  return [...names].filter(Boolean);
}

// =========================================================================
// TEACHER
// =========================================================================
async function getTeacherClassSubjects(teacher: string) {
  const names = await resolveTeacherNames(teacher);
  if (!names.length) return [];

  let q = db.from("hw_timetable").select("class, subject").eq("is_activity", false);
  if (names.length === 1) {
    q = q.ilike("teacher_name", `%${names[0]}%`);
  } else {
    const orFilter = names.map((v) => `teacher_name.ilike.%${v}%`).join(",");
    q = q.or(orFilter);
  }

  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const seen = new Set<string>(); const out: any[] = [];
  for (const r of data || []) {
    const key = numText(r.class) + "|" + S(r.subject);
    if (seen.has(key)) continue; seen.add(key);
    out.push({ className: numText(r.class), subject: S(r.subject) });
  }
  return out;
}

async function getSyllabusAndPlansCatalog(grade: string, subject: string, _teacher: string) {
  const variants = classVariants(grade);
  const { data: allForClass, error } = await db.from("syllabus_lessons")
    .select("*").in("class", variants).order("sort_order").order("lesson_no");
  if (error) throw new Error(error.message);
  const lessonRows = (allForClass || []).filter((l: any) =>
    matchesSyllabusRow(subject, grade, l.subject, l.strand_subject)).sort(compareSyllabusLessons);

  const astragen = lessonRows.filter((l: any) => l.item_type === "AstraGen");
  const spokenLessons = lessonRows.filter((l: any) => l.item_type === "SpokenEnglish");
  const manualIds = lessonRows
    .filter((l: any) => l.item_type !== "AstraGen" && l.item_type !== "SpokenEnglish")
    .map((l: any) => l.id);

  // Spoken English: status is DERIVED from the checklist tasks (never from a
  // separately stored progress row), so ticks and status can never disagree.
  const spokenStatusByKey: Record<string, ReturnType<typeof spokenStatusFromRows>> = {};
  // The four task/progress reads below do not depend on each other, so they run together.
  const readSpoken = async () => { if (spokenLessons.length) {
    const bySubj: Record<string, { classes: Set<string>; names: string[] }> = {};
    for (const l of spokenLessons) {
      const g = (bySubj[l.subject] ??= { classes: new Set(), names: [] });
      g.classes.add(l.class); g.names.push(l.name);
    }
    const rowsByKey: Record<string, any[]> = {};
    await Promise.all(Object.entries(bySubj).map(async ([realSubj, g]) => {
      const taskRows = await fetchAll("syllabus_session_tasks", "class, lesson_name, task_key, content, checked",
        (q) => q.in("class", [...g.classes]).eq("subject", realSubj).in("lesson_name", g.names));
      for (const t of taskRows) (rowsByKey[`${t.class}|${realSubj}|${t.lesson_name}`] ??= []).push(t);
    }));
    for (const l of spokenLessons) {
      const k = `${l.class}|${l.subject}|${l.name}`;
      spokenStatusByKey[k] = spokenStatusFromRows(rowsByKey[k] || []);
    }
  } };

  // group by the lesson's OWN stored (class, subject) so downstream task
  // queries use the exact strings the tasks were written with.
  const astragenBySubject: Record<string, { classes: Set<string>; names: string[] }> = {};
  for (const l of astragen) {
    const g = (astragenBySubject[l.subject] ??= { classes: new Set(), names: [] });
    g.classes.add(l.class); g.names.push(l.name);
  }

  const taskAgg: Record<string, { total: number; done: number }> = {};
  const uniqTasks: Record<string, Map<string, boolean>> = {};
  const readAstragen = () => Promise.all(Object.entries(astragenBySubject).map(async ([realSubj, g]) => {
    const taskRows = await fetchAll("syllabus_session_tasks", "lesson_name, session_name, content, checked",
      (q) => q.in("class", [...g.classes]).eq("subject", realSubj).in("lesson_name", g.names));
    // The lesson window shows one task per session + identical text (ticked if any copy is ticked).
    // Count progress the same way, so duplicate stored rows cannot hold a finished lesson below 100%.
    for (const t of taskRows) {
      const m = (uniqTasks[t.lesson_name] ??= new Map<string, boolean>());
      const k = S(t.session_name) + "||" + S(t.content).replace(/\s+/g, " ").trim();
      m.set(k, !!m.get(k) || !!t.checked);
    }
  }));

  // Manual lessons keep their Pending / In progress / Done buttons. When session tasks exist for one,
  // the page also offers "View Sessions" (a flag only: no task totals, so nothing else about the lesson changes).
  const manualHasSessions = new Set<string>();
  const readManual = async () => {
    const manualBySubject: Record<string, { classes: Set<string>; names: string[] }> = {};
    for (const l of lessonRows) {
      if (l.item_type === "AstraGen" || l.item_type === "SpokenEnglish") continue;
      const g = (manualBySubject[l.subject] ??= { classes: new Set(), names: [] });
      g.classes.add(l.class); g.names.push(l.name);
    }
    await Promise.all(Object.entries(manualBySubject).map(async ([realSubj, g]) => {
      try {
        const rows = await fetchAll("syllabus_session_tasks", "class, lesson_name",
          (q) => q.in("class", [...g.classes]).eq("subject", realSubj).in("lesson_name", g.names));
        for (const t of rows) manualHasSessions.add(`${t.class}|${realSubj}|${t.lesson_name}`);
      } catch (_e) { /* the flag is optional: never block the lesson list */ }
    }));
  };

  const progByKey: Record<string, any> = {};
  const readProgress = async () => { if (manualIds.length) {
    const keys = manualIds.map((id: any) => "LESSON::" + id);
    const { data: progRows } = await db.from("syllabus_lesson_progress").select("task_key, state").in("task_key", keys);
    for (const p of progRows || []) progByKey[p.task_key] = p;
  } };
  await Promise.all([readSpoken(), readAstragen(), readManual(), readProgress()]);
  for (const [ln, m] of Object.entries(uniqTasks)) {
    let done = 0; for (const v of m.values()) if (v) done++;
    taskAgg[ln] = { total: m.size, done };
  }

  const out: any[] = [];
  for (const l of lessonRows) {
    if (l.item_type === "SpokenEnglish") {
      const st = spokenStatusByKey[`${l.class}|${l.subject}|${l.name}`] || computeSpokenStatus(0, 0);
      out.push({
        type: "SpokenEnglish", name: l.name, lessonNo: l.lesson_no, sortOrder: l.sort_order,
        driveLink: l.drive_link, totalTasks: st.total, completedTasks: st.done,
        currentState: st.state, statusLabel: st.label, pct: st.pct,
      });
    } else if (l.item_type === "AstraGen") {
      const agg = taskAgg[l.name] || { total: 0, done: 0 };
      out.push({
        type: "AstraGen", name: l.name, lessonNo: l.lesson_no, sortOrder: l.sort_order, targetMonth: l.target_month,
        driveLink: l.drive_link, totalTasks: agg.total, completedTasks: agg.done,
        currentState: agg.total > 0 && agg.done === agg.total ? "TRUE" : (agg.done > 0 ? "IN_PROGRESS" : "FALSE"),
      });
    } else {
      const taskKey = "LESSON::" + l.id;
      const prog = progByKey[taskKey];
      out.push({
        type: "Manual", name: l.name, lessonNo: l.lesson_no, sortOrder: l.sort_order, targetMonth: l.target_month,
        driveLink: l.drive_link, taskKey, currentState: normalizeManualState(prog?.state),
        ...(manualHasSessions.has(`${l.class}|${l.subject}|${l.name}`) ? { hasSessions: true } : {}),
      });
    }
  }
  return out;
}

// returns { subject, classes[] } — the lesson's real stored subject AND the
// actual class strings it lives under (so task queries match exactly).
async function resolveLesson(grade: string, teacherSubject: string, lessonName: string): Promise<{ subject: string; classes: string[] }> {
  const variants = classVariants(grade);
  const { data: candidates } = await db.from("syllabus_lessons")
    .select("class, subject, strand_subject").in("class", variants).eq("name", lessonName);
  const match = (candidates || []).find((l: any) => matchesSyllabusRow(teacherSubject, grade, l.subject, l.strand_subject));
  if (match) return { subject: match.subject, classes: [match.class] };
  return { subject: teacherSubject, classes: variants };
}

async function extractTasksFromDrivePDF(grade: string, subject: string, lesson: string, _teacher: string) {
  const r = await resolveLesson(grade, subject, lesson);
  const { data, error } = await db.from("syllabus_session_tasks")
    .select("*").in("class", r.classes).eq("subject", r.subject).eq("lesson_name", lesson).order("session_name").order("task_num");
  if (error) throw new Error(error.message);
  const bySession: Record<string, any[]> = {};
  for (const t of data || []) {
    const list = (bySession[t.session_name] ??= []);
    const norm = S(t.content).replace(/\s+/g, " ").trim();
    const existing = list.find((x: any) => S(x.content).replace(/\s+/g, " ").trim() === norm);
    if (existing) {
      if (t.checked && !existing.checked) existing.checked = true;
    } else {
      list.push({
        taskKey: t.task_key, taskNum: t.task_num, content: t.content,
        telugu: t.telugu, checked: !!t.checked, notes: t.notes, sheetRow: 1,
      });
    }
  }
  return bySession;
}

async function saveTaskProgress(taskKey: string, checked: any, teacher: string, notes: string) {
  const key = S(taskKey);

  if (!key) {
    throw new Error("Missing task key.");
  }

  // AstraGen/session task.
  // syllabus_session_tasks uses task_key as the identifier and
  // checked as the persisted completion state.
  //
  // Do not reference id, notes, updated_by, or updated_at here.
  // Those columns are not present in the actual table schema.

  const { data: taskRows, error: taskLookupError } = await db
    .from("syllabus_session_tasks")
    .select("task_key, checked")
    .eq("task_key", key);

  if (taskLookupError) {
    throw new Error(taskLookupError.message);
  }

  if (taskRows && taskRows.length) {
    const newChecked = checked === true;

    // Some lessons store the same instruction more than once under different keys. The window shows them
    // as one task, so a tick / untick has to reach every identical copy, or it would look undone.
    let saveKeys: string[] = [key];
    if (!key.startsWith("SPOKEN::")) {
      try {
        const { data: me } = await db.from("syllabus_session_tasks")
          .select("class, subject, lesson_name, session_name, content").eq("task_key", key).limit(1);
        const r0 = (me || [])[0];
        if (r0) {
          const { data: sib } = await db.from("syllabus_session_tasks")
            .select("task_key, content").eq("class", r0.class).eq("subject", r0.subject)
            .eq("lesson_name", r0.lesson_name).eq("session_name", r0.session_name);
          const norm = (v: any) => S(v).replace(/\s+/g, " ").trim();
          const want = norm(r0.content);
          const ks = (sib || []).filter((x: any) => norm(x.content) === want).map((x: any) => S(x.task_key)).filter(Boolean);
          if (ks.length) saveKeys = [...new Set([key, ...ks])];
        }
      } catch (_e) { /* fall back to the single task */ }
    }

    const { data: savedRows, error: saveError } = await db
      .from("syllabus_session_tasks")
      .update({
        checked: newChecked
      })
      .in("task_key", saveKeys)
      .select("task_key, checked");

    if (saveError) {
      throw new Error(saveError.message);
    }

    if (
      !savedRows ||
      !savedRows.length ||
      savedRows.some((r: any) => !!r.checked !== newChecked)
    ) {
      throw new Error(
        "The task could not be verified after saving. Please try again."
      );
    }

    // Auto-update syllabus_lesson_progress for Spoken English when checklist tasks are updated.
    // If all tasks for that day's lesson are checked -> mark lesson "TRUE" (completed_on = today()).
    // If some are checked -> mark "IN_PROGRESS".
    // If none are checked -> mark "FALSE".
    if (key.startsWith("SPOKEN::")) {
      try {
        const { data: currentTask } = await db
          .from("syllabus_session_tasks")
          .select("class, subject, lesson_name")
          .eq("task_key", key)
          .maybeSingle();

        if (currentTask && currentTask.lesson_name) {
          const { data: siblingTasks } = await db
            .from("syllabus_session_tasks")
            .select("task_key, checked")
            .eq("class", currentTask.class)
            .eq("subject", currentTask.subject)
            .eq("lesson_name", currentTask.lesson_name);

          const totalSiblings = siblingTasks ? siblingTasks.length : 0;
          const checkedSiblings = siblingTasks ? siblingTasks.filter((s: any) => !!s.checked).length : 0;

          let targetState = "FALSE";
          if (totalSiblings > 0 && checkedSiblings === totalSiblings) {
            targetState = "TRUE";
          } else if (checkedSiblings > 0) {
            targetState = "IN_PROGRESS";
          }

          // Find the corresponding lesson in syllabus_lessons
          const { data: matchedLesson } = await db
            .from("syllabus_lessons")
            .select("id, class, subject, name")
            .eq("class", currentTask.class)
            .eq("subject", currentTask.subject)
            .eq("name", currentTask.lesson_name)
            .maybeSingle();

          if (matchedLesson && matchedLesson.id) {
            const lessonTaskKey = "LESSON::" + matchedLesson.id;
            const progressRow = {
              task_key: lessonTaskKey,
              class: matchedLesson.class,
              subject: matchedLesson.subject,
              lesson_name: matchedLesson.name,
              state: targetState,
              notes: S(notes) || "Spoken English Daily Checklist",
              completed_on: targetState === "TRUE" ? today() : null,
              updated_by: teacher || "Teacher",
              updated_at: new Date().toISOString()
            };

            const { data: existingProg } = await db
              .from("syllabus_lesson_progress")
              .select("task_key")
              .eq("task_key", lessonTaskKey)
              .limit(1);

            if (existingProg && existingProg.length) {
              await db
                .from("syllabus_lesson_progress")
                .update({
                  state: progressRow.state,
                  notes: progressRow.notes,
                  completed_on: progressRow.completed_on,
                  updated_by: progressRow.updated_by,
                  updated_at: progressRow.updated_at
                })
                .eq("task_key", lessonTaskKey);
            } else {
              await db
                .from("syllabus_lesson_progress")
                .upsert(progressRow, { onConflict: "class,subject,lesson_name" });
            }
          }
        }
      } catch (spokenErr) {
        console.warn("Spoken lesson progress auto-sync error:", spokenErr);
      }
    }

    return "Saved";
  }

  // Manual lesson progress.
  const state = normalizeManualState(checked);

  const idPart = key.startsWith("LESSON::")
    ? key.slice("LESSON::".length)
    : "";

  const lessonId = Number(idPart);

  if (!lessonId || Number.isNaN(lessonId)) {
    throw new Error("Unrecognized task key: " + key);
  }

  const { data: lesson, error: lessonError } = await db
    .from("syllabus_lessons")
    .select("class, subject, name")
    .eq("id", lessonId)
    .maybeSingle();

  if (lessonError) {
    throw new Error(lessonError.message);
  }

  if (!lesson) {
    throw new Error("Lesson not found for id " + lessonId);
  }

  const row = {
    task_key: key,
    class: lesson.class,
    subject: lesson.subject,
    lesson_name: lesson.name,
    state,
    notes: S(notes),
    completed_on: state === "TRUE" ? today() : null,
    updated_by: teacher,
    updated_at: new Date().toISOString()
  };

  // Prefer the stable lesson ID key when this lesson already has a progress
  // row. The old unconditional upsert by class/subject/name could overwrite a
  // different lesson's task_key when names collide.
  // Some older records may contain more than one row with the same task_key.
  // Do not use maybeSingle() here: it throws when duplicates exist, which
  // prevents teachers from updating a lesson even though the target is clear.
  // Read a single row only to decide whether this key already exists. The
  // update below intentionally applies the requested status to every row with
  // this same task_key; it does not delete, merge, or migrate any records.
  const { data: existingProgressRows, error: existingProgressError } = await db
    .from("syllabus_lesson_progress")
    .select("task_key")
    .eq("task_key", key)
    .limit(1);
  if (existingProgressError) throw new Error(existingProgressError.message);
  const existingProgress = existingProgressRows && existingProgressRows.length
    ? existingProgressRows[0]
    : null;

  let progressError: any = null;
  if (existingProgress) {
    const { error } = await db
      .from("syllabus_lesson_progress")
      .update({
        state: row.state,
        notes: row.notes,
        completed_on: row.completed_on,
        updated_by: row.updated_by,
        updated_at: row.updated_at
      })
      .eq("task_key", key);
    progressError = error;
  } else {
    const { error } = await db
      .from("syllabus_lesson_progress")
      .upsert(row, { onConflict: "class,subject,lesson_name" });
    progressError = error;
  }
  if (progressError) throw new Error(progressError.message);

  // Verify all rows for this task key. This is duplicate-tolerant and makes
  // sure a stale duplicate cannot leave the lesson appearing half-saved.
  const { data: verifiedRows, error: verifyError } = await db
    .from("syllabus_lesson_progress")
    .select("task_key, state")
    .eq("task_key", key);
  if (verifyError) throw new Error(verifyError.message);
  if (!verifiedRows || !verifiedRows.length || verifiedRows.some((v: any) => normalizeManualState(v.state) !== state)) {
    throw new Error("The lesson status was not saved under its lesson ID. Please refresh and try again.");
  }

  return "Saved";
}

// ---- OPTIONAL AI via Google Gemini (Telugu translation / explanation / checklist generation) -----
async function callAI(system: string, user: string): Promise<string | null> {
  const key = Deno.env.get("SYLLABUS_GEMINI_KEY") || Deno.env.get("GEMINI_API_KEY") || "";
  if (!key) return null;
  const modelOverride = Deno.env.get("SYLLABUS_GEMINI_MODEL");
  const models = modelOverride ? [modelOverride] : ["gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-3.8-flash"];
  const prompt = system ? (system + "\n\n" + user) : user;
  for (const model of models) {
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent";
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3 },
        }),
      });
      if (!resp.ok) continue;
      const j = await resp.json();
      const parts = j?.candidates?.[0]?.content?.parts || [];
      let out = S(parts.map((p: any) => p?.text || "").join(""));
      out = out.replace(/^```(?:json|html)?\s*/i, "").replace(/\s*```$/i, "").trim();
      if (out) return out;
    } catch (_e) { continue; }
  }
  return null;
}

/**
 * Generates exactly 4 actionable, teacher-friendly, natural Telugu checklist items
 * for a Spoken English lesson using Gemini API with intelligent pedagogical fallback.
 */
async function generateSpokenChecklistWithGemini(
  className: string,
  dayNum: number,
  lessonTitle: string,
  objective: string,
  activity?: string
): Promise<string[]> {
  const sys =
    "You are an expert bilingual English-Telugu pedagogy consultant for school teachers in Andhra Pradesh and Telangana. " +
    "Generate exactly 4 concise, teacher-friendly, actionable checklist items in clear, natural Telugu for a teacher during a Spoken English period. " +
    "Each item should describe a specific instructional action the teacher did during class (e.g. modelling sentences on board, conducting pair work, gentle error correction, encouraging shy students). " +
    "Keep key English terms (like sentence frames, question words, Pair Work, Role reversal) in Latin script for pedagogical clarity. " +
    "Return ONLY a strict JSON array of exactly 4 strings. No markdown, no preface, no extra commentary.";

  const userPrompt =
    `Class: ${className}\n` +
    `Day: ${dayNum}\n` +
    `Lesson Title: ${lessonTitle}\n` +
    `Lesson Objective: ${objective || "Daily Spoken English Practice"}\n` +
    `Speaking Activity: ${activity || "Interactive classroom speaking drills and partner practice"}\n\n` +
    `Generate the 4 Telugu checklist strings in JSON format. Example:\n` +
    `[\n` +
    `  "విద్యార్థులు What, Who, Where ప్రశ్నలను అడిగేలా బోర్డుపై sentence models చూపించాను.",\n` +
    `  "ప్రతి జంట కనీసం 2 ప్రశ్నలు అడిగి పాత్రలు మార్చుకునేలా Pair Work నిర్వహించాను.",\n` +
    `  "సొంత సమాధానాలు చెప్పేటప్పుడు వచ్చిన తప్పులను సున్నితంగా సరిదిద్దాను.",\n` +
    `  "సహాయం అవసరమైన విద్యార్థులను గుర్తించి ప్రోత్సహించాను."\n` +
    `]`;

  try {
    const raw = await callAI(sys, userPrompt);
    if (raw) {
      const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed) && parsed.length >= 3) {
        return parsed.slice(0, 4).map((s: any) => String(s || "").trim()).filter(Boolean);
      }
    }
  } catch (aiErr) {
    console.warn("generateSpokenChecklistWithGemini AI generation error:", aiErr);
  }

  // High-fidelity pedagogical fallback ensuring natural, meaningful Telugu when API key is unconfigured
  return getCuratedTeluguChecklist(className, dayNum, lessonTitle);
}

function getCuratedTeluguChecklist(clsName: string, dayNum: number, _lessonTitle: string): string[] {
  const cls = String(clsName || "").toLowerCase();
  const day = Number(dayNum) || 1;
  const isPre = cls.includes("nursery") || cls.includes("lkg") || cls.includes("ukg");
  const isP12 = cls === "1" || cls === "2" || cls.includes("class 1") || cls.includes("class 2");
  const isM35 = cls === "3" || cls === "4" || cls === "5" || cls.includes("class 3") || cls.includes("class 4") || cls.includes("class 5");

  if (day === 1) {
    if (isPre) {
      return [
        "పిల్లలకు Hello, Good morning, Bye-bye పదాలను సరైన gestures తో పలకడం నేర్పించాను.",
        "ప్రతి చిన్నారి తన పేరును స్పష్టంగా చెప్పేలా ప్రోత్సహిస్తూ Warm-up activity నిర్వహించాను.",
        "పిల్లలు ఒకరికొకరు నవ్వుతూ Greetings చెప్పుకునేలా సరదా ఆట ఆడించాను.",
        "సిగ్గుపడుతూ మాట్లాడని పిల్లలను ప్రేమతో దగ్గరకు తీసుకుని మాట్లాడించాను."
      ];
    }
    if (isP12) {
      return [
        "\"Hello! My name is... / I am studying in...\" వాక్యాలను బోర్డుపై రాసి మోడలింగ్ చేశాను.",
        "పిల్లలందరినీ నిలబెట్టి ఒకరికొకరు self-introduction ఇచ్చుకునేలా Whole-class drill నిర్వహించాను.",
        "ప్రతి విద్యార్థి పూర్తి వాక్యంలో తన పేరు మరియు క్లాస్ చెప్పేలా చూశాను.",
        "తప్పుగా పలికిన పదాలను సున్నితంగా సరిదిద్ది సరైన ఉచ్చారణ నేర్పించాను."
      ];
    }
    if (isM35) {
      return [
        "Greeting మరియు 4-5 వాక్యాల Self-introduction మోడల్ వాక్యాలను బోర్డుపై వివరించాను.",
        "విద్యార్థులు జంటలుగా మారి (Pair Work) ఒకరికొకరు పరిచయం చేసుకునేలా ప్రాక్టీస్ చేయించాను.",
        "కనీసం 6-8 మంది విద్యార్థులను తరగతి ముందు నిలబెట్టి ధైర్యంగా మాట్లాడించాను.",
        "భయం లేదా తడబాటు ఉన్న విద్యార్థులను గుర్తించి వెన్నుతట్టి ప్రోత్సహించాను."
      ];
    }
    return [
      "Self-introduction లో formal greetings, background, hobbies చెప్పే క్రమాన్ని స్పష్టంగా వివరించాను.",
      "విద్యార్థులు స్పష్టమైన voice modulation మరియు body language తో మాట్లాడేలా Pair Practice నిర్వహించాను.",
      "విద్యార్థులు సొంతంగా వాక్యాలు రూపొందించి క్లాస్ ముందు ప్రెసెంట్ చేసేలా అవకాశం ఇచ్చాను.",
      "Grammar మరియు pronunciation లో వచ్చిన లోపాలను సున్నితంగా సరిదిద్దాను."
    ];
  }

  if (day === 2) {
    if (isPre) {
      return [
        "Book, bag, pen, pencil, chair వంటి తరగతి వస్తువులను ప్రత్యక్షంగా చూపిస్తూ ఇంగ్లీష్ పేర్లు పలికించాను.",
        "\"What is this? This is a...\" ఫ్రేమ్ ను సరదాగా పునరావృతం చేస్తూ పిల్లలతో పలికించాను.",
        "వస్తువులను తాకుతూ వాటి పేర్లు చెప్పే Classroom Object Game నిర్వహించాను.",
        "ఇంకా ఇంగ్లీష్ పేర్లు చెప్పడానికి తటపటాయిస్తున్న పిల్లలకు వ్యక్తిగతంగా సహాయం చేశాను."
      ];
    }
    if (isP12) {
      return [
        "\"This is a... / It is a...\" వాక్య నిర్మాణాన్ని తరగతి గది వస్తువులతో బోర్డుపై చూపించాను.",
        "విద్యార్థులు తమ స్నేహితుడిని (\"This is my friend...\") మరియు వస్తువులను పరిచయం చేసేలా ప్రాక్టీస్ చేయించాను.",
        "బెంచ్ జంటలు ఒకరికొకరు ప్రశ్నలు అడుగుతూ వస్తువులను వివరించేలా చూశాను.",
        "\"This\" మరియు \"It\" ల సరైన వినియోగాన్ని గమనించి అవసరమైన చోట సరిదిద్దాను."
      ];
    }
    if (isM35) {
      return [
        "\"This is my classmate... He/She has a...\" వాక్య నమూనాలను బోర్డుపై రాసి డ్రిల్ చేశాను.",
        "విద్యార్థులు తమ తోటి విద్యార్థిని తరగతికి పరిచయం చేసే Classmate Introduction Activity నిర్వహించాను.",
        "తరగతిలోని వివిధ వస్తువుల లక్షణాలను (colour, use) చిన్న వాక్యాల్లో వివరించేలా చేసాను.",
        "విద్యార్థుల వాక్య నిర్మాణంలో Pronoun లోపాలను (He/She/It) సున్నితంగా సరిదిద్దాను."
      ];
    }
    return [
      "Classmate profile మరియు classroom object description కోసం advanced sentence patterns నేర్పించాను.",
      "విద్యార్థులు తమ భాగస్వామి గురించి 4-5 నిర్దిష్ట వాక్యాలను సభాప్రాంగణంలో లాగా క్లాస్ కు వివరించేలా చేశాను.",
      "డెస్క్, బోర్డ్, కిటికీ, పుస్తకాల గురించి descriptive adjectives ఉపయోగించి మాట్లాడేలా పర్యవేక్షించాను.",
      "Passive listening కాకుండా తరగతిలోని ప్రతి విద్యార్థి active గా మాట్లాడేలా చూశాను."
    ];
  }

  if (day === 3) {
    if (isPre) {
      return [
        "What, Who, Where ప్రశ్నలను సరళమైన సంజ్ఞలు మరియు చిత్రాల ద్వారా పిల్లలకు అర్థమయ్యేలా చెప్పాను.",
        "\"What is this?\" అని అడుగుతూ పిల్లలు వస్తువులను గుర్తించి ఇంగ్లీష్ లో చెప్పేలా చేశాను.",
        "\"Who is this?\" అని స్నేహితులను చూపుతూ సమాధానం చెప్పే సరదా ఆట ఆడించాను.",
        "స్పందించడానికి ఇబ్బంది పడుతున్న చిన్నారులకు సులభమైన పదాలతో సహాయం అందించాను."
      ];
    }
    if (isP12) {
      return [
        "What, Who, Where ప్రశ్న పదాల తేడాలను బోర్డుపై ఉదాహరణ వాక్యాలతో నేర్పించాను.",
        "\"What is your name? Who is your friend? Where is your book?\" ప్రశ్నలను విద్యార్థులతో అడిగించాను.",
        "విద్యార్థులు జంటలుగా మారి ఒకరినొకరు ఈ మూడు ప్రశ్నలు అడిగి సమాధానాలు ఇచ్చేలా Pair Work నిర్వహించాను.",
        "సొంత సమాధానాలు చెప్పేటప్పుడు వచ్చే grammatical mistakes ను సున్నితంగా సరిదిద్దాను."
      ];
    }
    if (isM35) {
      return [
        "What, Who, Where, When ప్రశ్నల సరైన Sentence Order ను బోర్డుపై నమూనా వాక్యాలతో వివరించాను.",
        "విద్యార్థులు తరగతి స్నేహితులను ఇంటర్వ్యూ చేసేలా 4 ప్రశ్నల Interview Frame ప్రాక్టీస్ చేయించాను.",
        "ప్రతి జంట పాత్రలు మార్చుకుని (Role reversal) ప్రశ్నలు అడగడం మరియు సమాధానాలు చెప్పడం పర్యవేక్షించాను.",
        "సహాయం అవసరమైన విద్యార్థులను గుర్తించి వారు సొంతంగా ప్రశ్నలు అడిగేలా ప్రోత్సహించాను."
      ];
    }
    return [
      "Question words (What, Who, Where, When, Why, How) మరియు Auxiliaries అమరికను క్లియర్ గా వివరించాను.",
      "విద్యార్థులు తోటి వారిని 2 నిమిషాల పాటు formal గా ఇంటర్వ్యూ చేసే Short Interview Activity నిర్వహించాను.",
      "సహజమైన ప్రశ్నల తీరు మరియు తక్షణ సమాధానాలు ఇచ్చే Fluency ను పరిశీలించి ఫీడ్‌బ్యాక్ ఇచ్చాను.",
      "ప్రశ్నల క్రమంలో (Inversion of Subject-Verb) వచ్చే లోపాలను బ్లాక్‌బోర్డ్‌పై స్పష్టంగా సరిదిద్దాను."
    ];
  }

  if (day === 4) {
    if (isPre) {
      return [
        "Clap, jump, sit, stand వంటి Action verbs ను నేరుగా చేసి చూపిస్తూ పిల్లలతో చేయించాను.",
        "\"I can clap / I can jump\" వాక్యాలను పిల్లలు ఉత్సాహంగా అభినయిస్తూ పలికేలా చేశాను.",
        "\"Can you jump? Yes, I can!\" అనే సరదా ప్రశ్న-జవాబు డ్రిల్ నిర్వహించాను.",
        "చర్యలలో చురుగ్గా పాల్గొనని పిల్లలను దగ్గరకు పిలిచి ప్రోత్సహించాను."
      ];
    }
    if (isP12) {
      return [
        "\"I can... / I cannot...\" మరియు \"Can I...?\" అనుమతి వాక్యాలను బోర్డుపై రాసి నేర్పించాను.",
        "విద్యార్థులు తాము చేయగల పనులను గర్వంగా తరగతిలో ఇంగ్లీష్ లో చెప్పేలా చేశాను.",
        "తరగతి గదిలో అనుమతి కోరే విధానాన్ని (Can I drink water? Can I come in?) రోల్-ప్లే ద్వారా ప్రాక్టీస్ చేయించాను.",
        "Can పక్కన వచ్చే verb మొదటి రూపంలోనే ఉండేలా (V1) తప్పులను సరిదిద్దాను."
      ];
    }
    if (isM35) {
      return [
        "Abilities, permission మరియు polite requests కోసం \"Can / Cannot / Can you please...?\" నమూనాలను వివరించాను.",
        "విద్యార్థులు ఒకరికొకరు సహాయం కోరే మరియు అందించే సంభాషణలను Pair Work లో చేయించాను.",
        "ప్రతి విద్యార్థి కనీసం 3 సామర్థ్యాలు మరియు 2 అభ్యర్థన వాక్యాలను సొంతంగా మాట్లాడేలా చేశాను.",
        "నైపుణ్యంగా మాట్లాడేందుకు అవసరమైన Polite tone మరియు ఉచ్చారణను పరిశీలించి సరిదిద్దాను."
      ];
    }
    return [
      "Modal verb \"Can\" తో ability, permission, possibility మరియు polite requests మధ్య వ్యత్యాసాలను వివరించాను.",
      "నిజజీవిత సందర్భాలకు తగినట్లుగా (Office/School requests) సంభాషణలు రాసి మాట్లాడే Pair Drill నడిపాను.",
      "విద్యార్థులు తడబాటు లేకుండా స్పష్టమైన ఉచ్చారణతో requests అడిగేలా పర్యవేక్షించాను.",
      "సందేహాలు ఉన్న విద్యార్థులను గుర్తించి వ్యక్తిగతంగా అదనపు మార్గదర్శకత్వం అందించాను."
    ];
  }

  if (day === 5) {
    if (isPre) {
      return [
        "Eat, drink, play, sleep వంటి రోజువారీ పనుల చిత్రాలను చూపిస్తూ ఇంగ్లీష్ పదాలు నేర్పించాను.",
        "\"I eat, I drink, I play\" అంటూ పిల్లలతో gestures తో కూడిన Action Rhyme ప్రాక్టీస్ చేయించాను.",
        "రోజూ చేసే పనులను అభినయిస్తూ పదాలను స్పష్టంగా పలికేలా తరగతిని నడిపించాను.",
        "పదాల ఉచ్చారణ సరిగ్గా రాని పిల్లలకు నెమ్మదిగా పలుకుతూ నేర్పించాను."
      ];
    }
    if (isP12) {
      return [
        "\"Do you...? Yes, I do / No, I do not\" ప్రశ్న-జవాబు ఫార్మాట్‌ను బోర్డుపై రాసి చూపించాను.",
        "విద్యార్థులు తమ రోజువారీ అలవాట్ల గురించి స్నేహితులను అడిగేలా Pair Questioning నిర్వహించాను.",
        "\"Do you brush daily? Do you drink milk?\" వంటి నిత్యజీవిత ప్రశ్నలను విద్యార్థులతో మాట్లాడించాను.",
        "సమాధానాలు చెప్పేటప్పుడు Yes/No తో పాటు పూర్తి వాక్యం పలికేలా చూశాను."
      ];
    }
    if (isM35) {
      return [
        "Simple Present లో \"Do you...?\" మరియు \"Does he/she...?\" వాక్య తేడాలను బోర్డుపై వివరించాను.",
        "విద్యార్థులు తమ స్నేహితుల రోజువారీ దినచర్యలను విచారించే Daily Routine Survey Activity నిర్వహించాను.",
        "He/She వచ్చినప్పుడు verb కు 's/es' చేర్చే నియమాన్ని మరియు Does వాడకాన్ని స్పష్టం చేశాను.",
        "తరగతిలో వెనుకబడిన విద్యార్థులను ఎంపిక చేసుకుని సులభమైన ప్రశ్నలతో ప్రాక్టీస్ చేయించాను."
      ];
    }
    return [
      "Habitual actions, daily routines మరియు Do/Does/Do not/Does not patterns ను స్పష్టంగా వివరించాను.",
      "విద్యార్థులు వారి daily routines, study habits గురించి detailed గా ఒకరికొకరు ఇంటర్వ్యూ చేసుకునేలా చేశాను.",
      "Third person singular (he/she/it) లో సాధారణంగా జరిగే subject-verb agreement తప్పులను సరిదిద్దాను.",
      "ప్రతి విద్యార్థి active గా పాల్గొనేలా గ్రూప్ లీడర్ల ద్వారా పర్యవేక్షణ నిర్వహించాను."
    ];
  }

  if (day === 6) {
    if (isPre) {
      return [
        "Today (ఈరోజు) మరియు Tomorrow (రేపు) భావనలను సరళమైన సంభాషణ ద్వారా పిల్లలకు పరిచయం చేశాను.",
        "\"Tomorrow I will play / Tomorrow I will sing\" వాక్యాలను పిల్లలతో సరదాగా పలికించాను.",
        "రేపు ఏం చేద్దామో చెప్పే రేపటి ఆటల గురించి పిల్లలను ఇంగ్లీష్ లో మాట్లాడించాను.",
        "Tomorrow పదం సరిగ్గా పలకడానికి ఇబ్బంది పడుతున్న చిన్నారులకు దగ్గరుండి నేర్పించాను."
      ];
    }
    if (isP12) {
      return [
        "\"Tomorrow I will... / Will you...?\" భవిష్యత్ వాక్య నమూనాలను బోర్డుపై రాసి డ్రిల్ చేశాను.",
        "రేపు చేయబోయే పనులను (ఆటలు, హోంవర్క్, ప్రయాణం) ప్రతి విద్యార్థి ఒక వాక్యంలో చెప్పేలా చేశాను.",
        "విద్యార్థులు జంటలుగా మారి \"Will you come tomorrow? Yes, I will\" అని మాట్లాడేలా నిర్వహించాను.",
        "Will ఉపయోగించేటప్పుడు భవిష్యత్తును సూచించే సమయాన్ని (tomorrow) జోడించేలా మార్గదర్శకం చేశాను."
      ];
    }
    if (isM35) {
      return [
        "భవిష్యత్ ప్రణాళికల కోసం \"will\", నిరాకరణల కోసం \"won't\", ప్రశ్నల కోసం \"Will you...?\" వాక్యాలను వివరించాను.",
        "రేపటి సెలవు దినం లేదా వారాంతపు పనుల గురించి ప్లాన్ చేసుకునే Future Plans Pair Work నిర్వహించాను.",
        "విద్యార్థులు సొంతంగా 3 పాజిటివ్ వాక్యాలు, 2 ప్రశ్నలు తయారు చేసి మాట్లాడేలా అవకాశం ఇచ్చాను.",
        "Won't ఉచ్చారణ మరియు sentence structure లో వచ్చిన తప్పులను సున్నితంగా సరిదిద్దాను."
      ];
    }
    return [
      "Future decisions, promises, offers and suggestions కోసం \"Will / Won't / Shall we...?\" నమూనాలను విశ్లేషించాను.",
      "రాబోయే స్కూల్ ఈవెంట్ లేదా ప్రాజెక్ట్ ప్లానింగ్ గురించి విద్యార్థులతో Group Discussion నిర్వహించాను.",
      "విద్యార్థులు ఖచ్చితమైన సమయాలతో తమ భవిష్యత్ లక్ష్యాలను ఇంగ్లీష్ లో ప్రెసెంట్ చేసేలా చూశాను.",
      "Shall మరియు Will మధ్య తేడాలను నివృత్తి చేసి సంభాషణలో సహజత్వం తెచ్చేలా గైడ్ చేశాను."
    ];
  }

  if (day === 7) {
    if (isPre) {
      return [
        "Clapping, eating, reading, running వంటి ప్రస్తుత చర్యలను చూపిస్తూ \"I am clapping\" అని పలికించాను.",
        "పిల్లలు తాము చేస్తున్న పనిని \"I am...\" తో చెప్పేలా Action Mimicry Game నిర్వహించాను.",
        "పిల్లలు పాడుతూ, ఆడుతూ వాక్యాలను ఉత్సాహంగా పలికేలా చూశాను.",
        "స్పందించడానికి సమయం తీసుకునే పిల్లలను ప్రత్యేకంగా గమనించి మాట్లాడించాను."
      ];
    }
    if (isP12) {
      return [
        "\"What are you doing? I am reading / He is writing\" వాక్యాలను బోర్డుపై రాసి వివరించాను.",
        "తరగతిలో జరుగుతున్న ప్రత్యక్ష చర్యలను విద్యార్థులు గమనించి ఇంగ్లీష్ లో వర్ణించేలా చేశాను.",
        "ఒక విద్యార్థి అభినయిస్తుంటే మిగిలిన వారు \"He/She is...\" అని చెప్పే Pair Activity నిర్వహించాను.",
        "'am / is / are' మరియు verb కు '-ing' చేర్చే నియమాన్ని సులభంగా అర్థమయ్యేలా చెప్పాను."
      ];
    }
    if (isM35) {
      return [
        "Present Continuous లో Ongoing Actions కోసం \"Subject + am/is/are + V-ing\" వాక్య అమరికను వివరించాను.",
        "తరగతి గదిలో గ్రూప్ టాస్క్ జరుగుతున్నప్పుడు పనుల పురోగతిని వివరించే Progress Update డ్రిల్ నిర్వహించాను.",
        "ప్రశ్నలు అడగడం (\"What are you drawing?\") మరియు సమాధానాలు చెప్పడం జంటలుగా ప్రాక్టీస్ చేయించాను.",
        "Subject-Verb agreement లో (You are, He is, We are) వచ్చే తప్పులను బోర్డుపై సరిదిద్దాను."
      ];
    }
    return [
      "Present Continuous యొక్క తాత్కాలిక పరిస్థితులు, current project updates మరియు ప్రశ్నల ఫ్రేమింగ్ వివరించాను.",
      "విద్యార్థులు కొనసాగుతున్న ప్రాజెక్ట్ లేదా సైన్స్ ప్రయోగం గురించి live commentary ఇచ్చేలా ప్రాక్టీస్ చేయించాను.",
      "Simple Present మరియు Present Continuous మధ్య ఉన్న సూక్ష్మ వ్యత్యాసాలను ఉదాహరణలతో స్పష్టం చేశాను.",
      "ప్రతి విద్యార్థి మాట్లాడేటప్పుడు Fluency, Accuracy పాటించేలా తగిన సూచనలు అందించాను."
    ];
  }

  // day === 8
  if (isPre) {
    return [
      "\"Tomorrow we will be playing!\" అనే సరదా వాక్యాన్ని పిల్లలతో కలిసి ఉల్లాసంగా పలికించాను.",
      "రేపు ఒక నిర్దిష్ట సమయంలో ఏం చేస్తామో ఊహించుకుంటూ పిల్లలు మాట్లాడేలా కథనం చెప్పాను.",
      "పిల్లలందరూ కలిసి సమష్టిగా రేపటి ఆటల గురించి ఇంగ్లీష్ లో మాట్లాడే వాతావరణం కల్పించాను.",
      "ప్రతి చిన్నారి ముఖంలో చిరునవ్వుతో ఇంగ్లీష్ మాట్లాడే ఆత్మవిశ్వాసం నింపాను."
    ];
  }
  if (isP12) {
    return [
      "\"Tomorrow at 10 AM, I will be studying / playing\" వాక్య నమూనాలను బోర్డుపై రాసి నేర్పించాను.",
      "రేపటి నిర్దిష్ట సమయంలో జరిగే పనులను విద్యార్థులు ఊహించి చెప్పేలా గైడ్ చేశాను.",
      "విద్యార్థులు జంటలుగా మారి రేపటి సమయ పట్టిక గురించి చిన్న సంభాషణలు చేసేలా చూశాను.",
      "\"will be + ing\" సరైన క్రమంలో పలికేలా శ్రద్ధ వహించి తప్పులను సరిదిద్దాను."
    ];
  }
  if (isM35) {
    return [
      "Future Continuous లో \"will be + V-ing\" వాక్యాలు నిర్దిష్ట భవిష్యత్ సమయాన్ని ఎలా సూచిస్తాయో వివరించాను.",
      "రేపటి పాఠశాల సమయ పట్టిక ఆధారంగా \"At 2 PM tomorrow, we will be...\" అని చెప్పే Pair Work నడిపాను.",
      "ప్రశ్నలు అడగడం (\"What will you be doing tomorrow evening?\") విద్యార్థులతో ప్రాక్టీస్ చేయించాను.",
      "భవిష్యత్ ప్రణాళికలను స్పష్టంగా వ్యక్తపరిచే విద్యార్థులను ప్రశంసించి, మిగిలిన వారిని ప్రోత్సహించాను."
    ];
  }
  return [
    "Future Continuous యొక్క అధునాతన వినియోగం, overlapping future activities మరియు polite enquiries వివరించాను.",
    "రేపటి ప్రాజెక్ట్ లేదా ఎగ్జామ్ షెడ్యూల్ పై విద్యార్థులు ప్రొఫెషనల్ గా షెడ్యూల్ రిపోర్ట్ సమర్పించేలా చేశాను.",
    "Will + V1 కు మరియు Will be + V-ing కు మధ్య గల కాల వ్యత్యాసాన్ని విశ్లేషించి నేర్పించాను.",
    "తరగతిలోని ప్రతి విద్యార్థి 8 రోజుల స్పోకెన్ ఇంగ్లీష్ లక్ష్యాలను పూర్తి చేశారో లేదో సమీక్షించాను."
  ];
}

async function regenerateTeluguForTask(taskKey: string, _grade: string, _subject: string, _lesson: string) {
  const { data: t } = await db.from("syllabus_session_tasks").select("content").eq("task_key", S(taskKey)).maybeSingle();
  if (!t) return { success: false };
  const telugu = await callAI(
    "You are a helpful assistant for Telugu-medium school teachers in India. Translate the following school lesson task into clear, natural, teacher-friendly Telugu. Keep English proper nouns / technical terms as-is. Return ONLY the Telugu text, no preamble.",
    t.content
  );
  if (!telugu) return { success: false };
  await db.from("syllabus_session_tasks").update({ telugu, updated_at: new Date().toISOString() }).eq("task_key", S(taskKey));
  return { success: true, telugu };
}

async function getManagementLessonTasks(grade: string, subject: string, lesson: string) {
  const r = await resolveLesson(grade, subject, lesson);

  const { data, error } = await db
    .from("syllabus_session_tasks")
    .select("task_key, session_name, task_num, content, checked")
    .in("class", r.classes)
    .eq("subject", r.subject)
    .eq("lesson_name", lesson)
    .order("session_name")
    .order("task_num");

  if (error) {
    throw new Error(error.message);
  }

  const bySession: Record<string, any[]> = {};

  for (const t of data || []) {
    (bySession[t.session_name] ??= []).push({
      taskKey: t.task_key,
      taskNum: t.task_num,
      content: t.content,
      checked: !!t.checked
    });
  }

  return bySession;
}

async function getSessionDetailedExplanation(grade: string, subject: string, lesson: string, session: string, force: boolean) {
  const r = await resolveLesson(grade, subject, lesson);
  const cls = r.classes[0];
  const realSubject = r.subject;
  if (!force) {
    const { data: cached } = await db.from("syllabus_explanations")
      .select("explanation_html").in("class", r.classes).eq("subject", realSubject).eq("lesson_name", lesson).eq("session_name", session).maybeSingle();
    if (cached?.explanation_html) return { success: true, explanation: cached.explanation_html };
  }
  const { data: tasks } = await db.from("syllabus_session_tasks")
    .select("content").in("class", r.classes).eq("subject", realSubject).eq("lesson_name", lesson).eq("session_name", session).order("task_num");
  const contentBlob = (tasks || []).map((t: any) => t.content).join("\n");
  if (!contentBlob) return { success: false, error: "No tasks found for this session." };
  const html = await callAI(
    "You are helping a Telugu-medium school teacher in India understand and execute a lesson-plan session in the classroom. Given the numbered teacher instructions below, write a detailed, well-organised explanation in TELUGU (with occasional English technical terms in parentheses) as inner HTML using <h4>, <p>, <ul><li>, <strong>, <em>. Where an instruction asks the teacher to pose/discuss questions, add 3-5 sample Q&A in BOTH English and Telugu. Return ONLY inner HTML — no <html>/<body>, no markdown fences.",
    contentBlob
  );
  if (!html) return { success: false, error: "AI explanation is not configured yet. Ask your admin to set SYLLABUS_GEMINI_KEY (or GEMINI_API_KEY) in Edge Function secrets." };
  await db.from("syllabus_explanations").upsert(
    { class: cls, subject: realSubject, lesson_name: lesson, session_name: session, explanation_html: html, updated_at: new Date().toISOString() },
    { onConflict: "class,subject,lesson_name,session_name" }
  );
  return { success: true, explanation: html };
}

// =========================================================================
// MANAGEMENT — syllabus catalog editor
// No schema changes are required. All writes use existing syllabus tables.
// =========================================================================
function requireSyllabusManagement(who: any) {
  if (!who || who.role !== "Management") throw new Error("Management only.");
}
function editorGradeLabel(value: any): string {
  const raw = numText(value);
  const n = gradeToNumber(raw);
  return n !== null ? String(n) : raw;
}
function editorSubjectForLesson(l: any): string {
  const gradeNum = gradeToNumber(l.class);
  const base = normSubjKey(l.subject);
  const strand = normSubjKey(l.strand_subject);
  if (strand === "maths-2") return "Maths-2";
  if (gradeNum !== null && gradeNum >= 6 && gradeNum <= 10 && (base === "maths" || base === "maths-1")) return "Maths-1";
  return S(l.strand_subject) || S(l.subject);
}
async function getSyllabusEditorData() {
  const lessons = await fetchAll("syllabus_lessons",
    "id,class,subject,strand_subject,item_type,sort_order,lesson_no,target_month,drive_link,name",
    (q) => q.order("sort_order").order("lesson_no"));
  const ttRows = await fetchAll("hw_timetable", "class,subject,is_activity", (q) => q.eq("is_activity", false));
  const pairs: { grade: string; subject: string }[] = [];
  const seen = new Set<string>();
  const addPair = (grade: any, subject: any) => {
    const g = editorGradeLabel(grade);
    let s = S(subject);
    if (!g || !s) return;
    const gradeN = gradeToNumber(g), subjectKey = normSubjKey(s);
    // The tracker treats Maths and Maths-1 as the same syllabus strand for
    // Grades 6–10. Show one editor option for that strand instead of duplicate
    // Maths / Maths-1 entries that lead to the same lesson rows.
    if (gradeN !== null && gradeN >= 6 && gradeN <= 10 && (subjectKey === "maths" || subjectKey === "maths-1")) s = "Maths-1";
    const key = (gradeN === null ? g.toLowerCase() : String(gradeN)) + "|" + normSubjKey(s);
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ grade: g, subject: s });
  };
  for (const r of ttRows) addPair(r.class, r.subject);
  // Include syllabus-only mappings too, so a lesson is still editable even if
  // its class/subject no longer appears in the current timetable.
  for (const l of lessons) {
    const g = editorGradeLabel(l.class), s = editorSubjectForLesson(l);
    const gradeN = gradeToNumber(g);
    const hasCoverage = pairs.some((p) => {
      const sameGrade = classesEqual(p.grade, g);
      if (!sameGrade) return false;
      const ps = normSubjKey(p.subject);
      const base = normSubjKey(l.subject), strand = normSubjKey(l.strand_subject);
      if (strand === "maths-2") return ps === "maths-2";
      if (gradeN !== null && gradeN >= 6 && gradeN <= 10 && (base === "maths" || base === "maths-1")) return (ps === "maths" || ps === "maths-1") && strand !== "maths-2";
      if (strand) return ps === strand;
      return ps === base;
    });
    if (!hasCoverage) addPair(g, s);
  }
  pairs.sort((a, b) => {
    const ga = gradeToNumber(a.grade), gb = gradeToNumber(b.grade);
    if (ga !== null || gb !== null) {
      if (ga === null) return -1;
      if (gb === null) return 1;
      if (ga !== gb) return ga - gb;
    }
    return a.subject.localeCompare(b.subject);
  });
  return { lessons, classSubjects: pairs };
}
async function saveSyllabusLesson(payload: any) {
  const p = payload || {};
  const id = S(p.id) ? Number(p.id) : null;
  if (id !== null && (!Number.isInteger(id) || id <= 0)) throw new Error("Invalid lesson ID.");
  const className = S(p.class), subject = S(p.subject), name = S(p.name);
  if (!className || !subject || !name) throw new Error("Class, stored subject and lesson title are required.");
  const itemType = S(p.item_type) === "AstraGen" ? "AstraGen" : "Manual";
  const lessonNo = S(p.lesson_no);
  if (!lessonNo) throw new Error("Lesson number is required.");
  const lessonNoValue = syllabusLessonNoValue(lessonNo);
  const suppliedSortOrder = Number(p.sort_order);
  // sort_order is an internal database field. The visible sequence is the
  // lesson number, so save a normalized value instead of exposing legacy
  // values such as 1000, 2000, etc. in the management editor.
  const sortOrder = Number.isFinite(lessonNoValue)
    ? Math.round(lessonNoValue * 10)
    : (Number.isFinite(suppliedSortOrder) ? Math.trunc(suppliedSortOrder) : 0);
  // Clean and normalize drive / PDF resource links.
  // Auto-prefix drive.google.com or raw web links with https:// so users don't have to type it.
  // Allow relative resource links like spoken_pdf/... or clean URLs.
  let cleanLink = S(p.drive_link);
  if (cleanLink) {
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleanLink) && !cleanLink.startsWith("/")) {
      if (cleanLink.toLowerCase().startsWith("drive.google.com") || cleanLink.toLowerCase().startsWith("docs.google.com") || cleanLink.includes(".com/") || cleanLink.includes(".org/") || cleanLink.includes(".net/")) {
        cleanLink = "https://" + cleanLink;
      }
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleanLink) && !/^https?:\/\//i.test(cleanLink)) {
      throw new Error("The PDF / Drive link must start with http:// or https://, or be a valid relative path.");
    }
  }

  const row: any = {
    class: className,
    subject,
    strand_subject: S(p.strand_subject),
    item_type: itemType,
    sort_order: sortOrder,
    lesson_no: lessonNo,
    target_month: S(p.target_month),
    drive_link: cleanLink,
    name
  };

  if (id === null) {
    const { data, error } = await db.from("syllabus_lessons").insert(row)
      .select("id,class,subject,strand_subject,item_type,sort_order,lesson_no,target_month,drive_link,name").single();
    if (error) throw new Error(error.message);
    return { success: true, lesson: data };
  }

  const { data: old, error: oldError } = await db.from("syllabus_lessons").select("*").eq("id", id).maybeSingle();
  if (oldError) throw new Error(oldError.message);
  if (!old) throw new Error("Lesson not found. Refresh the editor and try again.");
  const oldType = S(old.item_type) === "AstraGen" ? "AstraGen" : "Manual";
  if (oldType !== itemType) throw new Error("Lesson type cannot be changed after creation because it determines how progress is tracked. Add a new lesson with the intended type instead.");

  const identityChanged = oldType === "AstraGen" &&
    (S(old.class) !== row.class || S(old.subject) !== row.subject || S(old.name) !== row.name);
  if (identityChanged) {
    const { data: siblings, error: siblingError } = await db.from("syllabus_lessons")
      .select("id").eq("class", old.class).eq("subject", old.subject).eq("name", old.name).eq("item_type", "AstraGen").neq("id", id);
    if (siblingError) throw new Error(siblingError.message);
    if (siblings && siblings.length) throw new Error("This AstraGen class/subject/title mapping is shared by another syllabus entry. Edit its order, number, month or link only; changing its mapping would affect both entries.");

    const move = { class: row.class, subject: row.subject, lesson_name: row.name };
    const oldMove = { class: old.class, subject: old.subject, lesson_name: old.name };
    const { error: taskMoveError } = await db.from("syllabus_session_tasks").update(move)
      .eq("class", old.class).eq("subject", old.subject).eq("lesson_name", old.name);
    if (taskMoveError) throw new Error("Could not update the linked session-task mapping: " + taskMoveError.message);
    const { error: explanationMoveError } = await db.from("syllabus_explanations").update(move)
      .eq("class", old.class).eq("subject", old.subject).eq("lesson_name", old.name);
    if (explanationMoveError) {
      // Best-effort compensation keeps task rows aligned if explanation mapping fails.
      await db.from("syllabus_session_tasks").update(oldMove)
        .eq("class", row.class).eq("subject", row.subject).eq("lesson_name", row.name);
      throw new Error("Could not update linked explanations: " + explanationMoveError.message + ". The task mapping was rolled back where possible.");
    }
  }

  const { data, error } = await db.from("syllabus_lessons").update(row).eq("id", id)
    .select("id,class,subject,strand_subject,item_type,sort_order,lesson_no,target_month,drive_link,name").maybeSingle();
  if (error) {
    if (identityChanged) {
      const oldMove = { class: old.class, subject: old.subject, lesson_name: old.name };
      await db.from("syllabus_session_tasks").update(oldMove).eq("class", row.class).eq("subject", row.subject).eq("lesson_name", row.name);
      await db.from("syllabus_explanations").update(oldMove).eq("class", row.class).eq("subject", row.subject).eq("lesson_name", row.name);
    }
    throw new Error(error.message);
  }
  return { success: true, lesson: data };
}
async function deleteSyllabusLesson(idValue: any) {
  const id = Number(idValue);
  if (!Number.isInteger(id) || id <= 0) throw new Error("Invalid lesson ID.");
  const { data: lesson, error: findError } = await db.from("syllabus_lessons").select("id,name,item_type").eq("id", id).maybeSingle();
  if (findError) throw new Error(findError.message);
  if (!lesson) throw new Error("Lesson not found. Refresh the editor and try again.");
  // Intentionally delete only the syllabus catalog row. Progress, session tasks
  // and explanations are preserved to avoid destructive changes to historical data.
  const { error } = await db.from("syllabus_lessons").delete().eq("id", id);
  if (error) throw new Error(error.message);
  return { success: true, removedId: id, preservedLinkedRecords: true };
}
async function reorderSyllabusLessons(idsValue: any) {
  if (!Array.isArray(idsValue) || !idsValue.length || idsValue.length > 500) throw new Error("Invalid lesson order list.");
  const ids = idsValue.map((v: any) => Number(v));
  if (ids.some((id) => !Number.isInteger(id) || id <= 0) || new Set(ids).size !== ids.length) throw new Error("The lesson order contains invalid or duplicate IDs.");
  // Only sort_order is changed. Titles, mappings and completion records remain untouched.
  for (let i = 0; i < ids.length; i++) {
    const { error } = await db.from("syllabus_lessons").update({ sort_order: (i + 1) * 10 }).eq("id", ids[i]);
    if (error) throw new Error("Could not update order for lesson " + ids[i] + ": " + error.message);
  }
  return { success: true, count: ids.length };
}

async function syncSpokenEnglishCatalog(lessons: any[], tasks?: any[]) {
  if (!Array.isArray(lessons) || !lessons.length) return { success: false, message: "No lessons provided" };

  // Lessons published through the portal upload (PDF kept in portal storage) are managed
  // there. The legacy Drive sync must never touch them or their checklist rows.
  const { data: managedRows } = await db.from("syllabus_lessons").select("class, name, lesson_no")
    .eq("subject", "Spoken English").like("drive_link", `%/${SPOKEN_BUCKET}/%`);
  const filtered = filterLegacySyncPayload(lessons, tasks, managedRows || [], syllabusLessonNoValue);
  lessons = filtered.lessons; tasks = filtered.tasks;
  if (!lessons.length) return { success: true, lessonsCount: 0, tasksCount: 0, message: "All lessons are managed by portal upload; nothing to sync." };
  
  for (const l of lessons) {
    const cls = S(l.class), subj = "Spoken English", name = S(l.name);
    const dayNum = syllabusLessonNoValue(l.lesson_no || l.day);
    const sortOrder = Number.isFinite(dayNum) ? Math.round(dayNum * 10) : 0;
    const driveLink = S(l.drive_link || l.pdf_url);
    
    const { data: existingList } = await db.from("syllabus_lessons")
      .select("id")
      .eq("class", cls)
      .eq("subject", subj)
      .eq("lesson_no", String(dayNum));

    // Spoken English is day-wise: no target month is assigned any more, and an
    // existing row's target_month is left exactly as it was (never overwritten).
    const targetMonth = S(l.target_month);

    if (existingList && existingList.length > 0) {
      const keepId = existingList[0].id;
      if (existingList.length > 1) {
        const extraIds = existingList.slice(1).map(x => x.id);
        await db.from("syllabus_lessons").delete().in("id", extraIds);
      }
      await db.from("syllabus_lessons").update({
        name: name,
        sort_order: sortOrder,
        lesson_no: String(dayNum),
        drive_link: driveLink,
        item_type: "SpokenEnglish"
      }).eq("id", keepId);
    } else {
      await db.from("syllabus_lessons").insert({
        class: cls,
        subject: subj,
        name: name,
        item_type: "SpokenEnglish",
        sort_order: sortOrder,
        lesson_no: String(dayNum),
        target_month: targetMonth,
        drive_link: driveLink
      });
    }
  }

  // If tasks were provided, use them; otherwise automatically generate tailored Telugu checklists with Gemini!
  const tasksToProcess = (Array.isArray(tasks) && tasks.length) ? tasks : [];
  if (!tasksToProcess.length) {
    for (const l of lessons) {
      const cls = S(l.class);
      const dayNum = syllabusLessonNoValue(l.lesson_no || l.day);
      const name = S(l.name);
      const checks = await generateSpokenChecklistWithGemini(cls, dayNum, name, S(l.objective), S(l.activity));
      checks.forEach((chk, idx) => {
        tasksToProcess.push({
          class: cls,
          lesson_name: name,
          task_num: idx + 1,
          task_key: `SPOKEN::${cls}::${dayNum}::CHK::${idx + 1}`,
          content: chk
        });
      });
    }
  }

  if (tasksToProcess.length) {
    for (const t of tasksToProcess) {
      const cls = S(t.class);
      const subj = "Spoken English";
      const lessonName = S(t.lesson_name || t.lessonName);
      const taskNum = Number(t.task_num || t.taskNum) || 1;
      const taskKey = S(t.task_key || t.taskKey) || `SPOKEN::${cls}::${taskNum}`;
      const content = S(t.content);
      if (!taskKey) continue;

      // Check existing checked state before purge
      const { data: existing } = await db.from("syllabus_session_tasks")
        .select("task_key, checked")
        .eq("task_key", taskKey);

      const wasChecked = (existing || []).some((x: any) => !!x.checked);

      // Cleanly delete any existing duplicate rows for this task_key
      await db.from("syllabus_session_tasks")
        .delete()
        .eq("task_key", taskKey);

      // Also cleanly delete any old/duplicate rows with same (class, subject, lesson_name, task_num)
      await db.from("syllabus_session_tasks")
        .delete()
        .eq("class", cls)
        .eq("subject", subj)
        .eq("lesson_name", lessonName)
        .eq("task_num", taskNum);

      // Insert clean single authoritative row
      await db.from("syllabus_session_tasks").insert({
        class: cls,
        subject: subj,
        lesson_name: lessonName,
        session_name: "Daily Checklist",
        task_num: taskNum,
        task_key: taskKey,
        content: content,
        checked: wasChecked
      });
    }
  }

  return { success: true, lessonsCount: lessons.length, tasksCount: tasksToProcess.length };
}

// =========================================================================
// SPOKEN ENGLISH — checklist save (batch), portal PDF upload, publish
// =========================================================================

// Real Management accounts only (the legacy "SyncAgent" shared secret is NOT
// accepted for uploads/publishing).
function requireStrictManagement(who: any) {
  if (!who || who.role !== "Management") throw new Error("Management only.");
}

// Checklist saving, PDF upload, publish and explicit replace live in spoken-service.ts
// (dependency-injected so they are unit-tested against an in-memory database).
const spoken = createSpokenService({ db, S, today, lessonNoValue: syllabusLessonNoValue, resolveLesson, fetchAll });

const assessments = createAssessmentService(db);
const isSpokenSubject = (s: unknown) => /^spoken/i.test(S(s));
async function gateSpokenLesson(who: any, subject: unknown, lessonName: unknown) {
  if (!who || who.role === "Management" || who.role === "SyncAgent" || !isSpokenSubject(subject)) return;
  await assessments.assertLessonAllowed(who, S(lessonName));
}
async function gateSpokenTaskKey(who: any, taskKey: unknown) {
  if (!who || who.role === "Management" || who.role === "SyncAgent") return;
  const key = S(taskKey); if (!/^SPOKEN::/i.test(key)) return;
  const { data } = await db.from("syllabus_session_tasks").select("subject, lesson_name").eq("task_key", key).limit(1);
  const r = (data || [])[0];
  if (r) await gateSpokenLesson(who, r.subject, r.lesson_name);
  else { const m = /::(\d{1,3})::/.exec(key); if (m) await gateSpokenLesson(who, "Spoken English", "Day " + m[1]); }
}

async function triggerSpokenEnglishSync(customPat?: string) {
  const token = S(customPat) || Deno.env.get("GITHUB_TOKEN") || Deno.env.get("GH_PAT");
  const repo = "sapthagiri-98/sapthagiri-website";
  const workflow = "sync-spoken-english.yml";
  const actionsUrl = `https://github.com/${repo}/actions/workflows/${workflow}`;

  if (!token) {
    return {
      success: true,
      dispatched: false,
      needToken: true,
      message: "No GitHub token configured on server.",
      actionsUrl
    };
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/vnd.github+json",
        "User-Agent": "Sapthagiri-Portal"
      },
      body: JSON.stringify({ ref: "main" })
    });

    if (res.status === 204) {
      return {
        success: true,
        dispatched: true,
        message: "Workflow dispatched! Slicing and syncing are in progress.",
        actionsUrl
      };
    } else {
      const errText = await res.text();
      return {
        success: false,
        dispatched: false,
        message: `GitHub returned HTTP ${res.status}: ${errText}`,
        actionsUrl
      };
    }
  } catch (e: any) {
    return {
      success: false,
      dispatched: false,
      message: String(e?.message || e),
      actionsUrl
    };
  }
}

async function getSpokenEnglishSyncStatus(customPat?: string) {
  const token = S(customPat) || Deno.env.get("GITHUB_TOKEN") || Deno.env.get("GH_PAT");
  const repo = "sapthagiri-98/sapthagiri-website";
  const workflow = "sync-spoken-english.yml";
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/runs?per_page=1`, {
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/vnd.github+json",
        "User-Agent": "Sapthagiri-Portal"
      }
    });
    if (!res.ok) return { success: false, error: `GitHub HTTP ${res.status}` };
    const data = await res.json();
    const latest = data.workflow_runs && data.workflow_runs[0];
    return {
      success: true,
      run: latest ? {
        id: latest.id,
        status: latest.status,
        conclusion: latest.conclusion,
        created_at: latest.created_at,
        updated_at: latest.updated_at
      } : null
    };
  } catch (e: any) {
    return { success: false, error: String(e?.message || e) };
  }
}

// =========================================================================
// MANAGEMENT — timeline / audit report (bulk, paginated)
// =========================================================================
/* Teacher home card: every class-subject of the teacher with its lessons' state, in ONE call
   (the browser used to ask once per class-subject). Read-only. A list that cannot be read is null. */
async function getTeacherSyllabusHome(teacher: string) {
  const pairs = (await getTeacherClassSubjects(teacher)).slice(0, 14);
  const catalogs = await Promise.all(pairs.map(async (p: any) => {
    try {
      return (await getSyllabusAndPlansCatalog(p.className, p.subject, teacher))
        .map((l: any) => ({ type: l.type, targetMonth: l.targetMonth, currentState: l.currentState }));
    } catch (_e) { return null; }
  }));
  return { pairs, catalogs };
}

async function getManagementTimelineAuditReport() {
  const [ttRows, lessons, taskRows, progRows] = await Promise.all([
    fetchAll("hw_timetable", "class, subject, teacher_name", (q) => q.eq("is_activity", false)),
    fetchAll("syllabus_lessons", "*"),
    fetchAll("syllabus_session_tasks", "class, subject, lesson_name, session_name, task_key, content, checked"),
    fetchAll("syllabus_lesson_progress", "task_key, state, completed_on"),
  ]);
  const seenPair = new Set<string>();
  const pairs: { grade: string; subject: string; teacherName: string }[] = [];
  for (const r of ttRows) {
    const cls = numText(r.class), subj = S(r.subject), tch = S(r.teacher_name);
    if (!cls || !subj || !tch) continue;
    const key = (cls + "|" + subj).toLowerCase();
    if (seenPair.has(key)) continue;
    seenPair.add(key);
    pairs.push({ grade: cls, subject: subj, teacherName: tch });
  }

  const taskAgg: Record<string, { total: number; done: number }> = {};
  const spokenTaskRows: Record<string, any[]> = {};
  const uniqAudit: Record<string, Map<string, boolean>> = {};
  for (const t of taskRows) {
    const k = `${t.class}|${t.subject}|${t.lesson_name}`;
    if (/spoken/i.test(S(t.subject))) { (spokenTaskRows[k] ??= []).push(t); continue; }
    const m = (uniqAudit[k] ??= new Map<string, boolean>());
    const ck = S(t.session_name) + "||" + S(t.content).replace(/\s+/g, " ").trim();
    m.set(ck, !!m.get(ck) || !!t.checked);
  }
  for (const [k, m] of Object.entries(uniqAudit)) {
    let done = 0; for (const v of m.values()) if (v) done++;
    taskAgg[k] = { total: m.size, done };
  }

  const progByKey: Record<string, any> = {};
  for (const p of progRows) progByKey[p.task_key] = p;

  const out: any[] = [];
  for (const pair of pairs) {
    const matched = lessons.filter((l: any) =>
      classesEqual(l.class, pair.grade) && matchesSyllabusRow(pair.subject, pair.grade, l.subject, l.strand_subject)).sort(compareSyllabusLessons);
    const lessonsList: any[] = [];
    let completed = 0, inProgress = 0;
    let hasTaskPlan = false;
    let totalTasks = 0, completedTasks = 0;
    for (const l of matched) {
      let done = false, active = false, completedOn = "-";
      let spokenSt: ReturnType<typeof spokenStatusFromRows> | null = null;
      if (l.item_type === "SpokenEnglish") {
        // Day-wise programme: derived from checklist ticks, no target month.
        spokenSt = spokenStatusFromRows(spokenTaskRows[`${l.class}|${l.subject}|${l.name}`] || []);
        done = spokenSt.state === "TRUE"; active = spokenSt.state === "IN_PROGRESS";
      } else if (l.item_type === "AstraGen") {
        hasTaskPlan = true;
        const agg = taskAgg[`${l.class}|${l.subject}|${l.name}`];
        const total = agg?.total || 0, dn = agg?.done || 0;
        totalTasks += total; completedTasks += dn;
        done = total > 0 && dn === total; active = !done && dn > 0;
      } else {
        const taskKey = "LESSON::" + l.id;
        const prog = progByKey[taskKey];
        const savedState = normalizeManualState(prog?.state);
        done = savedState === "TRUE"; active = savedState === "IN_PROGRESS";
        if (done && prog?.completed_on) completedOn = String(prog.completed_on);
      }
      if (done) completed++; else if (active) inProgress++;
      const agg = l.item_type === "AstraGen" ? (taskAgg[`${l.class}|${l.subject}|${l.name}`] || { total: 0, done: 0 }) : null;
      lessonsList.push({
        type: l.item_type === "AstraGen" ? "AstraGen" : (spokenSt ? "SpokenEnglish" : "Manual"),
        name: l.name,
        lessonNo: l.lesson_no,
        sortOrder: l.sort_order,
        targetMonth: spokenSt ? "" : l.target_month,
        completed: done,
        inProgress: active,
        completedOn,
        totalTasks: spokenSt ? spokenSt.total : (agg ? agg.total : 0),
        completedTasks: spokenSt ? spokenSt.done : (agg ? agg.done : 0)
      });
    }
    out.push({
      grade: pair.grade, subject: pair.subject, teacherName: pair.teacherName,
      totalLessonsCount: matched.length, completedLessonsCount: completed, inProgressLessonsCount: inProgress,
      hasTaskPlan, totalTasks, completedTasks, lessonsList,
    });
  }
  return out;
}

// =========================================================================
const HANDLERS: Record<string, (a: any[], who: any) => Promise<any>> = {
  getTeacherClassSubjects:        (a) => getTeacherClassSubjects(S(a[0])),
  getTeacherSyllabusHome:         (a) => getTeacherSyllabusHome(S(a[0])),
  getSyllabusAndPlansCatalog:     (a) => getSyllabusAndPlansCatalog(S(a[0]), S(a[1]), S(a[2])),
  extractTasksFromDrivePDF:       (a) => extractTasksFromDrivePDF(S(a[0]), S(a[1]), S(a[2]), S(a[3])),
  getManagementLessonTasks: async (a, w) => {
    if (!w || w.role !== "Management") throw new Error("Management only.");
    return getManagementLessonTasks(S(a[0]), S(a[1]), S(a[2]));
  },
  saveTaskProgress: async (a, w) => { await gateSpokenTaskKey(w, a[0]); return saveTaskProgress(S(a[0]), a[1], S(a[2]), S(a[3])); },
  regenerateTeluguForTask:        (a) => regenerateTeluguForTask(S(a[0]), S(a[1]), S(a[2]), S(a[3])),
  getSessionDetailedExplanation: async (a, w) => { await gateSpokenLesson(w, a[1], a[2]); return getSessionDetailedExplanation(S(a[0]), S(a[1]), S(a[2]), S(a[3]), !!a[4]); },
  getManagementTimelineAuditReport: async (_a, w) => {
    if (!w || w.role !== "Management") throw new Error("Management only.");
    return getManagementTimelineAuditReport();
  },
  getSyllabusEditorData: async (_a, w) => {
    requireSyllabusManagement(w);
    return getSyllabusEditorData();
  },
  saveSyllabusLesson: async (a, w) => {
    requireSyllabusManagement(w);
    return saveSyllabusLesson(a[0]);
  },
  deleteSyllabusLesson: async (a, w) => {
    requireSyllabusManagement(w);
    return deleteSyllabusLesson(a[0]);
  },
  reorderSyllabusLessons: async (a, w) => {
    requireSyllabusManagement(w);
    return reorderSyllabusLessons(a[0]);
  },
  saveSpokenChecklist: async (a, w) => {
    await gateSpokenLesson(w, a[1], a[2]);
    return spoken.saveSpokenChecklist(S(a[0]), S(a[1]), S(a[2]), a[3], S(a[4]) || S(w?.name), S(a[5]));
  },
  getSpokenLessonIndex: async (_a, w) => {
    requireStrictManagement(w);
    return spoken.getSpokenLessonIndex();
  },
  uploadSpokenAsset: async (a, w) => {
    requireStrictManagement(w);
    return spoken.uploadSpokenAsset(S(a[0]), S(a[1]), S(a[2]));
  },
  publishSpokenLessons: async (a, w) => {
    requireStrictManagement(w);
    return spoken.publishSpokenLessons(a[0]);
  },
  syncSpokenEnglishCatalog: async (a) => {
    return syncSpokenEnglishCatalog(a[0], a[1]);
  },
  generateSpokenChecklist: async (a) => {
    return generateSpokenChecklistWithGemini(S(a[0]), Number(a[1]), S(a[2]), S(a[3]), S(a[4]));
  },
  triggerSpokenEnglishSync: async (a, w) => {
    requireSyllabusManagement(w);
    return triggerSpokenEnglishSync(a[0]);
  },
  getSpokenEnglishSyncStatus: async (a, w) => {
    requireSyllabusManagement(w);
    return getSpokenEnglishSyncStatus(a[0]);
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return errJson("POST only");
  let body: any; try { body = await req.json(); } catch { return errJson("Invalid JSON body"); }
  const fn = body.fn; const args = body.args || [];
  const h = HANDLERS[fn]; if (!h) return errJson("Unknown function: " + fn);
  try {
    const token = (req.headers.get("x-session-token") || "").trim();
    const syncSecret = (req.headers.get("x-sync-secret") || "").trim();
    const who = token ? (await db.rpc("whoami", { p_token: token })).data : null;
    // No built-in fallback: if SPOKEN_SYNC_SECRET is not configured, the shared-secret route is disabled.
    const configuredSyncSecret = (Deno.env.get("SPOKEN_SYNC_SECRET") || "").trim();
    const isSyncAuthorized = !!(syncSecret && configuredSyncSecret && configuredSyncSecret.length >= 16 && syncSecret === configuredSyncSecret);
    if (!who && !isSyncAuthorized) return errJson("Not signed in or session expired.");
    const data = await h(args, who || { role: "SyncAgent" });
    return okJson(data);
  } catch (e) { return errJson(String((e as any)?.message || e)); }
});
