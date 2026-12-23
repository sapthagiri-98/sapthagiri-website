// ============================================================================
// Supabase Edge Function: payroll-api
// Sapthagiri Salary Management / Payroll
// ============================================================================
// POST { fn, args } -> { ok:true, data } / { ok:false, error }
// Uses the existing portal session token via x-session-token.
// No PDF is stored. Salary slips are generated client-side from the saved
// payroll snapshot.
//
// Deploy as: payroll-api
// ============================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false }, db: { schema: "app" } },
);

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
const N = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const money = (v: any) => Math.round(N(v) * 100) / 100;
const roundLeave = (v: any) => Math.round(N(v) * 2) / 2;
const today = () => new Date().toISOString().slice(0, 10);
const monthKey = (v: any) => {
  const s = S(v);
  if (!/^\d{4}-\d{2}$/.test(s)) throw new Error("Month must be YYYY-MM.");
  return s + "-01";
};
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const previousMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};
const isAcademicYearStart = (month: string) => month.endsWith("-06");

async function whoami(token: string) {
  if (!token) throw new Error("Not signed in or session expired.");
  const { data, error } = await db.rpc("whoami", { p_token: token });
  if (error || !data) throw new Error("Not signed in or session expired.");
  return data;
}

async function requireManagement(who: any) {
  if (String(who?.role || "") !== "Management") throw new Error("Management only.");
}

async function verifyPayrollPassword(password: string) {
  const pw = S(password);
  if (!pw) throw new Error("Payroll password is required.");

  const expected = S(Deno.env.get("PAYROLL_MODULE_PASSWORD"));

  if (!expected) {
    throw new Error("Payroll module password has not been configured.");
  }

  if (pw !== expected) {
    throw new Error("Incorrect payroll password.");
  }

  return true;
}

async function audit(who: any, action: string, entity: string, entityId: string, previousValue: any, newValue: any) {
  await db.from("audit_logs").insert({
    module: "Payroll",
    user_name: S(who?.name),
    action,
    entity,
    entity_id: entityId,
    previous_value: previousValue == null ? null : previousValue,
    new_value: newValue == null ? null : newValue,
  });
}

const NON_PAYROLL_USER_IDS = new Set<number>([72]);

async function activeStaff() {
  const { data, error } = await db.from("users")
    .select("id,name,role,active,whatsapp,biometric_code,s1_in,s1_out,shift_type")
    .eq("active", true)
    .not("name", "ilike", "Admin")
    .not("name", "ilike", "Attendance Entry")
    .order("name");
  if (error) throw new Error(error.message);
  return (data || []).filter((u: any) => !NON_PAYROLL_USER_IDS.has(Number(u.id)));
}

async function assignmentFor(userId: number, month: string) {
  const start = month + "-01";
  const end = monthEnd(month);
  const { data, error } = await db.from("staff_salary_assignments")
    .select("*").eq("user_id", userId)
    .lte("effective_from", end)
    .or(`effective_to.is.null,effective_to.gte.${start}`)
    .order("effective_from", { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return data?.[0] || null;
}

/** assignmentFor() for many people in one read: the newest assignment covering the month, per person. */
async function assignmentsFor(userIds: number[], month: string): Promise<Record<string, any>> {
  const map: Record<string, any> = {};
  if (!userIds.length) return map;
  const start = month + "-01", end = monthEnd(month), PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("staff_salary_assignments")
      .select("*").in("user_id", userIds)
      .lte("effective_from", end)
      .or(`effective_to.is.null,effective_to.gte.${start}`)
      .order("effective_from", { ascending: false }).order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const a of data || []) map[String(a.user_id)] ??= a;   // newest first, so the first one wins
    if (!data || data.length < PAGE) return map;
  }
}

async function allAssignments(month: string) {
  const staff = await activeStaff();
  const byUser = await assignmentsFor(staff.map((u: any) => Number(u.id)), month);
  const out: any[] = [];
  for (const u of staff) {
    const a = byUser[String(u.id)] || null;
    out.push({
      userId: u.id, name: u.name, role: u.role,
      assignment: a ? {
        id: a.id, monthlySalary: N(a.monthly_salary), annualPaidLeave: N(a.annual_paid_leave),
        joiningDate: a.joining_date, effectiveFrom: a.effective_from, effectiveTo: a.effective_to,
        notes: a.notes || "",
      } : null,
    });
  }
  return out;
}

/** Closing paid-leave balance of the latest saved month before this one, per person, in one read.
 *  Nobody saved before (or June, the start of the academic year) = not in the map = full annual leave. */
async function previousBalances(userIds: number[], month: string): Promise<Record<string, any>> {
  const map: Record<string, any> = {};
  if (!userIds.length || isAcademicYearStart(month)) return map;
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("payroll_monthly")
      .select("user_id,paid_leave_balance")
      .in("user_id", userIds)
      .lt("payroll_month", month + "-01")
      .order("payroll_month", { ascending: false }).order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const r of data || []) map[String(r.user_id)] ??= r;   // newest month first, so the first one wins
    if (!data || data.length < PAGE) return map;
  }
}

async function getExistingRows(month: string) {
  const { data, error } = await db.from("payroll_monthly")
    .select("*").eq("payroll_month", month + "-01");
  if (error) throw new Error(error.message);
  const map: Record<string, any> = {};
  for (const r of data || []) map[String(r.user_id)] = r;
  return map;
}

async function getLeaveAdjustments(month: string) {
  const { data, error } = await db.from("payroll_adjustments")
    .select("id,user_id,value,reason,created_at,created_by")
    .eq("payroll_month", month + "-01")
    .eq("adjustment_type", "paid_leave_credit")
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const map: Record<string, any[]> = {};
  for (const r of data || []) {
    const key = String(r.user_id);
    if (!map[key]) map[key] = [];
    map[key].push({
      id: r.id,
      value: roundLeave(r.value),
      reason: S(r.reason),
      createdAt: r.created_at,
      createdBy: S(r.created_by),
    });
  }
  return map;
}

async function fetchAttendanceSummary(month: string, token: string) {
  const base = `${Deno.env.get("SUPABASE_URL")}/functions/v1/staff-attendance-api`;
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const r = await fetch(base, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + anon,
      "apikey": anon,
      "x-session-token": token,
    },
    body: JSON.stringify({ fn: "getManagementMonthlyBulkPayload", args: [month] }),
  });
  const text = await r.text();
  let j: any; try { j = JSON.parse(text); } catch { throw new Error("Attendance service returned an invalid response."); }
  if (!j.ok) throw new Error(j.error || "Could not load staff attendance.");
  return j.data?.summaryReport || [];
}

async function calculateMonth(month: string, token: string) {
  const [staff, attendance, existing, leaveAdjustments, aliasRes, userRes] = await Promise.all([
    allAssignments(month),
    fetchAttendanceSummary(month, token),
    getExistingRows(month),
    getLeaveAdjustments(month),
    db.from("teacher_aliases").select("alias_name,user_id"),
    db.from("users").select("id,name").eq("active", true),
  ]);
  const assignments = [...staff];

  const { data: aliases, error: aliasError } = aliasRes;
  if (aliasError) throw new Error(aliasError.message);

  const aliasMap: Record<string, number> = {};
  for (const a of aliases || []) aliasMap[S(a.alias_name).toLowerCase()] = Number(a.user_id);

  const { data: users, error: userError } = userRes;
  if (userError) throw new Error(userError.message);

  const nameMap: Record<string, number> = {};
  for (const u of users || []) nameMap[S(u.name).toLowerCase()] = Number(u.id);

  const attByUserId: Record<string, any> = {};
  for (const x of attendance) {
    const raw = S(x.name).toLowerCase();
    const uid = aliasMap[raw] || nameMap[raw];
    if (uid) attByUserId[String(uid)] = x;
  }

  const assignmentIds = new Set(assignments.map((x: any) => Number(x.userId)));
  const historicalIds = Object.keys(existing)
    .map(Number)
    .filter((id) => id && !assignmentIds.has(id));

  if (historicalIds.length) {
    const { data: historicalUsers, error: historicalUserError } = await db.from("users")
      .select("id,name,role,active")
      .in("id", historicalIds);
    if (historicalUserError) throw new Error(historicalUserError.message);

    const past = await assignmentsFor((historicalUsers || []).map((u: any) => Number(u.id)), month);
    for (const u of historicalUsers || []) {
      const a = past[String(u.id)];
      if (a) {
        assignments.push({
          userId: u.id,
          name: u.name,
          role: u.role,
          assignment: a,
        });
      }
    }
  }

  // Only people without a saved row for this month need last month's closing balance.
  const balances = await previousBalances(
    assignments.filter((x: any) => x.assignment && !existing[String(x.userId)]).map((x: any) => Number(x.userId)), month);

  const rows: any[] = [];
  for (const item of assignments) {
    const u = item;
    const a = u.assignment;

    if (!a) continue;

    const old = existing[String(u.userId)];
    const annual = N(a.annualPaidLeave);

    const adjustments = leaveAdjustments[String(u.userId)] || [];
    const adjustmentTotal = roundLeave(
      adjustments.reduce((sum, x) => sum + N(x.value), 0)
    );

    const baseOpening = old
      ? roundLeave(old.paid_leave_opening == null
        ? old.paid_leave_credit
        : old.paid_leave_opening)
      : (balances[String(u.userId)] ? roundLeave(balances[String(u.userId)].paid_leave_balance) : roundLeave(annual));

    const opening = old
      ? roundLeave(old.paid_leave_credit == null ? baseOpening : old.paid_leave_credit)
      : roundLeave(Math.max(0, baseOpening + adjustmentTotal));

    const attendanceRow = attByUserId[String(u.userId)] || {};
    const automaticAttendanceLeave = roundLeave(attendanceRow.totalLeaves || 0);
    const manualAttendanceLeave = old?.manual_attendance_leave == null
      ? null
      : roundLeave(old.manual_attendance_leave);

    const totalLeave = old?.status === "Paid"
      ? roundLeave(old.paid_leave_used == null ? automaticAttendanceLeave : old.paid_leave_used)
      : (manualAttendanceLeave == null ? automaticAttendanceLeave : manualAttendanceLeave);

    const latePenalty = old
      ? roundLeave(old.late_penalty_leave)
      : roundLeave(Math.floor(N(attendanceRow.late || 0) / 3) * 0.5);

    const manualUnpaid = old?.manual_unpaid_leave == null ? null : roundLeave(old.manual_unpaid_leave);
    const unpaid = old?.status === "Paid"
      ? roundLeave(old.unpaid_leave == null
        ? (manualUnpaid == null ? Math.max(0, totalLeave - opening) : manualUnpaid)
        : old.unpaid_leave)
      : (manualUnpaid == null
        ? roundLeave(Math.max(0, totalLeave - opening))
        : roundLeave(manualUnpaid));

    const paidUsed = old?.status === "Paid"
      ? roundLeave(old.paid_leave_used == null ? Math.max(0, totalLeave - unpaid) : old.paid_leave_used)
      : roundLeave(Math.max(0, totalLeave - unpaid));

    const balance = old?.status === "Paid"
      ? roundLeave(old.paid_leave_balance == null ? Math.max(0, opening - paidUsed) : old.paid_leave_balance)
      : roundLeave(Math.max(0, opening - paidUsed));

    const salary = money(a.monthlySalary);

    const isPulloori = Number(u.userId) === 76;
    let scheduledClassUnits = 0;

    if (isPulloori) {
      const [py, pm] = month.split("-").map(Number);
      const daysInMonth = new Date(Date.UTC(py, pm, 0)).getUTCDate();

      for (let day = 1; day <= daysInMonth; day++) {
        const dow = new Date(Date.UTC(py, pm - 1, day)).getUTCDay();
        if (dow === 1 || dow === 4) {
          scheduledClassUnits += 2;
        }
      }
    }

    const joiningDate = a.joiningDate ? S(a.joiningDate) : null;
    const monthStart = month + "-01";
    const monthEndDate = monthEnd(month);
    let joiningDaysUnpaid = 0;

    if (joiningDate && joiningDate > monthStart && joiningDate <= monthEndDate) {
      const jd = new Date(joiningDate + "T00:00:00Z");
      joiningDaysUnpaid = Math.max(0, jd.getUTCDate() - 1);
    }

    const dailyRate = salary / 30;
    const joiningDeduction = money(dailyRate * joiningDaysUnpaid);

    let calculatedDeduction: number;
    let calculatedNet: number;

    if (isPulloori && (!old || old.status !== "Paid")) {
      // FIX: Base deduction on unpaid leave units instead of total leave
      const classRate = scheduledClassUnits > 0
        ? salary / scheduledClassUnits
        : 0;
      calculatedDeduction = money(unpaid * classRate);
      calculatedNet = money(salary - calculatedDeduction);
    } else {
      calculatedDeduction = money(joiningDeduction + unpaid * dailyRate);
      calculatedNet = money(salary - calculatedDeduction);
    }

    const manualDeduction = old?.manual_deduction == null
      ? null
      : money(old.manual_deduction);

    const totalDeduction = manualDeduction == null
      ? calculatedDeduction
      : manualDeduction;

    const isHistoricalSnapshot =
      !!old &&
      typeof old.payment_comment === "string" &&
      old.payment_comment.toLowerCase().includes("historical");

    const storedNet = old?.net_salary == null ? null : money(old.net_salary);
    const manualNet = old?.manual_net_salary == null
      ? null
      : money(old.manual_net_salary);

    const net = manualNet != null
      ? manualNet
      : (isHistoricalSnapshot && storedNet != null ? storedNet : calculatedNet);

    rows.push({
      userId: u.userId,
      name: (() => {
        const attName = S(attendanceRow.name);
        const canonical = S(u.name);
        if (attName && canonical && attName.toLowerCase() !== canonical.toLowerCase()
            && attName.length > canonical.length + 2) return attName;
        return canonical;
      })(),
      role: u.role,
      assignment: a,
      salary,
      annualLeaveEntitlement: annual,
      basePaidLeaveCredit: baseOpening,
      paidLeaveAdjustment: adjustmentTotal,
      paidLeaveCredit: opening,
      attendanceLeave: totalLeave,
      automaticAttendanceLeave,
      manualAttendanceLeave,
      paidLeaveUsed: paidUsed,
      paidLeaveBalance: balance,
      calculatedUnpaidLeave: old?.calculated_unpaid_leave == null
        ? roundLeave(Math.max(0, totalLeave - opening))
        : roundLeave(old.calculated_unpaid_leave),
      unpaidLeave: unpaid,
      latePenaltyLeave: latePenalty,
      joiningDaysUnpaid,
      joiningDeduction,
      dailyRate: money(dailyRate),
      calculatedDeduction,
      totalDeduction,
      calculatedNetSalary: calculatedNet,
      netSalary: net,
      manualUnpaidLeave: manualUnpaid,
      manualDeduction,
      manualNetSalary: manualNet,
      leaveAdjustments: adjustments,
      status: old?.status || "Pending",
      payDate: old?.pay_date || null,
      paymentMode: old?.payment_mode || "Bank Transfer",
      paymentReference: old?.payment_reference || "",
      paymentComment: old?.payment_comment || "",
      joiningDate: a.joiningDate || null,
      scheduledClassUnits: isPulloori ? scheduledClassUnits : null,
      specialPayrollType: isPulloori ? "MONDAY_THURSDAY_CLASS_BASED" : null,
      existingId: old?.id || null,
    });
  }
  return { rows, staff, attendance };
}

async function bootstrap(month: string, password: string, who: any, token: string) {
  await requireManagement(who);
  await verifyPayrollPassword(password);
  const { rows, staff, attendance } = await calculateMonth(month, token);
  return {
    month,
    rows,
    staff,                          // same list as payrollStaffList, so the page need not ask again
    attendanceSummary: attendance,  // the attendance this payroll was calculated from
    totals: {
      staff: rows.filter((r) => r.status !== "Unassigned").length,
      paid: rows.filter((r) => r.status === "Paid").length,
      pending: rows.filter((r) => r.status === "Pending").length,
      unpaidLeave: roundLeave(rows.reduce((s, r) => s + N(r.unpaidLeave), 0)),
      deduction: money(rows.reduce((s, r) => s + N(r.totalDeduction), 0)),
      netSalary: money(rows.reduce((s, r) => s + N(r.netSalary), 0)),
    },
  };
}

/** Checks the password and nothing else, so the answer comes at once. Every payroll request still checks it again. */
async function unlock(password: string, who: any) {
  await requireManagement(who);
  return verifyPayrollPassword(password);
}

async function staffList(month: string, who: any) {
  await requireManagement(who);
  const m = S(month) || today().slice(0, 7);
  return allAssignments(m);
}

async function saveAssignment(payload: any, who: any) {
  await requireManagement(who);
  const userId = Number(payload.userId);
  if (!userId) throw new Error("Staff member is required.");
  const salary = money(payload.monthlySalary);
  if (salary < 0) throw new Error("Salary cannot be negative.");
  const annual = roundLeave(payload.annualPaidLeave == null ? 10 : payload.annualPaidLeave);
  const from = S(payload.effectiveFrom) || today();
  const to = S(payload.effectiveTo) || null;
  if (to && to < from) throw new Error("Effective To cannot be before Effective From.");
  const row = {
    user_id: userId,
    monthly_salary: salary,
    annual_paid_leave: annual,
    joining_date: S(payload.joiningDate) || null,
    effective_from: from,
    effective_to: to,
    notes: S(payload.notes) || null,
    updated_at: new Date().toISOString(),
    updated_by: S(who?.name),
    created_by: S(who?.name),
  };
  const { data, error } = await db.from("staff_salary_assignments").insert(row).select("*").single();
  if (error) throw new Error(error.message);
  await audit(who, "CREATE", "staff_salary_assignment", String(data.id), null, data);
  return data;
}

async function adjustPaidLeave(payload: any, who: any) {
  await requireManagement(who);

  const userId = Number(payload.userId);
  if (!userId) throw new Error("Staff member is required.");

  const month = monthKey(payload.month).slice(0, 7);
  const value = roundLeave(payload.value);
  const reason = S(payload.reason);

  if (!value) throw new Error("Enter a leave adjustment such as +1, +2 or -1.");
  if (!reason) throw new Error("A reason is required for every leave adjustment.");

  const row = {
    user_id: userId,
    payroll_month: month + "-01",
    adjustment_type: "paid_leave_credit",
    value,
    reason,
    created_by: S(who?.name),
    updated_by: S(who?.name),
  };

  const { data, error } = await db.from("payroll_adjustments")
    .insert(row).select("*").single();
  if (error) throw new Error(error.message);

  await audit(
    who,
    "CREATE",
    "payroll_adjustment",
    String(data.id),
    null,
    data,
  );

  return data;
}

async function savePayroll(payload: any, who: any) {
  await requireManagement(who);
  const month = monthKey(payload.month).slice(0, 7);
  const userId = Number(payload.userId);
  if (!userId) throw new Error("Staff member is required.");
  const assignment = await assignmentFor(userId, month);
  if (!assignment) throw new Error("No salary assignment exists for this month.");

  const previous = await db.from("payroll_monthly").select("*")
    .eq("user_id", userId).eq("payroll_month", month + "-01").maybeSingle();
  if (previous.error) throw new Error(previous.error.message);

  const old = previous.data;
  const patch = {
    user_id: userId,
    payroll_month: month + "-01",
    salary: money(payload.salary),
    annual_leave_entitlement: roundLeave(payload.annualLeaveEntitlement),
    paid_leave_opening: roundLeave(payload.paidLeaveCredit),
    paid_leave_credit: roundLeave(payload.paidLeaveCredit),
    paid_leave_used: roundLeave(payload.paidLeaveUsed),
    manual_attendance_leave: payload.manualAttendanceLeave === undefined
      ? (old?.manual_attendance_leave == null ? null : roundLeave(old.manual_attendance_leave))
      : (payload.manualAttendanceLeave == null || payload.manualAttendanceLeave === ""
        ? null
        : roundLeave(payload.manualAttendanceLeave)),
    paid_leave_balance: roundLeave(payload.paidLeaveBalance),
    calculated_unpaid_leave: roundLeave(payload.calculatedUnpaidLeave),
    manual_unpaid_leave: payload.manualUnpaidLeave == null || payload.manualUnpaidLeave === "" ? null : roundLeave(payload.manualUnpaidLeave),
    unpaid_leave: roundLeave(payload.unpaidLeave),
    daily_rate: N(payload.dailyRate),
    calculated_deduction: money(payload.calculatedDeduction),
    manual_deduction: payload.manualDeduction == null || payload.manualDeduction === "" ? null : money(payload.manualDeduction),
    total_deduction: money(payload.totalDeduction),
    calculated_net_salary: money(payload.calculatedNetSalary),
    manual_net_salary: payload.manualNetSalary == null || payload.manualNetSalary === "" ? null : money(payload.manualNetSalary),
    net_salary: money(payload.netSalary),
    joining_date: S(payload.joiningDate) || assignment.joining_date || null,
    joining_days_unpaid: roundLeave(
      payload.joiningDaysUnpaid == null
        ? (
            (S(payload.joiningDate) || assignment.joining_date) &&
            S(payload.joiningDate || assignment.joining_date) > month + "-01"
              ? Math.max(
                  0,
                  new Date(S(payload.joiningDate || assignment.joining_date) + "T00:00:00Z").getUTCDate() - 1,
                )
              : 0
          )
        : payload.joiningDaysUnpaid
    ),
    late_penalty_leave: roundLeave(payload.latePenaltyLeave),
    status: old?.status || "Pending",
    pay_date: old?.pay_date || null,
    payment_mode: old?.payment_mode || "Bank Transfer",
    payment_reference: old?.payment_reference || null,
    payment_comment: old?.payment_comment || null,
    paid_by: old?.paid_by || null,
    paid_at: old?.paid_at || null,
    updated_at: new Date().toISOString(),
    updated_by: S(who?.name),
    created_by: old?.created_by || S(who?.name),
  };

  const q = old
    ? db.from("payroll_monthly").update(patch).eq("id", old.id).select("*").single()
    : db.from("payroll_monthly").insert(patch).select("*").single();
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  await audit(who, old ? "UPDATE" : "CREATE", "payroll_monthly", String(data.id), old, data);
  return data;
}

async function markPaid(payload: any, who: any) {
  await requireManagement(who);
  const month = monthKey(payload.month).slice(0, 7);
  const userId = Number(payload.userId);
  const { data: old, error } = await db.from("payroll_monthly")
    .select("*").eq("user_id", userId).eq("payroll_month", month + "-01").single();
  if (error || !old) throw new Error("Save the payroll row before marking it paid.");

  const payDate = S(payload.payDate) || today();
  const mode = S(payload.paymentMode) || "Bank Transfer";
  const comment = S(payload.paymentComment);
  const reference = S(payload.paymentReference);
  const net = money(payload.netSalary == null ? old.net_salary : payload.netSalary);
  const isUpdate = old.status === "Paid";

  const patch: Record<string, any> = {
    status: "Paid",
    net_salary: net,
    manual_net_salary: payload.netSalary != null ? net : old.manual_net_salary,
    pay_date: payDate,
    payment_mode: mode,
    payment_reference: reference || null,
    payment_comment: comment || null,
    updated_at: new Date().toISOString(),
    updated_by: S(who?.name),
  };

  if (!isUpdate) {
    patch.paid_by = S(who?.name);
    patch.paid_at = new Date().toISOString();
  }

  const { data, error: e } = await db.from("payroll_monthly").update(patch).eq("id", old.id).select("*").single();
  if (e) throw new Error(e.message);
  await audit(who, isUpdate ? "UPDATE_PAID" : "PAY", "payroll_monthly", String(old.id), old, data);
  return data;
}

async function refetchLeaves(month: string, who: any) {
  await requireManagement(who);
  const m = monthKey(month).slice(0, 7);

  const { data, error } = await db.from("payroll_monthly")
    .select("id,user_id,status,manual_attendance_leave")
    .eq("payroll_month", m + "-01")
    .neq("status", "Paid");

  if (error) throw new Error(error.message);

  const changed = (data || []).filter((r: any) => r.manual_attendance_leave != null);

  if (changed.length) {
    const { error: updateError } = await db.from("payroll_monthly")
      .update({
        manual_attendance_leave: null,
        updated_at: new Date().toISOString(),
        updated_by: S(who?.name),
      })
      .eq("payroll_month", m + "-01")
      .neq("status", "Paid");

    if (updateError) throw new Error(updateError.message);

    await audit(
      who,
      "REFETCH_LEAVES",
      "payroll_month",
      m + "-01",
      { clearedOverrides: changed.map((r: any) => ({
        id: r.id,
        userId: r.user_id,
        manualAttendanceLeave: r.manual_attendance_leave,
      })) },
      { manualAttendanceLeave: null, source: "staff-attendance-api" },
    );
  }

  return {
    month: m,
    clearedOverrides: changed.length,
    message: changed.length
      ? "Leave overrides cleared. Payroll will use the latest attendance values."
      : "No leave overrides were set. Payroll will use the latest attendance values.",
  };
}

async function getStaffSalary(month: string, userId: number) {
  const { data, error } = await db.from("payroll_monthly")
    .select("*").eq("user_id", userId).eq("payroll_month", month + "-01").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  if (data.status !== "Paid") return { ...data, available: false };
  const { data: u } = await db.from("users").select("id,name,role,whatsapp").eq("id", userId).single();
  return { ...data, available: true, staff: u || null };
}

async function resolveStaffUser(who: any) {
  const directId = Number(who?.id ?? who?.user_id ?? who?.userId ?? 0);

  if (directId) {
    const { data, error } = await db.from("users")
      .select("id,name,role,whatsapp,active")
      .eq("id", directId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return data;
  }

  const name = S(who?.name);
  if (!name) throw new Error("Could not determine your staff account.");

  const { data: usersByName, error: nameError } = await db.from("users")
    .select("id,name,role,whatsapp,active")
    .ilike("name", name);

  if (nameError) throw new Error(nameError.message);
  if (usersByName?.length === 1) return usersByName[0];
  if (usersByName?.length > 1) {
    throw new Error("Multiple staff accounts use this name. Please ask management to resolve the staff login.");
  }

  const { data: alias, error: aliasError } = await db.from("teacher_aliases")
    .select("user_id")
    .ilike("alias_name", name)
    .maybeSingle();

  if (aliasError) throw new Error(aliasError.message);

  if (alias?.user_id) {
    const { data: user, error: userError } = await db.from("users")
      .select("id,name,role,whatsapp,active")
      .eq("id", Number(alias.user_id))
      .maybeSingle();
    if (userError) throw new Error(userError.message);
    if (user) return user;
  }

  throw new Error("Could not determine your staff account.");
}

async function getMySalary(month: string, who: any) {
  const user = await resolveStaffUser(who);
  return getStaffSalary(month, Number(user.id));
}

async function getMyPaidSalaries(who: any) {
  const user = await resolveStaffUser(who);
  const userId = Number(user.id);

  const { data, error } = await db.from("payroll_monthly")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "Paid")
    .order("payroll_month", { ascending: false });

  if (error) throw new Error(error.message);

  return (data || []).map((row: any) => ({
    ...row,
    available: true,
    staff: user,
  }));
}

const HANDLERS: Record<string, (args: any[], who: any, token: string) => Promise<any>> = {
  payrollStaffList: (a, w) => staffList(S(a[0]), w),
  payrollUnlock: (a, w) => unlock(S(a[0]), w),
  payrollBootstrap: (a, w, t) => bootstrap(S(a[0]), S(a[1]), w, t),
  payrollSaveAssignment: (a, w) => saveAssignment(a[0] || {}, w),
  payrollAdjustLeave: (a, w) => adjustPaidLeave(a[0] || {}, w),
  payrollSaveRow: (a, w) => savePayroll(a[0] || {}, w),
  payrollMarkPaid: (a, w) => markPaid(a[0] || {}, w),
  payrollRefetchLeaves: (a, w) => refetchLeaves(S(a[0]), w),
  payrollMySalary: (a, w) => getMySalary(S(a[0]), w),
  payrollMySalaryList: (_a, w) => getMyPaidSalaries(w),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return errJson("POST only");
  let body: any;
  try { body = await req.json(); } catch { return errJson("Invalid JSON body"); }
  const fn = S(body?.fn), args = Array.isArray(body?.args) ? body.args : [];
  const handler = HANDLERS[fn];
  if (!handler) return errJson("Unknown function: " + fn);
  try {
    const token = S(req.headers.get("x-session-token"));
    const who = await whoami(token);
    const data = await handler(args, who, token);
    return okJson(data);
  } catch (e) {
    return errJson(String((e as any)?.message || e));
  }
});