// =========================================================================
// Supabase Edge Function: staff-attendance-api   (v3)
// Same architecture/auth as attendance-api: Deno.serve, schema "app",
// whoami(p_token), {ok,data} envelope, HANDLERS map.
//
// Migrates: My Attendance Log (staff)  +  Staff Attendance (Management)
//
// v3 changes (FULL replacement — paste the whole file):
//   1) Only staff with a real shift (s1_in + s1_out set) are considered at
//      all — this is what removes "Admin" from the Staff-on-a-date list.
//   2) workDays: each user only counts as scheduled on the weekdays they
//      actually work (e.g. Srinivas Pulloori = Monday & Thursday only).
//      Every other day shows "Not Scheduled" instead of "Absent".
//   3) Only staff with a biometric_assignments row covering the requested
//      month are included in the Management monthly view — this removes
//      "MNR — No biometric" from ever appearing as Absent.
//   4) Punches are resolved to whoever held the biometric code ON THAT
//      DATE (history-safe), so reassigning a code to a new joiner never
//      corrupts a leaver's past attendance.
//
// Secrets required:
//   TEAMOFFICE_CORP_ID / TEAMOFFICE_USERNAME / TEAMOFFICE_PASSWORD
// Deploy: Edge Functions → staff-attendance-api → Via Editor → paste → Deploy.
// =========================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { holidayCampuses, staffCampusMap, campusesOfStaff, holidayAppliesToStaff, type Campus } from "./holiday-scope.ts";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false }, db: { schema: "app" } });

// Required secrets. There are deliberately NO fallback values: a missing secret must fail closed, never fall back to a literal credential.
function need(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Missing required secret ${name}`);   // never echo values
  return v;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-session-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const okJson  = (data: unknown) => new Response(JSON.stringify({ ok: true,  data }),  { headers: CORS });
const errJson = (e: string)     => new Response(JSON.stringify({ ok: false, error: e }), { headers: CORS });

const S = (v: any) => (v == null ? "" : String(v)).trim();
const pad = (n: number) => String(n).padStart(2, "0");
const isoKey = (y: number, m0: number, d: number) => `${y}-${pad(m0 + 1)}-${pad(d)}`;
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function toWorkDays(v: any): number[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
}

// "HH:MM[:SS]" or "DD/MM/YYYY HH:MM:SS" -> minutes since midnight
function toMin(v: any): number | null {
  if (v == null || v === "" || v === "-") return null;
  let s = String(v).trim();
  if (s.indexOf(" ") >= 0) s = s.split(" ").pop() as string;
  const p = s.split(":");
  if (p.length >= 2) {
    const h = parseInt(p[0], 10), m = parseInt(p[1], 10);
    if (!isNaN(h) && !isNaN(m)) return h * 60 + m;
  }
  return null;
}
function hm(v: any): string {
  const m = typeof v === "number" ? v : toMin(v);
  if (m == null || isNaN(m)) return "-";
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

async function callerRole(who: any): Promise<string> {
  if (who && who.role) return String(who.role);
  const name = who && who.name ? String(who.name) : "";
  if (!name) return "";
  const { data } = await db.from("users").select("role").ilike("name", name).limit(1);
  return data && data[0] ? String(data[0].role) : "";
}

// ---- biometric cloud download (all employees, one call) -------------
async function downloadPunches(fromStr: string, toStr: string) {
  // A missing secret must fail loudly (outside the try below): returning [] would make every employee look absent.
  const cred = `${need("TEAMOFFICE_CORP_ID")}:${need("TEAMOFFICE_USERNAME")}:${need("TEAMOFFICE_PASSWORD")}:true`;   // read lazily: a missing secret fails this call with a clear error instead of stopping the whole function
  try {
    const url = `https://api.etimeoffice.com/api/DownloadPunchData?Empcode=ALL&FromDate=${fromStr}&ToDate=${toStr}`;
    const r = await fetch(url, { headers: { Authorization: "Basic " + btoa(cred) } });
    const j = await r.json().catch(() => ({}));
    return Array.isArray((j as any)?.PunchData) ? (j as any).PunchData : [];
  } catch (_e) { return []; }
}

// raw punches -> { code: { "YYYY-MM-DD": [times...] } }  (unresolved, by CODE)
function parsePunchDateTime(p: any): { date: string; time: string } | null {
  const rawDate = p?.PunchDate ?? p?.punchDate ?? p?.Punch_Date ?? p?.DateTime ?? p?.datetime ?? p?.Timestamp ?? p?.timestamp ?? "";
  const rawTime = p?.PunchTime ?? p?.punchTime ?? p?.Punch_Time ?? p?.Time ?? p?.time ?? "";
  const raw = String(rawDate || "").trim();
  const timeOnly = String(rawTime || "").trim();

  const normaliseTime = (v: string) => {
    const m = v.match(/(?:^|[ T_])([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?/);
    return m ? `${pad(+m[1])}:${m[2]}:${m[3] || "00"}` : "";
  };

  if (raw) {
    let m = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})[ T_]+(\d{1,2}:\d{2}(?::\d{2})?)/);
    if (m) return { date: `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`, time: normaliseTime(m[4]) };

    m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T _]+(\d{1,2}:\d{2}(?::\d{2})?)/);
    if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: normaliseTime(m[4]) };

    m = raw.match(/^(\d{4})\/(\d{2})\/(\d{2})[T _]+(\d{1,2}:\d{2}(?::\d{2})?)/);
    if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: normaliseTime(m[4]) };

    m = raw.match(/^(\d{2})-(\d{2})-(\d{4})[ T_]+(\d{1,2}:\d{2}(?::\d{2})?)/);
    if (m) return { date: `${m[3]}-${m[2]}-${m[1]}`, time: normaliseTime(m[4]) };

    const iso = new Date(raw);
    if (!isNaN(iso.getTime())) {
      const yyyy = iso.getFullYear(), mm = iso.getMonth() + 1, dd = iso.getDate();
      const hh = iso.getHours(), mi = iso.getMinutes(), ss = iso.getSeconds();
      return { date: `${yyyy}-${pad(mm)}-${pad(dd)}`, time: `${pad(hh)}:${pad(mi)}:${pad(ss)}` };
    }
  }

  if (timeOnly) {
    const tm = normaliseTime(timeOnly);
    if (tm && raw) {
      const d = raw.match(/(\d{4})-(\d{2})-(\d{2})/) || raw.match(/(\d{2})\/(\d{2})\/(\d{4})/);
      if (d) {
        return d[1].length === 4
          ? { date: `${d[1]}-${d[2]}-${d[3]}`, time: tm }
          : { date: `${d[3]}-${d[2]}-${d[1]}`, time: tm };
      }
    }
  }
  return null;
}

function groupPunchesByCode(rows: any[]) {
  const map: Record<string, Record<string, string[]>> = {};
  for (const p of rows) {
    const codeRaw = p?.Empcode ?? p?.empcode ?? p?.EmpCode ?? p?.employeeCode ?? p?.EmployeeCode ?? "";
    const code = String(codeRaw).trim().padStart(4, "0");
    if (!code || code === "0000") continue;
    const parsed = parsePunchDateTime(p);
    if (!parsed || !parsed.time) continue;
    (map[code] = map[code] || {});
    (map[code][parsed.date] = map[code][parsed.date] || []).push(parsed.time);
  }
  for (const c in map) for (const d in map[c]) map[c][d].sort();
  return map;
}

// =========================================================================
// HISTORY-SAFE RESOLUTION: code -> user, using the assignment valid on the
// PUNCH DATE (not "today"). Returns { userId: { date: [times] } } plus a list
// of any punches that couldn't be resolved (no assignment covers that date)
// so nothing is silently dropped or misattributed.
// =========================================================================
async function resolvePunchesToUsers(byCode: Record<string, Record<string, string[]>>) {
  const codes = Object.keys(byCode);
  const byUser: Record<number, Record<string, string[]>> = {};
  const unresolved: { code: string; date: string; count: number }[] = [];
  if (!codes.length) return { byUser, unresolved };

  const { data: assignments } = await db.from("biometric_assignments")
    .select("biometric_code,user_id,valid_from,valid_to")
    .in("biometric_code", codes);

  const byCodeAssignments: Record<string, any[]> = {};
  for (const a of assignments || []) (byCodeAssignments[a.biometric_code] ??= []).push(a);

  for (const code of codes) {
    const rows = byCodeAssignments[code] || [];
    for (const date of Object.keys(byCode[code])) {
      const holder = rows.find((a) => date >= a.valid_from && (!a.valid_to || date <= a.valid_to));
      if (!holder) { unresolved.push({ code, date, count: byCode[code][date].length }); continue; }
      (byUser[holder.user_id] ??= {})[date] = byCode[code][date];
    }
  }
  return { byUser, unresolved };
}

// ---- which users have ANY biometric assignment covering [firstDate,lastDate] ----
async function eligibleUserIdsForMonth(firstDate: string, lastDate: string): Promise<Set<number>> {
  const { data, error } = await db.from("biometric_assignments")
    .select("user_id,valid_from,valid_to")
    .lte("valid_from", lastDate)
    .or("valid_to.is.null,valid_to.gte." + firstDate);
  if (error) throw new Error(error.message);
  return new Set((data || []).map((r: any) => Number(r.user_id)));
}

// ---- staff holiday map (full-day and half-day, applies_to_staff) -----
type StaffHoliday = {
  reason: string;
  full: boolean;
  morning: boolean;
  afternoon: boolean;
};

async function loadStaffHolidayRows(y: number, m0: number) {
  const start = isoKey(y, m0, 1), end = isoKey(y, m0, new Date(y, m0 + 1, 0).getDate());
  const { data, error } = await db.from("holidays")
    .select("reason,date_from,date_to,session,applies_to_staff,classes")
    .eq("applies_to_staff", true)
    .lte("date_from", end).gte("date_to", start);
  if (error) throw new Error(error.message);
  return data || [];
}
/** campus of each teacher, from the timetable (classes they teach) */
async function loadStaffCampuses() {
  const { data } = await db.from("hw_timetable").select("class,teacher_name");
  return staffCampusMap(data || []);
}
async function staffHolidayMap(y: number, m0: number, staffCampuses: Set<Campus> | null = null, rows?: any[]) {
  const start = isoKey(y, m0, 1), end = isoKey(y, m0, new Date(y, m0 + 1, 0).getDate());
  const out: Record<string, StaffHoliday> = {};
  const data = (rows || await loadStaffHolidayRows(y, m0))
    .filter((h: any) => holidayAppliesToStaff(holidayCampuses(h.classes), staffCampuses));   // Nursery–5 = Primary staff only, 6–10 = High School only, ALL = everyone

  (data || []).forEach((h: any) => {
    const rawSession = String(h.session || "").trim().toLowerCase();
    const isFullDay = rawSession === "" || rawSession.indexOf("full") >= 0;
    const isMorning = !isFullDay && (
      rawSession.indexOf("morning") >= 0 ||
      rawSession === "am" ||
      rawSession.indexOf("first") >= 0
    );
    const isAfternoon = !isFullDay && (
      rawSession.indexOf("afternoon") >= 0 ||
      rawSession === "pm" ||
      rawSession.indexOf("second") >= 0
    );

    const a = new Date(String(h.date_from).slice(0,10) + "T00:00:00");
    const b = new Date(String(h.date_to).slice(0,10)   + "T00:00:00");
    for (let d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) {
      const k = isoKey(d.getFullYear(), d.getMonth(), d.getDate());
      if (k < start || k > end) continue;

      const current = out[k] || { reason: "Holiday", full: false, morning: false, afternoon: false };
      current.reason = h.reason || current.reason || "Holiday";

      if (isFullDay || (!isMorning && !isAfternoon)) {
        current.full = true;
        current.morning = true;
        current.afternoon = true;
      } else {
        current.morning = current.morning || isMorning;
        current.afternoon = current.afternoon || isAfternoon;
        if (current.morning && current.afternoon) current.full = true;
      }

      out[k] = current;
    }
  });
  return out;
}

// =========================================================================
/* MANUAL ATTENDANCE ADJUSTMENTS: raw biometric data remains untouched. */
async function getAttendanceAdjustments(userId: number, fromDate: string, toDate: string) {
  const { data, error } = await db.from("attendance_adjustments").select("*")
    .eq("user_id", userId).gte("attendance_date", fromDate).lte("attendance_date", toDate)
    .order("attendance_date").order("created_at");
  if (error) throw new Error(error.message);
  return data || [];
}
function adjustmentPunches(rows: any[]) {
  return rows.filter((r) => {
    const t = String(r.entry_type || r.type || "").toLowerCase();
    return t === "punch" || t === "manual_punch" || t === "manual punch";
  }).map((r) => ({
    session: String(r.session || "").toLowerCase(),
    punchType: String(r.punch_type || r.punch || r.direction || "").toUpperCase(),
    rawTime: r.punch_time || r.time || r.entry_time,
    time: hm(r.punch_time || r.time || r.entry_time),
    reason: r.reason || ""
  })).filter((r) => r.time !== "-");
}
const STATUS_ENTRY_TYPES = new Set([
  "STATUS",
  "LEAVE",
  "ATTENDANCE",
  "DUTY",
  "OFFICIAL_DUTY",
  "CONTINUOUS_DUTY",
]);

function adjustmentStatus(rows: any[]) {
  const candidates = rows.filter((r) =>
    STATUS_ENTRY_TYPES.has(String(r.entry_type || r.type || "").trim().toUpperCase())
  );
  if (!candidates.length) return null;

  return candidates.reduce((latest: any, row: any) => {
    const latestStamp = new Date(String(latest.updated_at || latest.created_at || "")).getTime();
    const rowStamp = new Date(String(row.updated_at || row.created_at || "")).getTime();

    if (!isNaN(latestStamp) && !isNaN(rowStamp)) {
      if (rowStamp > latestStamp) return row;
      if (rowStamp < latestStamp) return latest;
    } else if (!isNaN(rowStamp) && isNaN(latestStamp)) {
      return row;
    } else if (isNaN(rowStamp) && !isNaN(latestStamp)) {
      return latest;
    }

    // Deterministic fallback for legacy rows with missing/equal timestamps.
    return (Number(row.id) || 0) >= (Number(latest.id) || 0) ? row : latest;
  });
}

function manualStatusInput(x: any): string {
  if (!x || typeof x !== "object") return "";

  const values = [
    x.statusOverride,
    x.status,
    x.statusValue,
    x.selectedStatus,
    x.correctionStatus,
    x.newStatus,
    x.leaveType,
    x.leave_type,
    x.correctionType,
    x.correction,
    x.session,
  ].map(S).filter(Boolean);

  if (!values.length) return "";

  const clean = (v: string) =>
    v.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();

  // The UI has separate Correction and Status fields. Search every supplied
  // value so "Correction = Leave" + "Status = Half Day" is never stored as Leave.
  const halfDay = values.find((v) => {
    const c = clean(v);
    return c === "half day" ||
      c === "halfday" ||
      c === "half day leave" ||
      c === "0.5" ||
      c === "half";
  });
  if (halfDay) return halfDay;

  const present = values.find((v) => clean(v) === "present");
  if (present) return present;

  const late = values.find((v) => clean(v) === "late");
  if (late) return late;

  const absent = values.find((v) => clean(v) === "absent");
  if (absent) return absent;

  const leave = values.find((v) => clean(v) === "leave");
  if (leave) return leave;

  return values[0];
}

function normaliseManualStatus(entryType: string, statusValue: string) {
  const entry = String(entryType || "").trim().toUpperCase();
  const raw = String(statusValue || "").trim();
  const clean = raw.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");

  // If the user selected Half Day anywhere (status/session/correction/entry type)
  if (
    clean === "half day" ||
    clean === "halfday" ||
    clean === "half day leave" ||
    clean === "0.5" ||
    clean === "half" ||
    entry === "HALF_DAY" ||
    entry === "HALFDAY"
  ) {
    return { entryType: "STATUS", status: "Half Day" };
  }

  if (clean === "present" || entry === "PRESENT") {
    return { entryType: "STATUS", status: "Present" };
  }
  if (clean === "late" || entry === "LATE") {
    return { entryType: "STATUS", status: "Late" };
  }
  if (clean === "absent" || entry === "ABSENT") {
    return { entryType: "STATUS", status: "Absent" };
  }
  if (clean === "leave" || entry === "LEAVE") {
    return { entryType: "LEAVE", status: "Leave" };
  }

  return {
    entryType: entry === "OFFICIAL_DUTY" || entry === "CONTINUOUS_DUTY" ? "DUTY" : entry,
    status: raw || (entry === "LEAVE" ? "Leave" : null)
  };
}

function effectiveAdjustmentStatus(row: any): { status: string; entryType: string } {
  const entryType = String(row?.entry_type || row?.type || "").trim().toUpperCase();

  // Read all legacy/status-like fields, not just the status column.
  const input = manualStatusInput(row);
  const normalised = normaliseManualStatus(entryType, input);
  if (normalised.status) return { status: normalised.status, entryType: normalised.entryType };

  if (entryType === "LEAVE") return { entryType: "LEAVE", status: "Leave" };
  if (entryType === "DUTY" || entryType === "OFFICIAL_DUTY" || entryType === "CONTINUOUS_DUTY") {
    return { entryType: "DUTY", status: "Present" };
  }
  return { entryType, status: "" };
}

async function clearStatusAdjustmentsForDate(
  userId: number,
  date: string,
  keepId: number | null = null,
) {
  const { data, error } = await db.from("attendance_adjustments")
    .select("id,entry_type")
    .eq("user_id", userId)
    .eq("attendance_date", date);

  if (error) throw new Error(error.message);

  const ids = (data || [])
    .filter((r: any) => {
      const type = String(r.entry_type || "").trim().toUpperCase();
      return STATUS_ENTRY_TYPES.has(type) &&
        (keepId == null || Number(r.id) !== keepId);
    })
    .map((r: any) => Number(r.id))
    .filter((id: number) => Number.isFinite(id));

  if (!ids.length) return;

  const { error: deleteError } = await db.from("attendance_adjustments")
    .delete()
    .in("id", ids);

  if (deleteError) throw new Error(deleteError.message);
}

async function saveAttendanceAdjustment(who: any, args: any[]) {
  const x: any = args.length === 1 && args[0] && typeof args[0] === "object" ? args[0] : {
    userId: args[0], date: args[1], entryType: args[2], session: args[3],
    punchType: args[4], punchTime: args[5], statusOverride: args[6], reason: args[7]
  };

  const userId = Number(x.userId), date = S(x.date), entryType = S(x.entryType).toUpperCase();
  if (!userId || !date || !entryType) throw new Error("Employee, date and entry type are required.");

  const statusInput = manualStatusInput(x);
  const normalised = normaliseManualStatus(entryType, statusInput);

  const rawSession = S(x.session).toUpperCase();
  const sessionVal = rawSession === "SINGLE" ? "ALL" : (rawSession || "ALL");

  const base = {
    user_id: userId,
    attendance_date: date,
    entry_type: normalised.entryType,
    session: sessionVal,
    punch_type: S(x.punchType).toUpperCase() || null,
    punch_time: S(x.punchTime) || null,
    status: normalised.status,
    reason: S(x.reason) || null
  };

  const punchRows = Array.isArray(x.punches) ? x.punches : null;
  const rows = punchRows && punchRows.length
    ? punchRows.map((p: any) => ({
        ...base,
        entry_type: "PUNCH",
        session: S(p.session) || base.session,
        punch_type: S(p.punchType || p.punch_type) || null,
        punch_time: S(p.time || p.punchTime || p.punch_time) || null
      }))
    : [base];

  if (entryType === "PUNCH" && rows.some((r: any) => !r.punch_time))
    throw new Error("Punch time is required.");

  // One effective status correction per employee/date. Preserve manual punches.
  if (entryType !== "PUNCH") {
    await clearStatusAdjustmentsForDate(userId, date);
  }

  const { data, error } = await db.from("attendance_adjustments")
    .insert(rows).select("*");
  if (error) throw new Error(error.message);
  return data && data.length === 1 ? data[0] : (data || []);
}

async function updateAttendanceAdjustment(who: any, args: any[]) {
  const id = Number(args[0]);

  // Support both current object payloads and the older positional form:
  // [id, userId, date, entryType, session, punchType, punchTime, status, reason]
  const x: any = (
    args.length >= 2 &&
    args[1] &&
    typeof args[1] === "object" &&
    !Array.isArray(args[1])
  )
    ? args[1]
    : {
        userId: args[1],
        date: args[2],
        entryType: args[3],
        session: args[4],
        punchType: args[5],
        punchTime: args[6],
        statusOverride: args[7],
        reason: args[8],
      };

  if (!id) throw new Error("Adjustment id is required.");

  const entryType = S(x.entryType || x.type).toUpperCase();
  const statusInput = manualStatusInput(x);
  const normalised = normaliseManualStatus(entryType, statusInput);
  const userId = Number(x.userId), date = S(x.date);

  if (!userId || !date || !entryType) {
    throw new Error("Employee, date and entry type are required.");
  }

  const rawSession = S(x.session).toUpperCase();
  const sessionVal = rawSession === "SINGLE" ? "ALL" : (rawSession || "ALL");

  const payload: any = {
    user_id: userId,
    attendance_date: date,
    entry_type: normalised.entryType,
    session: sessionVal,
    punch_type: S(x.punchType).toUpperCase() || null,
    punch_time: S(x.punchTime) || null,
    status: normalised.status,
    reason: S(x.reason) || null
  };

  // Make Half Day/Present/Absent/Leave mutually exclusive for this date.
  // Also removes duplicate legacy corrections made by earlier versions.
  if (entryType !== "PUNCH") {
    await clearStatusAdjustmentsForDate(userId, date, id);
  }

  const { data, error } = await db.from("attendance_adjustments")
    .update(payload).eq("id", id).select("*").single();
  if (error) throw new Error(error.message);
  return data;
}

async function clearAttendanceAdjustments(who: any, args: any[]) {
  const userId = Number(args[0]), date = S(args[1]);
  if (!userId || !date) throw new Error("Employee and date are required.");
  const { error } = await db.from("attendance_adjustments").delete()
    .eq("user_id", userId).eq("attendance_date", date);
  if (error) throw new Error(error.message);
  return { success: true, resetToBiometric: true };
}

async function resetAttendanceAdjustments(who: any, args: any[]) {
  return clearAttendanceAdjustments(who, args);
}
// =========================================================================
//  CORE — port of processAttendanceLogs (per staff, per month)
//  v3: now takes workDays and marks non-working weekdays as "Not Scheduled"
//  instead of "Absent" (this is the Srinivas-Pulloori-only-Mon/Thu fix).
// =========================================================================
function processAttendanceLogs(
  punchesByDate: Record<string, string[]>,
  y: number, m0: number, shift: any, holidays: Record<string, StaffHoliday>,
  workDays: number[],
) {
  const calendar: Record<string, any> = {};
  const stats = { present: 0, late: 0, absent: 0, totalLateMinutes: 0, halfDays: 0 };
  const todayD = new Date();
  todayD.setHours(23, 59, 59, 999);

  const daysInMonth = new Date(y, m0 + 1, 0).getDate();
  const scheduled = toWorkDays(workDays);

  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(y, m0, d);
    const key = isoKey(y, m0, d);
    const weekday = dt.getDay();

    if (holidays[key]?.full) {
      calendar[key] = {
        status: holidays[key].reason,
        isHoliday: true,
        in1: "-", out1: "-", in2: "-", out2: "-",
        hasDeficit: false, gaps: "-"
      };
    } else if (scheduled.indexOf(weekday) < 0) {
      calendar[key] = {
        status: "Not Scheduled",
        isNotScheduled: true,
        in1: "-", out1: "-", in2: "-", out2: "-",
        hasDeficit: false, gaps: "-"
      };
    } else if (
      dt.getDay() === 0 &&
      String(shift.sunday).toUpperCase() !== "FLEXIBLE" &&
      scheduled.indexOf(0) < 0
    ) {
      calendar[key] = {
        status: "Weekly Off",
        in1: "-", out1: "-", in2: "-", out2: "-",
        hasDeficit: false, gaps: "-"
      };
    } else if (dt > todayD) {
      calendar[key] = {
        status: "Pending",
        in1: "-", out1: "-", in2: "-", out2: "-",
        hasDeficit: false, gaps: "-"
      };
    } else {
      calendar[key] = {
        status: "Absent",
        in1: "-", out1: "-", in2: "-", out2: "-",
        hasDeficit: false,
        gaps: "No shift punch records logged"
      };
      stats.absent++;
    }
  }

  const isDual = String(shift.shiftType).toUpperCase() === "DUAL";

  const s1In = toMin(shift.s1In);
  const s1Out = toMin(shift.s1Out);

  const s2In = isDual ? toMin(shift.s2In) : null;
  const s2Out = isDual ? toMin(shift.s2Out) : null;

  const grace = Number(shift.grace) || 0;

  // Business rule:
  // Full-day staff arriving after 12:00 are half-day.
  const fullDayCutoff = 12 * 60;

  /*
   * Evaluate one scheduled session.
   *
   * Important:
   * A session can be classified even when there is only ONE punch.
   * This fixes the current bug where actual=0 causes the half-day test
   * to fail for one-punch late arrivals.
   */
  const evaluateSession = (
    sessionIn: number | null,
    sessionOut: number | null,
    punchStrings: string[]
  ) => {
    const values = punchStrings
      .map(toMin)
      .filter((v): v is number => v != null)
      .sort((a, b) => a - b);

    const first = values.length > 0 ? values[0] : null;
    const last = values.length > 1 ? values[values.length - 1] : null;

    const expected =
      sessionIn != null && sessionOut != null
        ? Math.max(0, sessionOut - sessionIn)
        : 0;

    const actual =
      first != null && last != null && last > first
        ? last - first
        : 0;

    const halfPoint =
      sessionIn != null && sessionOut != null
        ? sessionIn + expected / 2
        : null;

    const missing = values.length === 0;
    const onePunch = values.length === 1;

    const late =
      first != null &&
      sessionIn != null &&
      first > sessionIn + grace;

    /*
     * If arrival is at or after the midpoint of the scheduled session,
     * less than or equal to half of the session remains.
     */
    const arrivalPastHalf =
      first != null &&
      halfPoint != null &&
      first >= halfPoint;

    /*
     * If there are complete IN/OUT punches and the employee actually
     * worked less than half of the scheduled session.
     */
    const workedLessThanHalf =
      actual > 0 &&
      expected > 0 &&
      actual < expected / 2;

    return {
      values,
      first,
      last,
      expected,
      actual,
      halfPoint,
      missing,
      onePunch,
      late,
      arrivalPastHalf,
      workedLessThanHalf
    };
  };

  Object.keys(calendar).forEach((date) => {
    if (!calendar[date]) return;

    if (
      calendar[date].isNotScheduled ||
      calendar[date].status === "Pending"
    ) {
      return;
    }

    const originalIsHoliday = !!calendar[date].isHoliday;
    const holidayInfo = holidays[date] || null;
    const morningHoliday = !!holidayInfo?.morning && !holidayInfo?.full;
    const afternoonHoliday = !!holidayInfo?.afternoon && !holidayInfo?.full;

    // A full-day holiday with no punches remains a holiday and is not
    // evaluated as an attendance day. If punches exist, Holiday Duty is
    // handled below.
    if (originalIsHoliday && !(punchesByDate[date] || []).length) return;

    if (calendar[date].status === "Absent") {
      stats.absent--;
    }

    const punches = (punchesByDate[date] || [])
      .slice()
      .sort((a, b) => (toMin(a) ?? 9999) - (toMin(b) ?? 9999));

    calendar[date].in1 = "-";
    calendar[date].out1 = "-";
    calendar[date].in2 = "-";
    calendar[date].out2 = "-";

    let morningPunches: string[] = [];
    let afternoonPunches: string[] = [];

    if (isDual && s1In != null && s1Out != null && s2In != null && s2Out != null) {
      // When one session is a staff holiday, every punch belongs to the
      // remaining working session. This prevents a holiday afternoon punch
      // boundary from making the employee look like the afternoon session
      // was missing/late.
      if (morningHoliday && !afternoonHoliday) {
        afternoonPunches = punches.slice();
      } else if (afternoonHoliday && !morningHoliday) {
        morningPunches = punches.slice();
      } else {
        const sessionSplit = s1Out + (s2In - s1Out) / 2;
        punches.forEach((ps) => {
          const p = toMin(ps);
          if (p == null) return;
          if (p < sessionSplit) {
            morningPunches.push(ps);
          } else {
            afternoonPunches.push(ps);
          }
        });
      }
      
      // If employee only punched twice total across the entire day (morning start and evening finish)
      if (!morningHoliday && !afternoonHoliday && punches.length === 2 && morningPunches.length === 1 && afternoonPunches.length === 1) {
        // Continuous full day: Morning In is punches[0], Afternoon Out is punches[1]
        // Mark missing intermediate punches cleanly rather than duplicating punches
        calendar[date].in1 = hm(punches[0]);
        calendar[date].out1 = "-";
        calendar[date].in2 = "-";
        calendar[date].out2 = hm(punches[1]);
      } else {
        calendar[date].in1 = morningPunches.length > 0 ? hm(morningPunches[0]) : "-";
        calendar[date].out1 = morningPunches.length > 1 ? hm(morningPunches[morningPunches.length - 1]) : "-";
        calendar[date].in2 = afternoonPunches.length > 0 ? hm(afternoonPunches[0]) : "-";
        calendar[date].out2 = afternoonPunches.length > 1 ? hm(afternoonPunches[afternoonPunches.length - 1]) : "-";
      }
    } else {
      morningPunches = punches;
      calendar[date].in1 = punches.length > 0 ? hm(punches[0]) : "-";
      calendar[date].out1 = punches.length > 1 ? hm(punches[punches.length - 1]) : "-";
      calendar[date].in2 = "-";
      calendar[date].out2 = "-";
    }

    const morning = evaluateSession(
      s1In,
      s1Out,
      isDual && morningHoliday ? [] : morningPunches
    );
    const afternoon = isDual
      ? evaluateSession(s2In, s2Out, afternoonHoliday ? [] : afternoonPunches)
      : null;

    /*
     * Overall actual/expected time is retained for deficit reporting,
     * but it is NO LONGER the primary half-day decision.
     */
    const morningRequired = !originalIsHoliday && !morningHoliday;
    const afternoonRequired = isDual && !originalIsHoliday && !afternoonHoliday;

    const expected =
      (morningRequired ? morning.expected : 0) +
      (afternoonRequired && afternoon ? afternoon.expected : 0);

    const actual =
      (morningRequired ? morning.actual : 0) +
      (afternoonRequired && afternoon ? afternoon.actual : 0);

    const deficit =
      actual > 0 && actual < expected
        ? expected - actual
        : 0;

    calendar[date].hasDeficit = deficit > 0;

    calendar[date].gaps =
      deficit > 0
        ? `Short by ${Math.floor(deficit / 60)}h ${deficit % 60}m`
        : "-";

    /*
     * Late calculations.
     */
    const late1 = morningRequired && morning.late;
    const late2 = afternoonRequired && !!afternoon?.late;

    const lateMinutes1 =
      late1 &&
      morning.first != null &&
      s1In != null
        ? Math.max(0, morning.first - s1In)
        : 0;

    const lateMinutes2 =
      late2 &&
      afternoon?.first != null &&
      s2In != null
        ? Math.max(0, afternoon.first - s2In)
        : 0;

    stats.totalLateMinutes +=
      lateMinutes1 + lateMinutes2;
    const maxLateMinutes = Math.max(lateMinutes1, lateMinutes2);
    calendar[date].lateByMinutes = maxLateMinutes;
    calendar[date].lateBy = maxLateMinutes > 0 ? `${Math.floor(maxLateMinutes / 60)}h ${maxLateMinutes % 60}m` : "0m";
    calendar[date].lateSession = lateMinutes1 >= lateMinutes2 && lateMinutes1 > 0 ? "Morning" : lateMinutes2 > 0 ? "Afternoon" : "";

    /*
     * Holiday duty always wins.
     */
    if (originalIsHoliday) {
      calendar[date].status = "Holiday Duty";
      calendar[date].isHolidayDuty = true;
      stats.present++;
      return;
    }

    /*
     * ================================================================
     * SINGLE SHIFT
     * ================================================================
     */
    if (!isDual) {
      /*
       * Determine what type of SINGLE shift this is.
       *
       * Morning-only:
       *   shift ends by 13:00.
       *
       * Afternoon-only:
       *   shift starts at/after 12:00.
       *
       * Full-day:
       *   shift spans noon.
       */
      const morningOnly =
        s1Out != null &&
        s1Out <= fullDayCutoff;

      const afternoonOnly =
        s1In != null &&
        s1In >= fullDayCutoff;

      const fullDay =
        !morningOnly &&
        !afternoonOnly;

      /*
       * A partial staff holiday applies only to the corresponding part of
       * the working day. The closed session must never create leave,
       * absence, or a short-time penalty.
       */
      const applicableMorningHoliday = morningHoliday && !afternoonOnly;
      const applicableAfternoonHoliday = afternoonHoliday && !morningOnly;

      // The complete single shift is itself a holiday. Nothing is required.
      if (
        (morningOnly && applicableMorningHoliday) ||
        (afternoonOnly && applicableAfternoonHoliday)
      ) {
        calendar[date].status = holidayInfo?.reason || "Holiday";
        calendar[date].isHoliday = true;
        calendar[date].in1 = "-";
        calendar[date].out1 = "-";
        calendar[date].gaps = "-";
        return;
      }

      // Full-day single-shift staff work only the non-holiday half. Missing
      // that remaining half is a Half Day, not a full-day Leave.
      if (fullDay && applicableAfternoonHoliday) {
        const morningPresent = punches.some((p) => {
          const t = toMin(p);
          return t != null && t < fullDayCutoff;
        });

        if (!morningPresent) {
          calendar[date].status = "Half Day";
          calendar[date].gaps = "Morning session missed; afternoon was a holiday";
          stats.halfDays++;
          return;
        }

        // The normal "left before afternoon session" rule does not apply
        // because the afternoon session was closed.
        calendar[date].hasDeficit = false;
        calendar[date].status = late1 ? "Late" : "Present";
        if (late1) stats.late++;
        else stats.present++;
        calendar[date].gaps = morning.onePunch ? "Missing Out Punch" : "-";
        return;
      }

      if (fullDay && applicableMorningHoliday) {
        const afternoonPresent = punches.some((p) => {
          const t = toMin(p);
          return t != null && t >= fullDayCutoff;
        });

        if (!afternoonPresent) {
          calendar[date].status = "Half Day";
          calendar[date].gaps = "Afternoon session missed; morning was a holiday";
          stats.halfDays++;
          return;
        }

        // There is no configured second shift for a single full-day profile,
        // so do not compare an afternoon arrival against the morning start.
        calendar[date].hasDeficit = false;
        calendar[date].status = "Present";
        stats.present++;
        calendar[date].gaps = morning.onePunch ? "Missing Out Punch" : "-";
        return;
      }

      /*
       * No punch at all = genuine absence.
       */
      if (morning.missing) {
        calendar[date].status = "Absent";
        calendar[date].gaps =
          "No shift punch records logged";
        stats.absent++;
        return;
      }

      /*
       * DYNAMIC SHIFT-AWARE EVALUATION (Single Shift)
       */
      const scheduledShiftDuration = (s1In != null && s1Out != null) ? Math.max(0, s1Out - s1In) : 480;
      const isPartTimeMorning = s1Out != null && s1Out <= (13 * 60);
      const isPartTimeAfternoon = s1In != null && s1In >= (12 * 60);
      const isFullDayProfile = !isPartTimeMorning && !isPartTimeAfternoon;

      if (isPartTimeMorning) {
        if (morning.arrivalPastHalf || morning.workedLessThanHalf) {
          calendar[date].status = "Half Day";
          calendar[date].gaps = morning.onePunch ? "Late arrival — less than half session remains" : "Worked less than half of scheduled morning shift";
          stats.halfDays++;
          return;
        }
      } else if (isPartTimeAfternoon) {
        if (morning.arrivalPastHalf || morning.workedLessThanHalf) {
          calendar[date].status = "Half Day";
          calendar[date].gaps = morning.onePunch ? "Late arrival — less than half session remains" : "Worked less than half of scheduled afternoon shift";
          stats.halfDays++;
          return;
        }
      } else if (isFullDayProfile) {
        const afternoonStartCutoff = 13 * 60 + 30;

        if (morning.first != null && morning.first > fullDayCutoff) {
          calendar[date].status = "Half Day";
          calendar[date].gaps = "Arrived after 12:00 (Morning session missed)";
          stats.halfDays++;
          return;
        }

        if (morning.last != null && morning.last < afternoonStartCutoff && !morning.onePunch) {
          calendar[date].status = "Half Day";
          calendar[date].gaps = `Left at ${hm(morning.last)} before afternoon session`;
          stats.halfDays++;
          return;
        }

        if (morning.actual > 0 && morning.actual < (scheduledShiftDuration * 0.6) && !morning.onePunch) {
          calendar[date].status = "Half Day";
          calendar[date].gaps = `Worked only ${Math.floor(morning.actual / 60)}h ${morning.actual % 60}m`;
          stats.halfDays++;
          return;
        }
      }

      const halfDayByArrival =
        morning.arrivalPastHalf;

      const halfDayByWorkedTime =
        morning.workedLessThanHalf;

      if (halfDayByArrival || halfDayByWorkedTime) {
        calendar[date].status = "Half Day";

        if (morning.onePunch) {
          calendar[date].gaps =
            "Late arrival — less than half session remains";
        } else {
          calendar[date].gaps =
            "Worked less than half of scheduled session";
        }

        stats.halfDays++;
        return;
      }

      if (late1) {
        calendar[date].status = "Late";
        stats.late++;
      } else {
        calendar[date].status = "Present";
        stats.present++;
      }

      if (morning.onePunch) {
        calendar[date].gaps = "Missing Out Punch";
      }

      return;
    }

    /*
     * ================================================================
     * DUAL SHIFT
     * ================================================================
     *
     * Each session is judged independently.
     */
    // A half-day holiday excuses the corresponding session from absence/leave
    // calculations. The other session is still evaluated normally.
    const morningMissing = morningRequired ? morning.missing : false;
    const afternoonMissing = afternoonRequired ? !!afternoon?.missing : false;

    const morningHalf =
      morningRequired && (morning.arrivalPastHalf || morning.workedLessThanHalf);

    const afternoonHalf =
      afternoonRequired && !!afternoon && (
        afternoon.arrivalPastHalf || afternoon.workedLessThanHalf
      );

    /*
     * BOTH non-holiday sessions missing = full absence.
     */
    if (morningMissing && afternoonMissing) {
      calendar[date].status = "Absent";
      calendar[date].gaps = "No session punch records logged";
      stats.absent++;
      return;
    }

    // For Dual shift: Only treat a non-holiday session as lost if it has NO
    // punch at all, or if both IN and OUT exist and worked time is less than 45 minutes.
    const morningLost = morningRequired && (morning.missing || (morning.actual > 0 && morning.actual < 45));
    const afternoonLost = afternoonRequired && !!afternoon && (afternoon.missing || (afternoon.actual > 0 && afternoon.actual < 45));

    if (morningLost || afternoonLost) {
      const lostSessions: string[] = [];
      if (morningLost) lostSessions.push("Morning");
      if (afternoonLost) lostSessions.push("Afternoon");

      calendar[date].status = "Half Day";
      calendar[date].gaps = `${lostSessions.join(" + ")} session lost`;
      stats.halfDays++;
      return;
    }

    /*
     * Both scheduled sessions were attended sufficiently.
     */
    if (late1 || late2) {
      const ctx =
        late1 && late2
          ? " (Both Sessions)"
          : late1
            ? " (Morning)"
            : " (Afternoon)";

      calendar[date].status =
        "Late" + ctx;

      stats.late++;
    } else {
      calendar[date].status = "Present";
      stats.present++;
    }

    /*
     * One punch in a session means the person attended, but the
     * corresponding OUT punch is missing.
     */
    if (
      morning.onePunch ||
      afternoon?.onePunch
    ) {
      calendar[date].gaps =
        "Missing Session Out Punch";
    }
  });

  stats.absent = Math.max(0, stats.absent);

  return { calendar, stats };
}

function monthWindow(month: string) {
  let base = new Date();
  if (month) { const p = String(month).split("-"); base = new Date(+p[0], (+p[1]) - 1, 1); }
  const y = base.getFullYear(), m0 = base.getMonth();
  const first = new Date(y, m0, 1), last = new Date(y, m0 + 1, 0);
  const fmt = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  return { y, m0, from: fmt(first) + "_00:00", to: fmt(last) + "_23:59" };
}

// v3: only staff with a REAL shift configured (s1_in AND s1_out not null)
// are considered staff at all — this is what removes "Admin" from the list.
async function activeStaff() {
  const { data, error } = await db.from("users")
    .select("id,name,role,biometric_code,shift_type,s1_in,s1_out,s2_in,s2_out,grace_minutes,sunday_policy,work_days,active")
    .eq("active", true)
    .not("s1_in", "is", null)
    .not("s1_out", "is", null);
  if (error) throw new Error(error.message);
  return (data || []).map((u: any) => ({
    id: u.id, name: u.name, designation: u.role,
    empCode: u.biometric_code ? String(u.biometric_code).padStart(4, "0") : "",
    workDays: toWorkDays(u.work_days),
    shift: {
      shiftType: String(u.shift_type || "SINGLE").toUpperCase(),
      s1In: u.s1_in, s1Out: u.s1_out, s2In: u.s2_in, s2Out: u.s2_out,
      grace: Number(u.grace_minutes) || 0, sunday: String(u.sunday_policy || "Off").toUpperCase(),
    },
  }));
}

// ---- FN 1 — My Attendance Log (one staff) ----
async function getTimesheetData(name: string, month: string) {
  const { data: rows } = await db.from("users")
    .select("id,name,role,biometric_code,shift_type,s1_in,s1_out,s2_in,s2_out,grace_minutes,sunday_policy,work_days")
    .ilike("name", name).limit(1);
  const u = (rows || [])[0];
  const shift = u ? {
    shiftType: String(u.shift_type || "SINGLE").toUpperCase(),
    s1In: u.s1_in, s1Out: u.s1_out, s2In: u.s2_in, s2Out: u.s2_out,
    grace: Number(u.grace_minutes) || 0, sunday: String(u.sunday_policy || "Off").toUpperCase(),
  } : { shiftType: "SINGLE", s1In: "07:00", s1Out: "16:30", grace: 5, sunday: "OFF" };
  const workDays = u ? toWorkDays(u.work_days) : [1,2,3,4,5,6];

  if (!u || !u.s1_in || !u.s1_out)
    return { calendar: {}, stats: { present: 0, late: 0, absent: 0, halfDays: 0 }, userShiftProfile: { shiftType: shift.shiftType } };

  const { y, m0, from, to } = monthWindow(month);
  const byCode = groupPunchesByCode(await downloadPunches(from, to));
  const { byUser } = await resolvePunchesToUsers(byCode);   // history-safe: code -> real owner for each date
  const holidays = await staffHolidayMap(y, m0, campusesOfStaff(await loadStaffCampuses(), u.name));
  const mine: Record<string, string[]> = { ...(byUser[u.id] || {}) };
  const adjustments = await getAttendanceAdjustments(u.id, isoKey(y, m0, 1), isoKey(y, m0, new Date(y, m0 + 1, 0).getDate()));
  for (const r of adjustments) {
    const ps = adjustmentPunches([r]);
    if (!ps.length) continue;
    const d = String(r.attendance_date).slice(0, 10);
    mine[d] = [...(mine[d] || []), ...ps.map((p) => p.rawTime)].sort();
  }
  const res = processAttendanceLogs(mine, y, m0, shift, holidays, workDays);
  for (const r of adjustments) {
    const d = String(r.attendance_date).slice(0, 10), st = adjustmentStatus([r]);
    if (!res.calendar[d] || !st) continue;
    const eff = effectiveAdjustmentStatus(st);
    if (eff.status) res.calendar[d].status = eff.status;
    res.calendar[d].gaps = st.reason || res.calendar[d].gaps;
    res.calendar[d].attendanceSource = "Manual";
  }
  return { calendar: res.calendar, stats: res.stats,
           userShiftProfile: { shiftType: shift.shiftType, name: u.name,
             s1In: shift.s1In, s1Out: shift.s1Out, s2In: shift.s2In, s2Out: shift.s2Out } };
}

// ---- FN 2 — Staff Attendance (Management, whole month, all staff) ----
async function getManagementMonthlyBulkPayload(month: string) {
  const staff = await activeStaff();
  const { y, m0, from, to } = monthWindow(month);
  const firstDate = isoKey(y, m0, 1);
  const lastDate = isoKey(y, m0, new Date(y, m0 + 1, 0).getDate());

  // v3: exclude anyone with NO biometric history covering this month at all
  // (this is what removes "MNR — No biometric" from ever showing as Absent).
  const eligibleIds = await eligibleUserIdsForMonth(firstDate, lastDate);
  const eligibleStaff = staff.filter((st: any) => eligibleIds.has(Number(st.id)));

  const holidayRows = await loadStaffHolidayRows(y, m0);
  const campusOf = await loadStaffCampuses();
  const holidayMaps = new Map<string, Record<string, StaffHoliday>>();
  const holidaysFor = async (name: string) => { const cs = campusesOfStaff(campusOf, name); const key = cs ? [...cs].sort().join("+") : "*"; if (!holidayMaps.has(key)) holidayMaps.set(key, await staffHolidayMap(y, m0, cs, holidayRows)); return holidayMaps.get(key)!; };
  const punches = groupPunchesByCode(await downloadPunches(from, to));   // ONE download for everyone
  const { byUser, unresolved } = await resolvePunchesToUsers(punches);    // history-safe resolution
  const { data: allAdjustments, error: adjustmentError } = await db.from("attendance_adjustments").select("*")
    .gte("attendance_date", firstDate).lte("attendance_date", lastDate);
  if (adjustmentError) throw new Error(adjustmentError.message);
  const adjustmentsByUserDate: Record<string, any[]> = {};
  for (const r of allAdjustments || []) {
    const k = `${Number(r.user_id)}|${String(r.attendance_date).slice(0, 10)}`;
    (adjustmentsByUserDate[k] ??= []).push(r);
  }

  const calendarMap: Record<string, any> = {};
  const daysInMonth = new Date(y, m0 + 1, 0).getDate();
  for (let d = 1; d <= daysInMonth; d++) calendarMap[isoKey(y, m0, d)] = { Present: [], Late: [], Absent: [], HalfDay: [], Leave: [] };

  const summaryReport: any[] = [];
  for (const st of eligibleStaff) {
    const holidays = await holidaysFor(st.name);
    const mine: Record<string, string[]> = { ...(byUser[st.id] || {}) };
    const staffAdjustments = Object.keys(adjustmentsByUserDate).filter((k) => k.startsWith(`${Number(st.id)}|`)).flatMap((k) => adjustmentsByUserDate[k]);
    for (const r of staffAdjustments) {
      const ps = adjustmentPunches([r]);
      if (!ps.length) continue;
      const d = String(r.attendance_date).slice(0, 10);
      mine[d] = [...(mine[d] || []), ...ps.map((p) => p.rawTime)].sort();
    }
    const audit = processAttendanceLogs(mine, y, m0, st.shift, holidays, st.workDays);
    for (const k of Object.keys(audit.calendar)) {
      const adj = adjustmentsByUserDate[`${Number(st.id)}|${k}`] || [];
      if (!adj.length) continue;
      const statusAdj = adjustmentStatus(adj);
      if (statusAdj) {
        const eff = effectiveAdjustmentStatus(statusAdj);
        if (eff.status) audit.calendar[k].status = eff.status;
        audit.calendar[k].gaps = statusAdj.reason || audit.calendar[k].gaps;
        audit.calendar[k].manualReason = statusAdj.reason || "";
      }
      audit.calendar[k].attendanceSource = "Manual";
    }
    let p = 0, a = 0, l = 0, h = 0, lv = 0;
    Object.keys(audit.calendar).forEach((k) => {
      if (!calendarMap[k]) return;
      const day = audit.calendar[k];
      const status = String(day.status).trim();
      if (status === "Not Scheduled" || status === "Weekly Off" || status === "Pending") return; // never counted
      const adj = adjustmentsByUserDate[`${Number(st.id)}|${k}`] || [];
      const meta = {
        userId: st.id, date: k, name: st.name, designation: st.designation,
        shiftType: st.shift.shiftType, s1In: st.shift.s1In, s1Out: st.shift.s1Out,
        s2In: st.shift.s2In, s2Out: st.shift.s2Out,
        in1: day.in1, out1: day.out1, in2: day.in2, out2: day.out2, status,
        gaps: day.gaps, lateByMinutes: day.lateByMinutes || 0,
        lateBy: day.lateBy || "0m", lateSession: day.lateSession || "",
        attendanceSource: day.attendanceSource || (adj.length ? "Manual" : "Biometric"),
        source: adj.length ? "manual" : "biometric",
        manualAdjustments: adj, manualReason: day.manualReason || ""
      };
      if (status.startsWith("Half Day"))      { calendarMap[k].HalfDay.push(meta); h++; }
      else if (status.startsWith("Late"))     { calendarMap[k].Late.push(meta);    l++; }
      else if (status === "Present" || status === "Holiday Duty") { calendarMap[k].Present.push(meta); p++; }   // reported on a holiday = present, a working day for them
      else if (status === "Absent")           { calendarMap[k].Absent.push(meta);  a++; }
      else if (status === "Leave")            { calendarMap[k].Leave.push(meta);   lv++; }
    });
    const latePenalty = Math.floor(l / 3) * 0.5;
    summaryReport.push({ userId: st.id, name: st.name, designation: st.designation,
      shiftType: st.shift.shiftType, s1In: st.shift.s1In, s1Out: st.shift.s1Out,
      s2In: st.shift.s2In, s2Out: st.shift.s2Out,
      present: p + l + h, absent: a, late: l, halfDay: h, leave: lv,
      totalLeaves: lv + a + (h * 0.5) + latePenalty });
  }

  // surfaced, never silent: punches whose code has no assignment covering that date
  return {
    success: true, calendarMap, summaryReport, unresolvedPunches: unresolved,
    staffDirectory: eligibleStaff.map((st: any) => ({
      userId: st.id, name: st.name, designation: st.designation,
      shiftType: st.shift.shiftType, s1In: st.shift.s1In, s1Out: st.shift.s1Out,
      s2In: st.shift.s2In, s2Out: st.shift.s2Out
    }))
  };
}

// ---- FN 3 — Salary slips (from app.salary_slips) ----
async function getTeacherAvailableSalarySlips(name: string) {
  const { data } = await db.from("salary_slips")
    .select("*").ilike("staff_name", name).order("month", { ascending: false });
  let ambiguous = false;
  if (name && name.trim().indexOf(" ") < 0) {
    const { data: clash } = await db.from("users").select("name").ilike("name", name + " %");
    ambiguous = (clash || []).length > 0;
  }
  const slips = (data || []).map((s: any) => ({
    monthLabel: s.month_label || (() => { const p = String(s.month).split("-"); return `${MONTHS[(+p[1]) - 1]} ${p[0]}`; })(),
    viewUrl: s.view_url, downloadUrl: s.download_url,
  }));
  return { slips, ambiguous };
}

// =========================================================================
const PREAUTH = new Set<string>([]);   // every function needs a session
const HANDLERS: Record<string, (a: any[], who: any) => Promise<any>> = {
  getTimesheetData:               (a) => getTimesheetData(S(a[0]), S(a[1])),
  getTeacherAvailableSalarySlips: (a) => getTeacherAvailableSalarySlips(S(a[0])),
  getManagementMonthlyBulkPayload: async (a, w) => {
    const role = await callerRole(w);
    if (role !== "Management") throw new Error("Management only.");
    return getManagementMonthlyBulkPayload(S(a[0]));
  },
  saveAttendanceAdjustment: async (a, w) => {
    const role = await callerRole(w);
    if (role !== "Management") throw new Error("Management only.");
    return saveAttendanceAdjustment(w, a);
  },
  updateAttendanceAdjustment: async (a, w) => {
    const role = await callerRole(w);
    if (role !== "Management") throw new Error("Management only.");
    return updateAttendanceAdjustment(w, a);
  },
  clearAttendanceAdjustments: async (a, w) => {
    const role = await callerRole(w);
    if (role !== "Management") throw new Error("Management only.");
    return clearAttendanceAdjustments(w, a);
  },
  resetAttendanceAdjustments: async (a, w) => {
    const role = await callerRole(w);
    if (role !== "Management") throw new Error("Management only.");
    return resetAttendanceAdjustments(w, a);
  },
  getAttendanceAdjustments: async (a, w) => {
    const role = await callerRole(w);
    if (role !== "Management") throw new Error("Management only.");
    const userId = Number(a[0]), date = S(a[1]);
    if (!userId || !date) throw new Error("Employee and date are required.");
    return getAttendanceAdjustments(userId, date, date);
  },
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
    const data = await h(args, who);
    return okJson(data);
  } catch (e) { return errJson(String((e as any)?.message || e)); }
});
