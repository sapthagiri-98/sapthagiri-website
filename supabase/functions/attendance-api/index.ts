// =========================================================================
// Supabase Edge Function: attendance-api  (Stage 3 — Attendance on Supabase)
// FIXED: paginates every large read so it never stops at Supabase's 1000-row
// cap. Includes daily + monthly + A4 report + absentee messaging.
// Deploy: Edge Functions → attendance-api → Via Editor → paste → Deploy.
// =========================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false }, db: { schema: "app" } });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-session-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "7200", // the browser may reuse its permission check for 2 hours
  "Content-Type": "application/json",
};
const okJson = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { headers: CORS });
const errJson = (e: string) => new Response(JSON.stringify({ ok: false, error: e }), { headers: CORS });

const S = (v: any) => (v == null ? "" : String(v)).trim();
const numText = (v: any) => S(v).replace(/\.0+$/, "");
const GRADE_ORDER: Record<string, number> = { NURSERY: 1, LKG: 2, UKG: 3, "PRE-KG": 0, PREKG: 0, PP1: 0, PP2: 1 };
function gradeWeight(n: any) { const k = S(n).toUpperCase().replace(/\s+/g, ""); if (GRADE_ORDER[k] !== undefined) return GRADE_ORDER[k]; const m = k.match(/\d+/); return m ? 100 + parseInt(m[0], 10) : 999; }
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");

// -------------------------------------------------------------------------
// SPECIAL ACCOUNT: Attendance Entry
// -------------------------------------------------------------------------
// This is deliberately keyed to the dedicated account name rather than the
// Management role. Existing Management and Teacher accounts keep their
// current attendance behavior unchanged.
const ATT_ENTRY_NAME = "attendance entry";
const ATT_ENTRY_TZ = "Asia/Kolkata";
const ATT_ENTRY_AFTERNOON_MINUTE = 12 * 60 + 30;
const ATT_ENTRY_HARD_LOCK_MINUTE = 17 * 60;

function isAttendanceEntry(who: any) {
  return S(who?.name).toLowerCase() === ATT_ENTRY_NAME;
}

function attendanceEntryClassKey(v: any) {
  const k = S(v).toUpperCase().replace(/[\s_-]+/g, "");
  if (k === "NURSERY" || k === "LKG" || k === "UKG") return k;
  if (/^GRADE[1-5]$/.test(k)) return k.replace("GRADE", "");
  if (/^[1-5]$/.test(k)) return k;
  return "";
}

function isAttendanceEntryClass(v: any) {
  return !!attendanceEntryClassKey(v);
}

function attendanceEntryNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ATT_ENTRY_TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minute: Number(get("hour")) * 60 + Number(get("minute"))
  };
}

function attendanceEntryWindow(date: string, session: string, exists: boolean) {
  const now = attendanceEntryNow();
  if (S(date).slice(0, 10) !== now.date) {
    return { allowed: false, reason: "Attendance Entry is available only for today." };
  }
  if (exists) {
    return { allowed: false, reason: "This attendance register is already saved and is frozen." };
  }
  if (now.minute >= ATT_ENTRY_HARD_LOCK_MINUTE) {
    return { allowed: false, reason: "Attendance Entry closed at 5:00 PM. Today's registers are frozen." };
  }
  const isAfternoon = S(session).toLowerCase().indexOf("after") >= 0;
  if (isAfternoon && now.minute < ATT_ENTRY_AFTERNOON_MINUTE) {
    return { allowed: false, reason: "Afternoon attendance opens at 12:30 PM." };
  }
  return { allowed: true, reason: "" };
}

function attendanceEntryRoster(cls?: string) {
  return roster(cls).then((rows) => rows.filter((s) => isAttendanceEntryClass(s.class)));
}

async function setting(key: string, dflt = "") { const { data } = await db.from("system_settings").select("value").eq("key", key).maybeSingle(); return data?.value || dflt; }
async function currentYear() { const c = await setting("CurrentYear"); if (c) return c; const { data } = await db.from("academic_years").select("year_code").eq("is_current", true).maybeSingle(); return data?.year_code || "2026-27"; }

// -------------------------------------------------------------------------
// PAGINATION HELPER — reads ALL attendance rows for a date-range + uuid set,
// paging past Supabase's default 1000-row limit. Also chunks the uuid IN()
// list so very large classes/campuses never blow the URL/filter limits.
// -------------------------------------------------------------------------
async function fetchAllAtt(uuids: string[], from: string, to: string) {
  if (!uuids.length) return [] as any[];
  const U = 300;      // uuids per IN() chunk
  const PAGE = 1000;  // rows per page
  const AT_ONCE = 6;  // further pages of one chunk read together
  const chunks: string[][] = [];
  for (let u = 0; u < uuids.length; u += U) chunks.push(uuids.slice(u, u + U));
  const readChunk = async (chunk: string[]) => {
    const page = async (n: number): Promise<any[]> => {
      // date + student + session is unique, so pages can never repeat or skip a row
      const { data, error } = await db.from("attendance_records")
        .select("student_uuid, att_date, session, status")
        .gte("att_date", from).lte("att_date", to)
        .in("student_uuid", chunk)
        .order("att_date", { ascending: true }).order("student_uuid", { ascending: true }).order("session", { ascending: true })
        .range(n * PAGE, n * PAGE + PAGE - 1);
      if (error) throw new Error(error.message);
      return data || [];
    };
    const out = await page(0);
    if (out.length < PAGE) return out;
    for (let n = 1; ; n += AT_ONCE) {
      const batch = await Promise.all(Array.from({ length: AT_ONCE }, (_, k) => page(n + k)));
      for (const rows of batch) { out.push(...rows); if (rows.length < PAGE) return out; }
    }
  };
  return (await Promise.all(chunks.map(readChunk))).flat();
}

// current active roster (student_uuid, student_id, name, class)
async function roster(cls?: string) {
  const cur = await currentYear();
  let qb = db.from("student_enrollments")
    .select("student_uuid, class, roll_number")
    .is("leaving_date", null)
    .eq("academic_year", cur);
  if (cls) qb = qb.eq("class", cls);
  const { data: enr, error: enrError } = await qb;
  if (enrError) throw new Error(enrError.message);

  const uuids = (enr || []).map((e: any) => e.student_uuid);
  const clsBy: Record<string, string> = {};
  const rollBy: Record<string, number | null> = {};
  for (const e of enr || []) {
    clsBy[e.student_uuid] = e.class;
    rollBy[e.student_uuid] = e.roll_number == null ? null : Number(e.roll_number);
  }

  if (!uuids.length) return [];

  const { data: studs, error: studsError } = await db.from("students")
    .select("student_uuid, student_id, name")
    .in("student_uuid", uuids);
  if (studsError) throw new Error(studsError.message);

  return (studs || []).map((s: any) => ({
    uuid: s.student_uuid,
    id: s.student_id,
    name: S(s.name),
    class: numText(clsBy[s.student_uuid]),
    rollNo: rollBy[s.student_uuid]
  })).sort((a: any, b: any) => {
    const ar = a.rollNo == null ? Number.MAX_SAFE_INTEGER : a.rollNo;
    const br = b.rollNo == null ? Number.MAX_SAFE_INTEGER : b.rollNo;
    return ar - br || a.name.localeCompare(b.name);
  });
}
async function uuidMap(ids: string[]) {
  const map: Record<string, string> = {};
  if (!ids.length) return map;
  const { data } = await db.from("students").select("student_uuid, student_id").in("student_id", ids);
  for (const s of data || []) map[s.student_id] = s.student_uuid;
  return map;
}

// ---- holidays covering a date -> perClass block map ----
async function holidaysForDate(date: string) {
  const { data } = await db.from("holidays").select("*").lte("date_from", date).gte("date_to", date);
  const perClass: Record<string, any> = {};
  for (const h of data || []) {
    const ses = S(h.session).toLowerCase();
    const blocksMorning = ses === "" || ses.indexOf("full") >= 0 || ses.indexOf("morning") >= 0;
    const blocksAfternoon = ses === "" || ses.indexOf("full") >= 0 || ses.indexOf("afternoon") >= 0;
    const classes = S(h.classes) ? S(h.classes).split(/[,|]/).map((x) => numText(x)) : ["ALL"];
    for (const c of classes) {
      const key = c.toUpperCase() === "ALL" ? "ALL" : c;
      const cur = perClass[key] || { blocksMorning: false, blocksAfternoon: false, reason: S(h.reason) };
      cur.blocksMorning = cur.blocksMorning || blocksMorning;
      cur.blocksAfternoon = cur.blocksAfternoon || blocksAfternoon;
      cur.reason = cur.reason || S(h.reason);
      perClass[key] = cur;
    }
  }
  return { perClass, reason: perClass["ALL"] ? perClass["ALL"].reason : "" };
}

// =========================================================================
async function getClasses(_campus?: string, who?: any) {
  const r = isAttendanceEntry(who) ? await attendanceEntryRoster() : await roster();
  const set: Record<string, boolean> = {};
  for (const s of r) if (s.class) set[s.class] = true;
  const out = Object.keys(set).sort((a, b) => gradeWeight(a) - gradeWeight(b));
  return isAttendanceEntry(who) ? out.filter(isAttendanceEntryClass) : out;
}

async function getClassAttendanceSummary(date: string, who?: any) {
  const special = isAttendanceEntry(who);
  if (special) {
    const now = attendanceEntryNow();
    if (S(date).slice(0, 10) !== now.date) throw new Error("Attendance Entry can view only today's attendance.");
  }
  const r = special ? await attendanceEntryRoster() : await roster();
  const totals: Record<string, number> = {};
  for (const s of r) totals[s.class] = (totals[s.class] || 0) + 1;
  const recs = await fetchAllAtt(r.map((s) => s.uuid), date, date); // paginated
  const agg: Record<string, any> = {};
  for (const c of Object.keys(totals)) agg[c] = { M: { present: 0, count: 0 }, A: { present: 0, count: 0 } };
  const clsByUuid: Record<string, string> = {}; for (const s of r) clsByUuid[s.uuid] = s.class;
  for (const x of recs) {
    const c = clsByUuid[x.student_uuid]; if (!agg[c]) continue;
    const k = S(x.session).toLowerCase().indexOf("after") >= 0 ? "A" : "M";
    agg[c][k].count++; if (x.status === "P") agg[c][k].present++;
  }
  const now = special ? attendanceEntryNow() : null;
  return Object.keys(totals).sort((a, b) => gradeWeight(a) - gradeWeight(b)).map((c) => {
    const mComplete = agg[c].M.count >= totals[c];
    const aComplete = agg[c].A.count >= totals[c];
    const mExists = agg[c].M.count > 0;
    const aExists = agg[c].A.count > 0;
    let morning: any = { present: agg[c].M.present, total: totals[c], status: mComplete ? "Completed" : "Pending" };
    let afternoon: any = { present: agg[c].A.present, total: totals[c], status: aComplete ? "Completed" : "Pending" };
    if (special) {
      const mWin = attendanceEntryWindow(date, "Morning", mExists);
      const aWin = attendanceEntryWindow(date, "Afternoon", aExists);
      morning = { ...morning, exists: mExists, editable: mWin.allowed, reason: mWin.reason, locked: mComplete || !mWin.allowed };
      afternoon = { ...afternoon, exists: aExists, editable: aWin.allowed, reason: aWin.reason, locked: aComplete || !aWin.allowed };
      // Before 12:30, afternoon is not available. After 12:30, an unentered
      // morning register remains available exactly as requested.
      if (now && now.minute < ATT_ENTRY_AFTERNOON_MINUTE && !aExists) {
        afternoon.editable = false;
        afternoon.locked = true;
        afternoon.reason = "Afternoon opens at 12:30 PM.";
      }
    } else {
      morning = { ...morning, exists: mExists };
      afternoon = { ...afternoon, exists: aExists };
    }
    return { className: c, morning, afternoon };
  });
}

async function loadStudents(cls: string, date: string, session: string, who?: any) {
  const special = isAttendanceEntry(who);
  if (special && !isAttendanceEntryClass(cls)) throw new Error("This account can enter Nursery through Grade 5 only.");
  if (special) {
    const now = attendanceEntryNow();
    if (S(date).slice(0, 10) !== now.date) throw new Error("Attendance Entry can enter attendance only for today.");
  }
  const r = special ? await attendanceEntryRoster(cls) : await roster(cls);
  const uuids = r.map((s) => s.uuid);
  const sessDb = S(session).toLowerCase().indexOf("after") >= 0 ? "Afternoon" : "Morning";
  let recBy: Record<string, string> = {};
  const recs = await fetchAllAtt(uuids, date, date); // paginated
  for (const x of recs) if (S(x.session) === sessDb) recBy[x.student_uuid] = x.status;
  const isEditMode = Object.keys(recBy).length > 0;
  if (special) {
    const win = attendanceEntryWindow(date, sessDb, isEditMode);
    if (!win.allowed && isEditMode) {
      return {
        students: r.map((s) => ({ id: s.id, name: s.name, status: recBy[s.uuid] || "P" })),
        isEditMode: true, frozen: true, editable: false, reason: win.reason
      };
    }
    return {
      students: r.map((s) => ({ id: s.id, name: s.name, status: recBy[s.uuid] || "P" })),
      isEditMode, frozen: !win.allowed, editable: win.allowed, reason: win.reason
    };
  }
  const students = r.map((s) => ({ id: s.id, name: s.name, status: recBy[s.uuid] || "P" }));
  return { students, isEditMode };
}

async function saveAttendance(records: any[], by: string, who?: any) {
  records = records || [];
  const special = isAttendanceEntry(who);
  if (special) {
    if (!records.length) throw new Error("No valid rows to save.");
    const date = S(records[0]?.date).slice(0, 10);
    const cls = S(records[0]?.class || records[0]?.className);
    const sess = S(records[0]?.session);
    if (!isAttendanceEntryClass(cls)) throw new Error("This account can enter Nursery through Grade 5 only.");
    const now = attendanceEntryNow();
    if (date !== now.date) throw new Error("Attendance Entry can save attendance only for today.");
    const sessDb = sess.toLowerCase().indexOf("after") >= 0 ? "Afternoon" : "Morning";
    const win = attendanceEntryWindow(date, sessDb, false);
    if (!win.allowed) throw new Error(win.reason);
    // Every submitted row must belong to the same class/session/date. This
    // prevents a crafted request from mixing registers.
    for (const x of records) {
      const xCls = S(x["class"] || x.className);
      const xSess = S(x.session).toLowerCase().indexOf("after") >= 0 ? "Afternoon" : "Morning";
      if (!isAttendanceEntryClass(xCls) || xCls !== cls || S(x.date).slice(0, 10) !== date || xSess !== sessDb)
        throw new Error("Invalid Attendance Entry register payload.");
    }
    const ids = [...new Set(records.map((x) => S(x.id)))];
    const map = await uuidMap(ids);
    const r = await attendanceEntryRoster(cls);
    const allowedIds = new Set(r.map((s) => s.id));
    const rows: any[] = [];
    for (const x of records) {
      const id = S(x.id);
      const uuid = map[id];
      if (!uuid || !allowedIds.has(id)) continue;
      rows.push({ student_uuid: uuid, class: numText(x["class"] || x.className), att_date: date,
        session: sessDb, status: (S(x.status).toUpperCase() === "A" ? "A" : "P"),
        marked_by: ATT_ENTRY_NAME, marked_at: new Date().toISOString() });
    }
    if (!rows.length) throw new Error("No valid students in this class.");
    // A previously stored row is immutable for this special account.
    const existing = await fetchAllAtt(rows.map((x) => x.student_uuid), date, date);
    const sameSession = existing.filter((x) => S(x.session) === sessDb);
    if (sameSession.length) throw new Error("This attendance register is already saved and is frozen.");
    const { error } = await db.from("attendance_records").insert(rows);
    if (error) throw new Error(error.message);
    return { saved: rows.length, frozen: true };
  }

  // Existing Management/Teacher save path remains unchanged.
  const ids = [...new Set(records.map((x) => S(x.id)))];
  const map = await uuidMap(ids);
  const rows: any[] = [];
  for (const x of records) {
    const uuid = map[S(x.id)]; if (!uuid) continue;
    const sessDb = S(x.session).toLowerCase().indexOf("after") >= 0 ? "Afternoon" : "Morning";
    rows.push({ student_uuid: uuid, class: numText(x["class"] || x.className), att_date: S(x.date),
      session: sessDb, status: (S(x.status).toUpperCase() === "A" ? "A" : "P"),
      marked_by: S(x.teacher) || by || "Admin", marked_at: new Date().toISOString() });
  }
  if (!rows.length) throw new Error("No valid rows to save.");
  const { error } = await db.from("attendance_records").upsert(rows, { onConflict: "student_uuid,att_date,session" });
  if (error) throw new Error(error.message);
  return { saved: rows.length };
}

// ---- monthly matrix ----
function monthDays(month: string) {
  const [y, m] = month.split("-").map((x) => parseInt(x, 10));
  const last = new Date(y, m, 0).getDate();
  const days = [];
  for (let d = 1; d <= last; d++) { const iso = `${y}-${pad(m)}-${pad(d)}`; const wd = new Date(y, m - 1, d).getDay(); days.push({ date: iso, day: d, label: WD[wd] }); }
  return days;
}
function codeFromSessions(m: string | undefined, a: string | undefined) {
  if (!m && !a) return "";
  if (m && a) { if (m === "P" && a === "P") return "P"; if (m === "A" && a === "A") return "A"; return m === "P" ? "M" : "N"; }
  if (m) return m === "P" ? "M" : "A";
  return a === "P" ? "N" : "A";
}
function sessionsFromCode(code: string) {
  const c = S(code).toUpperCase();
  if (c === "P") return { M: "P", A: "P" };
  if (c === "A") return { M: "A", A: "A" };
  if (c === "M") return { M: "P", A: "A" };
  if (c === "N") return { M: "A", A: "P" };
  return null;
}

async function getMonthlyAttendanceMatrix(cls: string, month: string) {
  const r = await roster(cls);
  const uuids = r.map((s) => s.uuid);
  const days = monthDays(month);
  const first = days[0].date, last = days[days.length - 1].date;
  const { data: hol } = await db.from("holidays").select("*").lte("date_from", last).gte("date_to", first);
  const holidays: Record<string, any> = {};
  for (const h of hol || []) {
    const ses = S(h.session).toLowerCase(); const full = ses === "" || ses.indexOf("full") >= 0;
    const classes = S(h.classes) ? S(h.classes).split(/[,|]/).map((x) => numText(x)) : ["ALL"];
    const applies = classes.some((c) => c.toUpperCase() === "ALL" || c === numText(cls));
    if (!applies) continue;
    for (const d of days) {
      if (d.date >= S(h.date_from).slice(0, 10) && d.date <= S(h.date_to).slice(0, 10))
        holidays[d.date] = { full, session: S(h.session), reason: S(h.reason) };
    }
  }
  const attBy: Record<string, Record<string, { M?: string; A?: string }>> = {};
  const recs = await fetchAllAtt(uuids, first, last); // paginated
  for (const x of recs) {
    const u = x.student_uuid, d = S(x.att_date).slice(0, 10);
    (attBy[u] ??= {}); (attBy[u][d] ??= {});
    if (S(x.session).toLowerCase().indexOf("after") >= 0) attBy[u][d].A = x.status; else attBy[u][d].M = x.status;
  }
  const students = r.map((s) => {
    const attendance: Record<string, string> = {};
    const perDay = attBy[s.uuid] || {};
    for (const d of days) { const cell = perDay[d.date]; if (cell) { const code = codeFromSessions(cell.M, cell.A); if (code) attendance[d.date] = code; } }
    return { id: s.id, name: s.name, rollNo: s.rollNo, attendance };
  });
  return { students, days, holidays, monthStr: month, className: numText(cls) };
}

async function saveMonthlyAttendanceMatrix(records: any[], by: string) {
  records = records || [];
  const ids = [...new Set(records.map((x) => S(x.id || x.studentId)))];
  const map = await uuidMap(ids);
  const rows: any[] = []; let cells = 0;
  for (const x of records) {
    const uuid = map[S(x.id || x.studentId)]; if (!uuid) continue;
    const code = S(x.code || x.status || x.value || x.v);
    const two = sessionsFromCode(code); if (!two) continue;
    const cls = numText(x["class"] || x.className);
    const date = S(x.date);
    cells++;
    rows.push({ student_uuid: uuid, class: cls, att_date: date, session: "Morning", status: two.M, marked_by: by || "Admin", marked_at: new Date().toISOString() });
    rows.push({ student_uuid: uuid, class: cls, att_date: date, session: "Afternoon", status: two.A, marked_by: by || "Admin", marked_at: new Date().toISOString() });
  }
  if (!rows.length) throw new Error("No editable cells to save.");
  const { error } = await db.from("attendance_records").upsert(rows, { onConflict: "student_uuid,att_date,session" });
  if (error) throw new Error(error.message);
  return { updated: cells, added: 0, sessionRows: rows.length };
}

// =========================================================================
// A4 MONTHLY REPORT + ABSENTEE MESSAGING
// =========================================================================
const REP_WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function repMonthLabel(m: string) { const [y, mm] = m.split("-").map((x) => parseInt(x, 10)); return new Date(y, mm - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" }); }
function academicStart(month: string) { const [y, mm] = month.split("-").map((x) => parseInt(x, 10)); const startYear = mm >= 6 ? y : y - 1; return `${startYear}-06-01`; }
function holKind(sessionStr: string) { const s = S(sessionStr).toLowerCase(); if (s.indexOf("summer") >= 0) return "summer"; if (s === "" || s.indexOf("full") >= 0) return "full"; if (s.indexOf("morning") >= 0) return "M"; if (s.indexOf("afternoon") >= 0) return "A"; return "full"; }
async function holidayMap(cls: string, from: string, to: string) {
  const { data } = await db.from("holidays").select("*").lte("date_from", to).gte("date_to", from);
  const map: Record<string, { kind: string; reason: string }> = {};
  for (const h of data || []) {
    const classes = S(h.classes) ? S(h.classes).split(/[,|]/).map((x) => numText(x)) : ["ALL"];
    const applies = classes.some((c) => c.toUpperCase() === "ALL" || c === numText(cls));
    if (!applies) continue;
    const kind = holKind(h.session);
    const df = S(h.date_from).slice(0, 10), dt = S(h.date_to).slice(0, 10);
    let d = new Date(df + "T00:00:00"); const end = new Date(dt + "T00:00:00");
    while (d <= end) { const key = d.toISOString().slice(0, 10); if (key >= from && key <= to && !(map[key] && map[key].kind === "full")) map[key] = { kind, reason: S(h.reason) }; d = new Date(d.getTime() + 86400000); }
  }
  return map;
}
function dayValue(m: string | undefined, a: string | undefined, kind: string) {
  const M = m || "", A = a || "";
  if (kind === "full") return { value: 0, code: "" };
  if (kind === "summer") { if (M === "A" || A === "A") return { value: 0, code: "A" }; if (M === "P" || A === "P") return { value: 1, code: "P" }; return { value: 0, code: "" }; }
  if (kind === "M") { const v = A || M; return { value: v === "P" ? 0.5 : 0, code: v === "P" ? "P" : (v ? "A" : "") }; }
  if (kind === "A") { const v = M || A; return { value: v === "P" ? 0.5 : 0, code: v === "P" ? "P" : (v ? "A" : "") }; }
  if (M === "P" && A === "P") return { value: 1, code: "P" };
  if (M === "A" && A === "A") return { value: 0, code: "A" };
  if (M === "P" && A === "A") return { value: 0.5, code: "M" };
  if (M === "A" && A === "P") return { value: 0.5, code: "N" };
  if (M && !A) return { value: M === "P" ? 0.5 : 0, code: M };
  if (A && !M) return { value: A === "P" ? 0.5 : 0, code: A };
  return { value: 0, code: "" };
}
function workingDays(from: string, to: string, hol: Record<string, { kind: string }>) {
  let n = 0; let d = new Date(from + "T00:00:00"); const end = new Date(to + "T00:00:00");
  while (d <= end) { const key = d.toISOString().slice(0, 10); const wd = d.getDay(); if (wd !== 0) { const k = hol[key]?.kind; if (k === "full") {} else if (k === "M" || k === "A") n += 0.5; else n += 1; } d = new Date(d.getTime() + 86400000); }
  return n;
}
function repPad(n: number) { return String(n).padStart(2, "0"); }

async function attMonthlyReport(cls: string, month: string) {
  cls = numText(cls);
  const [y, mm] = month.split("-").map((x) => parseInt(x, 10));
  const lastDay = new Date(y, mm, 0).getDate();
  const first = `${y}-${repPad(mm)}-01`;
  const last = `${y}-${repPad(mm)}-${repPad(lastDay)}`;
  const acadStart = academicStart(month);
  const prevEnd = new Date(new Date(first + "T00:00:00").getTime() - 86400000).toISOString().slice(0, 10);

  const [cur, r, holAll, schoolName, schoolLine1, schoolPhone] = await Promise.all([
    currentYear(), roster(cls), holidayMap(cls, acadStart, last),
    setting("SchoolName", "Sapthagiri High School E/M"),
    setting("SchoolAddress", "Vemulawada By-Pass Road, Sapthagiri Colony, Karimnagar"),
    setting("SchoolPhone", "9381118421"),
  ]);
  const uuids = r.map((s) => s.uuid);

  const holMonth: Record<string, { kind: string; reason: string }> = {};
  for (const k of Object.keys(holAll)) if (k >= first && k <= last) holMonth[k] = holAll[k];

  const days = [];
  for (let dd = 1; dd <= lastDay; dd++) {
    const iso = `${y}-${repPad(mm)}-${repPad(dd)}`;
    const wd = new Date(y, mm - 1, dd).getDay();
    const h = holMonth[iso];
    let block = "", half = "", reason = "";
    if (wd === 0) { block = "sunday"; reason = "SUNDAY"; }
    else if (h && h.kind === "full") { block = "holiday"; reason = h.reason; }
    else if (h && (h.kind === "M" || h.kind === "A")) { half = h.kind; reason = h.reason; }
    else if (h && h.kind === "summer") { half = "S"; reason = h.reason; }
    days.push({ date: iso, day: dd, label: REP_WD[wd].toUpperCase(), block, half, reason });
  }

  // ***** THE FIX: paginated fetch of the full academic span *****
  const recs = await fetchAllAtt(uuids, acadStart, last);
  const attBy: Record<string, Record<string, { M?: string; A?: string }>> = {};
  for (const x of recs) {
    const u = x.student_uuid, d = S(x.att_date).slice(0, 10);
    (attBy[u] ??= {}); (attBy[u][d] ??= {});
    if (S(x.session).toLowerCase().indexOf("after") >= 0) attBy[u][d].A = x.status; else attBy[u][d].M = x.status;
  }

  const wCurrent = workingDays(first, last, holMonth);
  const wUntil = workingDays(acadStart, prevEnd, holAll);
  const wTotal = wUntil + wCurrent;

  const students = r.map((s) => {
    const per = attBy[s.uuid] || {};
    const cells: string[] = [];
    let current = 0;
    for (const day of days) {
      if (day.block) { cells.push(""); continue; }
      const kind = day.half === "M" ? "M" : day.half === "A" ? "A" : day.half === "S" ? "summer" : "normal";
      const cell = per[day.date];
      const dv = dayValue(cell?.M, cell?.A, kind);
      cells.push(dv.code);
      current += dv.value;
    }
    let until = 0;
    for (const dkey of Object.keys(per)) {
      if (dkey < acadStart || dkey > prevEnd) continue;
      const h = holAll[dkey];
      const kind = !h ? "normal" : (h.kind === "M" ? "M" : h.kind === "A" ? "A" : h.kind === "summer" ? "summer" : "full");
      until += dayValue(per[dkey].M, per[dkey].A, kind).value;
    }
    const total = until + current;
    const pctMonth = wCurrent > 0 ? Math.round((current / wCurrent) * 100) : 0;
    const pctYear = wTotal > 0 ? Math.round((total / wTotal) * 100) : 0;
    return { rollNo: s.rollNo, id: s.id, name: s.name, cells, untilLast: until, current, total, pctMonth, pctYear };
  });

  const morning: (number | null)[] = [], afternoon: (number | null)[] = [], avg: (number | null)[] = [];
  days.forEach((day, ci) => {
    if (day.block) { morning.push(null); afternoon.push(null); avg.push(null); return; }
    let cm = 0, ca = 0;
    for (const st of students) { const c = st.cells[ci]; if (c === "P") { cm++; ca++; } else if (c === "M") cm++; else if (c === "N") ca++; }
    morning.push(cm); afternoon.push(ca); avg.push((cm + ca) / 2);
  });

  const classAvgMonth = students.length ? Math.round(students.reduce((a, s) => a + s.pctMonth, 0) / students.length) : 0;
  const classAvgYear = students.length ? Math.round(students.reduce((a, s) => a + s.pctYear, 0) / students.length) : 0;

  const school = {
    name: schoolName,
    line1: schoolLine1,
    phone: schoolPhone,
  };

  return {
    className: cls, month, monthLabel: repMonthLabel(month), academicYear: cur,
    days, students,
    working: { untilLast: wUntil, current: wCurrent, total: wTotal },
    summary: { morning, afternoon, avg },
    classAvg: { month: classAvgMonth, year: classAvgYear },
    school,
  };
}

async function attAbsentees(cls: string, date: string) {
  cls = numText(cls);
  const all = cls.toUpperCase() === "ALL";
  const rosterRows = all ? await roster() : await roster(cls);
  const uuids = rosterRows.map((s) => s.uuid);
  const byUuid: Record<string, any> = {}; for (const s of rosterRows) byUuid[s.uuid] = s;
  const recs = await fetchAllAtt(uuids, date, date); // paginated
  const recBy: Record<string, { M?: string; A?: string }> = {};
  for (const x of recs) { (recBy[x.student_uuid] ??= {}); if (S(x.session).toLowerCase().indexOf("after") >= 0) recBy[x.student_uuid].A = x.status; else recBy[x.student_uuid].M = x.status; }
  const anyMarked = Object.keys(recBy).length > 0;
  const { data: studs } = uuids.length ? await db.from("students").select("student_uuid, name, phone1").in("student_uuid", uuids) : { data: [] as any[] };
  const phoneBy: Record<string, { name: string; phone: string }> = {};
  for (const s of studs || []) phoneBy[s.student_uuid] = { name: S(s.name), phone: numText(s.phone1) };
  const out: any[] = [];
  for (const u of uuids) {
    const m = recBy[u]?.M || "", a = recBy[u]?.A || "";
    let session = "";
    if (m === "A" && a === "A") session = "full day";
    else if (m === "A" && a === "P") session = "morning session";
    else if (m === "P" && a === "A") session = "afternoon session";
    else if (m === "A" && !a) session = "morning session";
    else if (!m && a === "A") session = "afternoon session";
    if (!session) continue;
    const info = phoneBy[u] || { name: byUuid[u]?.name || "Student", phone: "" };
    out.push({ id: byUuid[u]?.id, name: info.name, phone: info.phone, class: byUuid[u]?.class || cls, session });
  }
  return { anyMarked, date, rows: out };
}

// =========================================================================
// ADD-ON for attendance-api.ts — Holidays Management (Supabase)
// Paste these 3 functions ABOVE the HANDLERS map, then register the 3 handler
// lines. Frontend holidays.js works unchanged (same fn names + shapes).
//
// Reuses existing helpers already in attendance-api.ts: db, S, numText.
// =========================================================================

// Normalize whatever the <select> sends into canonical session strings that
// the report (holKind) and reminder (is_session_blocked) both understand.
function normHolidaySession(v: string): string {
  const s = S(v).toLowerCase();
  if (s.indexOf("summer") >= 0) return "Summer Half Day";
  if (s.indexOf("morning") >= 0) return "Morning";
  if (s.indexOf("afternoon") >= 0 || s.indexOf("half") >= 0) return "Afternoon";
  return "Full Day"; // "", "full day", anything else => whole day off
}

// classes value: "ALL" for whole-school, else a clean comma list "3,7,9"
function normHolidayClasses(scope: string, list: any[]): string {
  if (S(scope).toUpperCase() !== "SELECTED") return "ALL";
  const arr = (Array.isArray(list) ? list : []).map((x) => numText(x)).filter(Boolean);
  return arr.length ? arr.join(",") : "ALL";
}

// ---- addHolidayEntry(payload) ----
async function addHolidayEntry(p: any) {
  p = p || {};
  const reason = S(p.reason).toUpperCase();
  const dateFrom = S(p.dateFrom).slice(0, 10);
  const dateTo = S(p.dateTo || p.dateFrom).slice(0, 10);
  if (!reason) return { success: false, error: "Reason is required." };
  if (!dateFrom || !dateTo) return { success: false, error: "Both dates are required." };
  if (dateFrom > dateTo) return { success: false, error: "From date cannot be after To date." };
  const row = {
    reason,
    date_from: dateFrom,
    date_to: dateTo,
    classes: normHolidayClasses(p.scope, p.classes),
    session: normHolidaySession(p.session),
    applies_to_staff: p.appliesToStaff !== false, // default true (Everyone)
  };
  const { error } = await db.from("holidays").insert(row);
  if (error) return { success: false, error: error.message };
  return { success: true };
}

// ---- getAllHolidays() -> list shaped for the UI ----
async function getAllHolidays() {
  const { data, error } = await db.from("holidays")
    .select("id, reason, date_from, date_to, classes, session, applies_to_staff")
    .order("date_from", { ascending: false })
    .order("id", { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []).map((h: any) => ({
    rowIndex: h.id,
    reason: S(h.reason) || "Holiday",
    dateFrom: S(h.date_from).slice(0, 10),
    dateTo: S(h.date_to).slice(0, 10),
    classes: S(h.classes) || "ALL",
    session: S(h.session) || "Full Day",
    appliesToStaff: h.applies_to_staff !== false,
  }));
}

// ---- deleteHolidayRow(rowIndex) ----
async function deleteHolidayRow(rowIndex: any) {
  const id = parseInt(S(rowIndex), 10);
  if (!id) return { success: false, error: "Invalid holiday id." };
  const { error } = await db.from("holidays").delete().eq("id", id);
  if (error) return { success: false, error: error.message };
  return { success: true };
}

// =========================================================================
// REGISTER inside the HANDLERS map in attendance-api.ts:
//
//   addHolidayEntry:  (a) => addHolidayEntry(a[0]),
//   getAllHolidays:   () => getAllHolidays(),
//   deleteHolidayRow: (a) => deleteHolidayRow(a[0]),
//
// And add to config.js SUPABASE_ATT_FNS:
//   "addHolidayEntry","getAllHolidays","deleteHolidayRow"
// =========================================================================

// =========================================================================
const PREAUTH = new Set<string>([]);
const HANDLERS: Record<string, (a: any[], who: any) => Promise<any>> = {
  getClasses: (a, who) => getClasses(a[0], who),
  getHolidaysForDate: (a) => holidaysForDate(S(a[0])),
  getClassAttendanceSummary: (a, who) => getClassAttendanceSummary(S(a[0]), who),
  loadStudents: (a, who) => loadStudents(S(a[0]), S(a[1]), S(a[2]), who),
  saveAttendance: (a, who) => saveAttendance(a[0], who?.name, who),
  getMonthlyAttendanceMatrix: (a) => getMonthlyAttendanceMatrix(S(a[0]), S(a[1])),
  saveMonthlyAttendanceMatrix: (a, who) => saveMonthlyAttendanceMatrix(a[0], who?.name),
  attMonthlyReport: (a) => attMonthlyReport(S(a[0]), S(a[1])),
  attAbsentees: (a) => attAbsentees(S(a[0]), S(a[1])),
  addHolidayEntry:  (a) => addHolidayEntry(a[0]),
  getAllHolidays:   () => getAllHolidays(),
  deleteHolidayRow: (a) => deleteHolidayRow(a[0]),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return errJson("POST only");
  let body: any; try { body = await req.json(); } catch { return errJson("Invalid JSON body"); }
  const fn = body.fn; const args = body.args || [];
  const h = HANDLERS[fn]; if (!h) return errJson("Unknown function: " + fn);
  try {
    let who: any = null;
    if (!PREAUTH.has(fn)) {
      const token = (req.headers.get("x-session-token") || "").trim();
      who = token ? (await db.rpc("whoami", { p_token: token })).data : null;
      if (!who) return errJson("Not signed in or session expired.");
    }
    if (who && isAttendanceEntry(who) && !new Set([
      "getClasses", "getHolidaysForDate", "getClassAttendanceSummary", "loadStudents", "saveAttendance"
    ]).has(fn)) {
      return errJson("Attendance Entry account is limited to daily attendance entry.");
    }
    const data = await h(args, who);
    return okJson(data);
  } catch (e) { return errJson(String((e as any)?.message || e)); }
});
