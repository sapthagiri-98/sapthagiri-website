// =========================================================================
// Supabase Edge Function: fees-api (v21 - Student Management Canonical Roster)
// =========================================================================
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
  "Access-Control-Max-Age": "7200", // the browser may reuse its permission check for 2 hours
  "Content-Type": "application/json",
};

const okJson = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { headers: CORS });
const errJson = (e: string) => new Response(JSON.stringify({ ok: false, error: e }), { headers: CORS });

const S = (v: any) => (v == null ? "" : String(v)).trim();
const N = (v: any) => { const n = Number(v); return isNaN(n) ? 0 : n; };
const R2 = (n: number) => Math.round(n * 100) / 100;
const yNum = (y: any) => { const m = S(y).match(/(\d{4})/); return m ? +m[1] : 0; };
const MODES = ["Cash", "UPI", "Bank Transfer", "Cheque", "Card", "DD"];

const GORD: Record<string, number> = { NURSERY: 1, LKG: 2, UKG: 3 };
function gradeWeight(n: any) {
  const k = S(n).toUpperCase().replace(/\s+/g, "");
  if (GORD[k] !== undefined) return GORD[k];
  const m = k.match(/\d+/);
  return m ? 100 + parseInt(m[0], 10) : 999;
}
function sortClasses(a: string[]) { return a.sort((x, y) => gradeWeight(x) - gradeWeight(y)); }
function prevYear(year: string) {
  const n = yNum(year) - 1;
  return n ? `${n}-${String((n + 1) % 100).padStart(2, "0")}` : year;
}

async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const _set: Record<string, string> = {};
async function setting(key: string, dflt = "") {
  if (_set[key] !== undefined) return _set[key];
  const { data } = await db.from("fee_settings").select("value").eq("key", key).maybeSingle();
  return (_set[key] = data?.value ?? dflt);
}
async function currentYear() { return setting("CurrentYear", "2026-27"); }
async function migrationYear() { return setting("MigrationYear", "2025-26"); }
async function school() {
  return {
    name: await setting("SchoolName", "SAPTHAGIRI HIGH SCHOOL E/M"),
    address: await setting("SchoolAddress", "Vemulawada By-Pass Road, Sapthagiri Colony, Karimnagar"),
    phone: await setting("SchoolPhone", "9381118421"),
    since: await setting("SchoolSince", "1998"),
    tagline: await setting("SchoolTagline", "Day & Residential")
  };
}

let _types: any[] | null = null;
async function feeTypes() {
  if (_types) return _types;
  const { data } = await db.from("fee_types").select("*").eq("active", true).order("sort_order");
  return (_types = data || []);
}
async function typeMap() {
  const t = await feeTypes();
  const m: Record<string, any> = {};
  for (const x of t) m[x.code] = x;
  return m;
}

async function fetchAll(table: string, cols: string, build?: (q: any) => any) {
  const PAGE = 1000; let from = 0; const all: any[] = [];
  for (;;) {
    let q = db.from(table).select(cols);
    if (build) q = build(q);
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    all.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

// =========================================================================
// LEDGER CORE ENGINE
// =========================================================================
async function loadLedger(sid: string) {
  const tm = await typeMap();
  const { data: charges } = await db.from("fee_charges").select("academic_year, fee_type_code, amount").eq("student_id", sid);
  const { data: pays } = await db.from("fee_payments")
    .select("id, receipt_id, receipt_year, pay_date, mode, amount, received_by, remarks, void")
    .eq("student_id", sid).eq("void", false).order("pay_date");

  const ids = (pays || []).map((p: any) => p.id);
  let allocs: any[] = [];
  if (ids.length) {
    const { data } = await db.from("fee_payment_allocations")
      .select("payment_id, academic_year, fee_type_code, amount")
      .in("payment_id", ids);
    allocs = data || [];
  }
  return ledgerFrom(tm, charges || [], pays || [], allocs);
}

/* READ-ONLY lists (search, fee sheet): the same ledger for many students from three reads instead of three per
   student. Each ledger is built by the same ledgerFrom() as loadLedger(). Never used by anything that saves. */
async function loadLedgers(sids: string[]): Promise<Record<string, any>> {
  const all = [...new Set(sids.filter(Boolean).map(String))], out: Record<string, any> = {};
  if (!all.length) return out;
  const parts = (list: any[], n: number) => { const p: any[][] = []; for (let i = 0; i < list.length; i += n) p.push(list.slice(i, i + n)); return p; };
  const read = async (list: any[], n: number, fn: (part: any[]) => Promise<any[]>) => (await Promise.all(parts(list, n).map(fn))).flat();
  const [tm, charges, pays] = await Promise.all([
    typeMap(),
    read(all, 50, (p) => fetchAll("fee_charges", "id, student_id, academic_year, fee_type_code, amount", (q) => q.in("student_id", p).order("id"))),
    read(all, 50, (p) => fetchAll("fee_payments", "id, student_id, receipt_id, receipt_year, pay_date, mode, amount, received_by, remarks, void",
      (q) => q.in("student_id", p).eq("void", false).order("pay_date").order("id"))),
  ]);
  const allocs = await read(pays.map((p: any) => p.id), 150, (p) =>
    fetchAll("fee_payment_allocations", "id, payment_id, academic_year, fee_type_code, amount", (q) => q.in("payment_id", p).order("id")));
  const owner: Record<string, string> = {}; for (const p of pays) owner[p.id] = String(p.student_id);
  const by = (rows: any[], key: (r: any) => string) => { const m: Record<string, any[]> = {}; for (const r of rows) (m[key(r)] ??= []).push(r); return m; };
  const cBy = by(charges, (r) => String(r.student_id)), pBy = by(pays, (r) => String(r.student_id)), aBy = by(allocs, (r) => owner[r.payment_id]);
  for (const sid of all) out[sid] = ledgerFrom(tm, cBy[sid] || [], pBy[sid] || [], aBy[sid] || []);
  return out;
}

// Pure: builds one student's ledger from their charges, valid payments and allocations.
function ledgerFrom(tm: Record<string, any>, charges: any[], pays: any[], allocs: any[]) {
  const payRY: Record<number, string> = {};
  for (const p of pays || []) payRY[p.id] = p.receipt_year;

  const lines: Record<string, any> = {};
  for (const c of charges || []) {
    const k = c.academic_year + "|" + c.fee_type_code;
    (lines[k] ??= { year: c.academic_year, code: c.fee_type_code, assigned: 0, paid: 0, pays: [] }).assigned += N(c.amount);
  }

  for (const a of allocs) {
    const k = a.academic_year + "|" + a.fee_type_code;
    const L = (lines[k] ??= { year: a.academic_year, code: a.fee_type_code, assigned: 0, paid: 0, pays: [] });
    L.paid += N(a.amount);
    L.pays.push({ ry: payRY[a.payment_id] || a.academic_year, amt: N(a.amount) });
  }

  const lineArr = Object.values(lines).map((l: any) => ({
    ...l,
    name: tm[l.code]?.name || (l.code === "OLD_DUE" ? "Old Due" : l.code),
    kind: tm[l.code]?.kind || (l.code === "OLD_DUE" ? "oldDue" : "other"),
    balance: R2(Math.max(0, l.assigned - l.paid)),
  }));

  return { lines: lineArr, payments: pays || [], allocs, tm };
}

function collectedInYear(payments: any[], year: string) {
  return R2(payments.filter((p) => p.receipt_year === year && !p.void).reduce((s, p) => s + N(p.amount), 0));
}

// Computes the original carried forward Old Due assigned at start of target year
function computeStartingPriorOldDue(lines: any[], payments: any[], allocs: any[], targetYear: string) {
  const prevY = prevYear(targetYear);
  const prevLines = lines.filter(l => l.year === prevY);
  if (!prevLines.length) return 0;

  // Total Assigned in prior year
  const prevAssignedTotal = R2(prevLines.reduce((s, l) => s + l.assigned, 0));

  // Payments received IN prior year ONLY (excluding current year payments)
  const prevPaidInPriorYear = (allocs || []).filter((a: any) => {
    const matchingPay = payments.find((px) => px.id === a.payment_id && !px.void);
    return matchingPay && matchingPay.receipt_year === prevY && a.academic_year === prevY;
  }).reduce((sum: number, a: any) => sum + N(a.amount), 0);

  return R2(Math.max(0, prevAssignedTotal - prevPaidInPriorYear));
}

function chargedInYear(lines: any[], payments: any[], allocs: any[], year: string) {
  const yearLines = lines.filter((l) => l.year === year);
  const sumDirect = R2(yearLines.reduce((s, l) => s + l.assigned, 0));
  const odLine = yearLines.find(l => l.code === "OLD_DUE");
  if (!odLine) {
    const autoOld = computeStartingPriorOldDue(lines, payments, allocs, year);
    return R2(sumDirect + autoOld);
  }
  return sumDirect;
}

function totalOutstanding(lines: any[]) { return R2(lines.reduce((s, l) => s + l.balance, 0)); }

function outstandingUpto(lines: any[], payments: any[], allocs: any[], year: string) {
  const yearLines = lines.filter((l) => l.year === year);
  const directBal = R2(yearLines.reduce((s, l) => s + l.balance, 0));
  const odLine = yearLines.find(l => l.code === "OLD_DUE");

  if (!odLine) {
    // OLD_DUE may be derived from the previous year's closing balance.
    // Only payments actually allocated to OLD_DUE in the target year
    // reduce that carried-forward amount.
    const autoOld = computeStartingPriorOldDue(lines, payments, allocs, year);
    const odPaidInYear = (allocs || []).filter((a: any) => {
      const matchingPay = payments.find((px: any) => px.id === a.payment_id && !px.void);
      return matchingPay &&
        matchingPay.receipt_year === year &&
        a.fee_type_code === "OLD_DUE";
    }).reduce((s: number, a: any) => s + N(a.amount), 0);

    return R2(directBal + Math.max(0, autoOld - odPaidInYear));
  }

  return directBal;
}

function runningStats(lines: any[], payments: any[], allocs: any[]) {
  const yset = new Set<string>();
  lines.forEach((l) => yset.add(l.year));
  payments.forEach((p) => { if (!p.void) yset.add(p.receipt_year); });
  const years = [...yset].filter(Boolean).sort((a, b) => yNum(a) - yNum(b));
  const byYear: Record<string, any> = {};
  for (const y of years) {
    const yLines = lines.filter(l => l.year === y);
    const odLine = yLines.find(l => l.code === "OLD_DUE");
    const autoOld = odLine ? odLine.assigned : computeStartingPriorOldDue(lines, payments, allocs, y);

    byYear[y] = {
      year: y,
      opening: autoOld,
      charged: chargedInYear(lines, payments, allocs, y),
      collected: collectedInYear(payments, y),
      closing: outstandingUpto(lines, payments, allocs, y)
    };
  }
  return { years, byYear };
}

// Always query the master Student Management table for live profile details
async function studentRow(sid: string) {
  const { data, error } = await db
    .from("students")
    .select("student_id, student_uuid, name, father_name, phone1")
    .eq("student_id", sid)
    .maybeSingle();
  if (error) throw new Error("Unable to load student from Student Management: " + error.message);
  if (!data) return null;
  return {
    student_id: data.student_id,
    student_uuid: data.student_uuid,
    name: data.name,
    father_name: data.father_name || "",
    phone: data.phone1 || "",
    class: ""
  };
}

// Student Management is the only source for identity/profile/class data.
// Fees keep only financial facts keyed by student_id.
async function enrollmentForYear(sid: string, year: string) {
  const s = await studentRow(sid);
  if (!s?.student_uuid) return null;
  const { data, error } = await db.from("student_enrollments")
    .select("id,student_uuid,academic_year,class,enrollment_type,enrollment_date,leaving_date,leaving_reason,roll_number")
    .eq("student_uuid", s.student_uuid)
    .eq("academic_year", year)
    .order("id", { ascending: false });
  if (error) throw new Error("Unable to load student enrollment: " + error.message);
  return (data || [])[0] || null;
}

async function classInYear(sid: string, year: string, fallback: string) {
  const e = await enrollmentForYear(sid, year);
  return e?.class || fallback || "";
}

const INACTIVE_ENROLLMENT_TYPES = new Set(["left", "inactive", "passed", "passed out", "transferred", "withdrawn", "tc", "tc issued"]);
function enrollmentIsInactive(e: any) {
  if (!e) return false;
  return !!e.leaving_date || INACTIVE_ENROLLMENT_TYPES.has(S(e.enrollment_type).toLowerCase());
}

// =========================================================================
// ACCOUNT BREAKDOWN (Guarantees Correct Starting Old Due Assigned)
// =========================================================================
async function buildAccount(sid: string, year: string) {
  const { lines, payments, allocs } = await loadLedger(sid);
  const yearLines = lines.filter(l => l.year === year);
  
  let od = yearLines.find(l => l.code === "OLD_DUE");
  
  // 1. Calculate Old Due Assigned = Starting Old Due Carried from Prior Year
  const startingOldDue = od ? od.assigned : computeStartingPriorOldDue(lines, payments, allocs, year);

  // 2. Calculate Old Due Paid IN target year
  const odPaidInYear = (allocs || []).filter((a: any) => {
    const matchingPay = payments.find((px) => px.id === a.payment_id && !px.void);
    return matchingPay && matchingPay.receipt_year === year && a.fee_type_code === "OLD_DUE";
  }).reduce((sum: number, a: any) => sum + N(a.amount), 0);

  const oldDueBalance = R2(Math.max(0, startingOldDue - odPaidInYear));

  const breakdown: any[] = [];
  const t = await feeTypes();

  // Add OLD DUE entry as the first row
  if (startingOldDue > 0.005 || odPaidInYear > 0.005 || od) {
    breakdown.push({
      code: "OLD_DUE",
      label: "Old Due",
      derived: !od,
      assigned: startingOldDue,
      paid: odPaidInYear,
      balance: oldDueBalance
    });
  }

  // Add other Fee Heads for target year
  for (const ty of t) {
    if (ty.code === "OLD_DUE") continue;
    const l = yearLines.find((x) => x.code === ty.code);
    if (l) {
      breakdown.push({ code: ty.code, label: ty.name, derived: false, assigned: l.assigned, paid: l.paid, balance: l.balance });
    }
  }

  const charged = chargedInYear(lines, payments, allocs, year);
  const collected = collectedInYear(payments, year);
  const outstanding = outstandingUpto(lines, payments, allocs, year);

  return {
    studentId: sid,
    year,
    isMigrationYear: (year === (await migrationYear())),
    breakdown,
    totals: { openingBalance: startingOldDue, charged, assigned: charged, collected, remaining: outstanding },
    canPay: outstanding > 0.005
  };
}

// =========================================================================
// WATERFALL ALLOCATION ENGINE
// =========================================================================
async function buildPlan(sid: string, year: string, amount: number, choice: string) {
  amount = R2(N(amount));
  if (amount <= 0) throw new Error("Enter a valid amount.");
  const { lines, payments, allocs, tm } = await loadLedger(sid);
  const outstanding = outstandingUpto(lines, payments, allocs, year);

  if (outstanding <= 0.005) throw new Error("No open charges for " + year + " — all dues are cleared.");
  if (amount > outstanding + 0.005) {
    throw new Error(`Amount ₹${amount.toLocaleString("en-IN")} exceeds year outstanding ₹${outstanding.toLocaleString("en-IN")}.`);
  }

  const open = lines.filter((l) => l.year === year && l.balance > 0.005);
  const kindOf = (c: string) => tm[c]?.kind || (c === "OLD_DUE" ? "oldDue" : "other");

  const studyMaterials = open.filter((l) => kindOf(l.code) === "studyMaterials");
  const oldDues = open.filter((l) => l.code === "OLD_DUE");
  
  if (!oldDues.length) {
    const autoOldVal = computeStartingPriorOldDue(lines, payments, allocs, year);
    const odPaidInYear = (allocs || []).filter((a: any) => {
      const matchingPay = payments.find((px) => px.id === a.payment_id && !px.void);
      return matchingPay && matchingPay.receipt_year === year && a.fee_type_code === "OLD_DUE";
    }).reduce((sum: number, a: any) => sum + N(a.amount), 0);
    const remainingOldDue = R2(Math.max(0, autoOldVal - odPaidInYear));
    if (remainingOldDue > 0.005) {
      oldDues.push({ year, code: "OLD_DUE", name: "Old Due", assigned: autoOldVal, paid: odPaidInYear, balance: remainingOldDue, kind: "oldDue" });
    }
  }

  const misc = open.filter((l) => !["studyMaterials", "tuition", "transport", "openingBalance"].includes(kindOf(l.code)) && l.code !== "OLD_DUE")
    .sort((a, b) => (tm[a.code]?.sort_order || 45) - (tm[b.code]?.sort_order || 45));

  const tuition = open.filter((l) => kindOf(l.code) === "tuition");
  const transport = open.filter((l) => kindOf(l.code) === "transport");

  const priorityHead: any[] = [];
  studyMaterials.forEach((l) => priorityHead.push({ year: l.year, code: l.code, label: l.name, open: l.balance, prev: false }));
  oldDues.forEach((l) => priorityHead.push({ year: l.year, code: l.code, label: "Old Due", open: l.balance, prev: false }));
  misc.forEach((l) => priorityHead.push({ year: l.year, code: l.code, label: l.name, open: l.balance, prev: false }));

  const headSum = priorityHead.reduce((s, x) => s + x.open, 0);
  const tui = tuition.map((l) => ({ year: l.year, code: l.code, label: l.name, open: l.balance, prev: false }));
  const tra = transport.map((l) => ({ year: l.year, code: l.code, label: l.name, open: l.balance, prev: false }));

  if (tui.length > 0 && tra.length > 0 && amount > headSum + 0.005 && !choice) {
    return { needsChoice: true, totalOutstanding: outstanding, reachesCurrent: R2(amount - headSum), allocations: [] };
  }

  const mainDues = choice === "TRANSPORT" ? tra.concat(tui) : tui.concat(tra);
  const finalOrder = priorityHead.concat(mainDues);

  let left = amount;
  const allocations: any[] = [];
  for (const item of finalOrder) {
    if (left <= 0.005) break;
    const take = R2(Math.min(item.open, left));
    if (take <= 0.005) continue;
    allocations.push({ year: item.year, code: item.code, label: item.label, amount: take, remainingAfter: R2(item.open - take), isPrevYear: false });
    left = R2(left - take);
  }

  return { needsChoice: false, totalOutstanding: outstanding, applied: R2(amount - left), allocations };
}

function amountInWords(num: number) {
  const a = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x: number): string => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? " " + a[x % 10] : "");
  const three = (x: number): string => x >= 100 ? a[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " + two(x % 100) : "") : two(x);
  let n = Math.round(num);
  if (n === 0) return "Zero Rupees Only";
  const cr = Math.floor(n / 10000000); n %= 10000000;
  const l = Math.floor(n / 100000); n %= 100000;
  const th = Math.floor(n / 1000); n %= 1000;
  let out = "";
  if (cr) out += two(cr) + " Crore ";
  if (l) out += two(l) + " Lakh ";
  if (th) out += two(th) + " Thousand ";
  if (n) out += three(n);
  return out.trim() + " Rupees Only";
}

// =========================================================================
// RECEIPT PAYLOAD BUILDER
// =========================================================================
async function buildReceiptPayload(p: any) {
  const tm = await typeMap();
  const { data: al } = await db.from("fee_payment_allocations").select("*").eq("payment_id", p.id);
  const allocs = (al || []).slice().sort((a: any, b: any) => N(b.amount) - N(a.amount));
  const prim = allocs[0] || { academic_year: p.receipt_year, fee_type_code: "TUITION", amount: p.amount };
  const s = await studentRow(p.student_id);

  const { data: chg } = await db.from("fee_charges").select("amount")
    .eq("student_id", p.student_id).eq("academic_year", prim.academic_year).eq("fee_type_code", prim.fee_type_code).maybeSingle();
  
  let assigned = N(chg?.amount);
  if (!assigned && prim.fee_type_code === "OLD_DUE") {
    const { lines, payments, allocs: allA } = await loadLedger(p.student_id);
    assigned = computeStartingPriorOldDue(lines, payments, allA, p.receipt_year);
  }

  const { data: pays } = await db.from("fee_payments").select("id,receipt_id,pay_date,mode,amount,void")
    .eq("student_id", p.student_id).eq("receipt_year", p.receipt_year).eq("void", false).order("pay_date");
  const ids = (pays || []).map((x: any) => x.id);

  let a2: any[] = [];
  if (ids.length) {
    const { data } = await db.from("fee_payment_allocations")
      .select("payment_id,amount").eq("academic_year", prim.academic_year).eq("fee_type_code", prim.fee_type_code).in("payment_id", ids);
    a2 = data || [];
  }

  const amtByPay: Record<number, number> = {};
  for (const a of a2) amtByPay[a.payment_id] = N(amtByPay[a.payment_id]) + N(a.amount);

  let run = assigned;
  const history: any[] = [];
  let currentDue = assigned;
  let balanceAfter = assigned;

  for (const x of (pays || [])) {
    const amt = amtByPay[x.id];
    if (!amt) continue;
    if (x.id === p.id) currentDue = run;
    run = R2(run - amt);
    history.push({ date: x.pay_date, amount: amt, mode: x.mode, balance: run, isThis: x.id === p.id });
    if (x.id === p.id) balanceAfter = run;
  }

  const thisFeeAmt = N(p.amount);

  return {
    receiptId: p.receipt_id,
    date: p.pay_date,
    mode: p.mode,
    className: await classInYear(p.student_id, p.receipt_year, s?.class || ""),
    academicYear: p.receipt_year,
    studentName: s?.name || p.student_id,
    studentId: p.student_id,
    fatherName: s?.father_name || "",
    contactNo: s?.phone || "",
    feeType: tm[prim.fee_type_code]?.name || (prim.fee_type_code === "OLD_DUE" ? "Old Due" : prim.fee_type_code),
    totalFee: assigned || N(p.amount),
    currentDue,
    currentPayment: thisFeeAmt,
    amount: N(p.amount),
    amountInWords: amountInWords(thisFeeAmt),
    receivedBy: p.received_by || "Admin",
    balance: balanceAfter,
    allocations: allocs.map((a: any) => ({
      label: tm[a.fee_type_code]?.name || (a.fee_type_code === "OLD_DUE" ? "Old Due" : a.fee_type_code),
      year: a.academic_year,
      amount: N(a.amount)
    })),
    history,
    school: await school()
  };
}

// Multi-Receipt Split Record Handler
async function feeRecordPayment(payload: any) {
  const sid = S(payload.studentId), year = S(payload.year) || (await currentYear());
  const amount = R2(N(payload.amount));
  const plan = await buildPlan(sid, year, amount, S(payload.transportChoice));
  if (plan.needsChoice) return plan;

  let iso = new Date().toISOString().slice(0, 10);
  const m1 = S(payload.date).match(/^(\d{2})-(\d{2})-(\d{4})$/), m2 = S(payload.date).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m1) iso = `${m1[3]}-${m1[2]}-${m1[1]}`; else if (m2) iso = S(payload.date);

  const receiptsPayloads: any[] = [];

  for (const alloc of plan.allocations) {
    const { data: rid, error: rerr } = await db.rpc("fee_next_receipt", { p_date: iso });
    if (rerr) throw new Error(rerr.message);

    const { data: ins, error } = await db.from("fee_payments")
      .insert({
        receipt_id: rid,
        student_id: sid,
        receipt_year: year,
        pay_date: iso,
        mode: S(payload.mode) || "Cash",
        amount: alloc.amount,
        received_by: S(payload.receivedBy) || "Admin",
        remarks: S(payload.remarks)
      }).select("*").single();

    if (error) throw new Error(error.message);

    const { error: aerr } = await db.from("fee_payment_allocations").insert([{
      payment_id: ins.id,
      academic_year: alloc.year,
      fee_type_code: alloc.code,
      amount: alloc.amount
    }]);

    if (aerr) throw new Error(aerr.message);

    const rcPayload = await buildReceiptPayload(ins);
    receiptsPayloads.push(rcPayload);
  }

  return { multiReceipts: receiptsPayloads };
}

// PARTIAL ALLOCATION VOID HANDLER
async function feeVoidAllocation(receiptId: string, feeTypeCode: string, reason: string, by: string) {
  const { data: p } = await db.from("fee_payments").select("*").eq("receipt_id", S(receiptId)).maybeSingle();
  if (!p) throw new Error("Receipt not found.");

  const { data: allocs } = await db.from("fee_payment_allocations").select("*").eq("payment_id", p.id);
  const targetAlloc = (allocs || []).find((a: any) => a.fee_type_code === feeTypeCode);
  
  if (!targetAlloc) {
    throw new Error(`Allocation for ${feeTypeCode} not found in receipt ${receiptId}.`);
  }

  if ((allocs || []).length <= 1) {
    const { error } = await db.from("fee_payments")
      .update({ void: true, void_reason: (S(reason) || "Voided") + " by " + (by || "Admin") })
      .eq("id", p.id);
    if (error) throw new Error(error.message);
    return { success: true, mode: "FULL_VOID" };
  }

  const { error: delErr } = await db.from("fee_payment_allocations").delete().eq("id", targetAlloc.id);
  if (delErr) throw new Error(delErr.message);

  const newTotalAmount = R2(N(p.amount) - N(targetAlloc.amount));
  const { error: updErr } = await db.from("fee_payments")
    .update({ amount: newTotalAmount, remarks: (S(p.remarks) + ` [Removed ${feeTypeCode} ₹${targetAlloc.amount}]`).trim() })
    .eq("id", p.id);

  if (updErr) throw new Error(updErr.message);

  return { success: true, mode: "PARTIAL_ALLOCATION_VOID", newPaymentAmount: newTotalAmount };
}

// ACCURATE FULL AUDIT STATEMENT
async function feeGetFullAuditStatement(sid: string) {
  const s = await studentRow(sid);
  if (!s) throw new Error("Student not found.");
  
  const { lines, payments, allocs } = await loadLedger(sid);
  const tm = await typeMap();
  const migYear = await migrationYear();

  // 1. All Non-OLD_DUE charges from all years
  const nonOldCharges = lines.filter(l => l.code !== "OLD_DUE").sort((a, b) => yNum(a.year) - yNum(b.year));
  
  // 2. OLD_DUE charges ONLY from digitisation year (2025-26)
  const migOldCharges = lines.filter(l => l.year === migYear && l.code === "OLD_DUE");

  const chargePool = [...migOldCharges, ...nonOldCharges].map(c => ({
    year: c.year,
    code: c.code,
    label: c.name,
    assigned: c.assigned,
    paid: 0,
    balance: c.assigned
  }));

  const auditReceipts: any[] = [];

  for (const p of payments) {
    if (p.void) continue;
    
    const pAllocs = (allocs || []).filter(a => a.payment_id === p.id);
    const unrolledAllocations: any[] = [];

    for (const a of pAllocs) {
      if (a.fee_type_code === "OLD_DUE" && p.receipt_year !== migYear) {
        // UNROLL ONLY 2026-27 OLD_DUE payments back to open 2025-26 charges
        let unrollLeft = N(a.amount);
        
        for (const c of chargePool) {
          if (unrollLeft <= 0.005) break;
          if (c.year >= p.receipt_year) continue;
          if (c.balance <= 0.005) continue;

          const take = R2(Math.min(c.balance, unrollLeft));
          c.paid = R2(c.paid + take);
          c.balance = R2(c.balance - take);
          unrollLeft = R2(unrollLeft - take);

          unrolledAllocations.push({
            year: c.year,
            feeTypeCode: c.code,
            label: c.label,
            amount: take
          });
        }
      } else {
        // Direct allocation: keep payment in its recorded year and category
        const matchingCharge = chargePool.find(c => c.year === a.academic_year && c.code === a.fee_type_code);
        const take = N(a.amount);
        if (matchingCharge) {
          matchingCharge.paid = R2(matchingCharge.paid + take);
          matchingCharge.balance = R2(Math.max(0, matchingCharge.assigned - matchingCharge.paid));
        }
        unrolledAllocations.push({
          year: a.academic_year,
          feeTypeCode: a.fee_type_code,
          label: tm[a.fee_type_code]?.name || (a.fee_type_code === "OLD_DUE" ? "Old Due" : a.fee_type_code),
          amount: take
        });
      }
    }

    auditReceipts.push({
      receiptId: p.receipt_id,
      date: p.pay_date,
      mode: p.mode,
      amount: N(p.amount),
      receiptYear: p.receipt_year,
      allocations: unrolledAllocations
    });
  }

  const yearSet = new Set<string>();
  chargePool.forEach(c => yearSet.add(c.year));
  payments.forEach(p => yearSet.add(p.receipt_year));

  const sortedYears = [...yearSet].sort((a, b) => yNum(a) - yNum(b));
  const perYearAudit: any[] = [];

  for (const y of sortedYears) {
    const yCharges = chargePool.filter(c => c.year === y);
    const totalAssigned = R2(yCharges.reduce((acc, c) => acc + c.assigned, 0));
    const totalPaid = R2(yCharges.reduce((acc, c) => acc + c.paid, 0));
    const totalBal = R2(yCharges.reduce((acc, c) => acc + c.balance, 0));

    perYearAudit.push({
      year: y,
      className: await classInYear(sid, y, s.class),
      charged: totalAssigned,
      collected: totalPaid,
      balance: totalBal,
      charges: yCharges.map(c => ({
        code: c.code,
        label: c.label,
        assigned: c.assigned,
        paid: c.paid,
        balance: c.balance
      }))
    });
  }

  return {
    student: { id: sid, name: s.name, father: s.father_name || "", phone: s.phone || "" },
    perYear: perYearAudit,
    receipts: auditReceipts,
    school: await school()
  };
}

// =========================================================================
// API ROUTER
// =========================================================================
async function feeVerifyPassword(pw: string) {
  const stored = await setting("ModulePasswordHash", "");
  const mins = parseInt(await setting("GateMinutes", "45"), 10) || 45;
  if (!stored) return { success: true, unset: true, expiresInMin: mins };
  return { success: (await sha256(S(pw))) === stored, expiresInMin: mins };
}

async function feeBootstrap() {
  const [cy, my, enr, charges, pays, types, sch] = await Promise.all([
    currentYear(), migrationYear(),
    fetchAll("student_enrollments", "academic_year"),
    fetchAll("fee_charges", "academic_year"),
    fetchAll("fee_payments", "receipt_year"),
    feeTypes(), school(),
  ]);
  const set = new Set<string>([cy, my]);
  for (const e of enr) if (e.academic_year) set.add(e.academic_year);
  for (const c of charges) if (c.academic_year) set.add(c.academic_year);
  for (const p of pays) if (p.receipt_year) set.add(p.receipt_year);
  const years = [...set].sort((a, b) => yNum(b) - yNum(a));
  return {
    currentYear: cy,
    migrationYear: my,
    years,
    modes: MODES,
    feeTypes: types.map((t) => ({ code: t.code, name: t.name, kind: t.kind, sort: t.sort_order })),
    school: sch
  };
}

async function feeGetClasses(year: string) {
  const r = await fetchAll("student_enrollments", "class", (q) => q.eq("academic_year", year));
  const set = new Set<string>();
  for (const e of r) if (e.class) set.add(String(e.class));
  return sortClasses([...set]);
}

// Returns canonical Student Management enrollment data for fee views.
// In particular, rollNumber ALWAYS comes from student_enrollments.roll_number.
async function feeEnrollmentMap(year: string, studentIds: string[], cls?: string) {
  const ids = [...new Set((studentIds || []).filter(Boolean).map((x) => S(x)))];
  if (!ids.length) return {} as Record<string, any>;

  const { data: students, error: se } = await db.from("students")
    .select("student_id,student_uuid,is_active,name,phone1")
    .in("student_id", ids);
  if (se) throw new Error("Unable to load students: " + se.message);

  const uuidById: Record<string, string> = {};
  const sidByUuid: Record<string, string> = {};
  for (const st of students || []) {
    if (st.student_id && st.student_uuid) {
      uuidById[S(st.student_id)] = S(st.student_uuid);
      sidByUuid[S(st.student_uuid)] = S(st.student_id);
    }
  }

  const uuids = Object.values(uuidById).filter(Boolean);
  if (!uuids.length) return {};

  let q = db.from("student_enrollments")
    .select("id,student_uuid,academic_year,class,enrollment_type,enrollment_date,leaving_date,leaving_reason,roll_number")
    .eq("academic_year", year)
    .in("student_uuid", uuids)
    .order("id", { ascending: false });
  if (cls) q = q.eq("class", cls);

  const { data: enr, error: ee } = await q;
  if (ee) throw new Error("Unable to load student enrollment roster: " + ee.message);

  const out: Record<string, any> = {};
  for (const e of enr || []) {
    const sid = sidByUuid[S(e.student_uuid)];
    if (!sid || out[sid]) continue;
    const inactive = enrollmentIsInactive(e);
    const roll = e.roll_number != null && Number(e.roll_number) > 0 ? Number(e.roll_number) : null;
    out[sid] = {
      rollNumber: inactive ? null : roll,
      status: inactive ? (e.leaving_reason || e.enrollment_type || "Inactive") : "Active",
      inactive,
      className: e.class || "",
      leavingDate: e.leaving_date || null,
      leavingReason: e.leaving_reason || "",
      enrollmentType: e.enrollment_type || "",
      academicYear: e.academic_year
    };
  }
  return out;
}

// Canonical class roster.
// Student identity/name comes only from app.students.
// Class/status/roll number comes only from app.student_enrollments.
// Fee tables are never used to build the student roster.
async function feeGetStudents(year: string, cls: string) {
  const { data: enr, error } = await db.from("student_enrollments")
    .select("id,student_uuid,academic_year,class,enrollment_type,enrollment_date,leaving_date,leaving_reason,roll_number")
    .eq("academic_year", year)
    .eq("class", cls)
    .order("id", { ascending: false });

  if (error) throw new Error("Unable to load class roster from Student Management: " + error.message);

  // If duplicate enrollment rows ever exist, keep only the newest enrollment
  // for each Student Management UUID.
  const latestByUuid: Record<string, any> = {};
  for (const e of enr || []) {
    const uuid = S(e.student_uuid);
    if (!uuid || latestByUuid[uuid]) continue;
    latestByUuid[uuid] = e;
  }

  const canonicalEnrollments = Object.values(latestByUuid);
  const uuids = canonicalEnrollments.map((e: any) => S(e.student_uuid)).filter(Boolean);
  if (!uuids.length) return [];

  const { data: students, error: se } = await db.from("students")
    .select("student_id,student_uuid,name")
    .in("student_uuid", uuids);

  if (se) throw new Error("Unable to map class roster to students: " + se.message);

  const sidByUuid: Record<string, any> = {};
  for (const st of students || []) sidByUuid[S(st.student_uuid)] = st;

  const rows = canonicalEnrollments.map((e: any) => {
    const st = sidByUuid[S(e.student_uuid)];
    if (!st) return null;

    const inactive = enrollmentIsInactive(e);
    const roll = e.roll_number != null && Number(e.roll_number) > 0
      ? Number(e.roll_number)
      : null;

    return {
      id: st.student_id,
      name: st.name,
      left: inactive,
      inactive,
      roll_number: inactive ? null : roll,
      status: inactive
        ? (e.leaving_reason || e.enrollment_type || "Inactive")
        : "Active",
      className: e.class || "",
      leavingDate: e.leaving_date || null,
      leavingReason: e.leaving_reason || "",
      academicYear: e.academic_year
    };
  }).filter(Boolean);

  return rows.sort((a: any, b: any) => {
    const ai = a.inactive ? 1 : 0;
    const bi = b.inactive ? 1 : 0;
    if (ai !== bi) return ai - bi;

    const ar = Number(a.roll_number) || 999999;
    const br = Number(b.roll_number) || 999999;
    return ar - br || String(a.name).localeCompare(String(b.name));
  });
}

async function feeSearchStudents(q: string) {
  const term = S(q);
  if (term.length < 2) return { rows: [] };
  const { data, error } = await db.from("students")
    .select("student_id,student_uuid,name,phone1")
    .or(`name.ilike.%${term}%,student_id.ilike.%${term}%,phone1.ilike.%${term}%`)
    .limit(40);
  if (error) throw new Error("Unable to search Student Management: " + error.message);
  const rows: any[] = [];
  const cy = await currentYear();
  const sids = (data || []).map((st: any) => st.student_id);
  const [em, ledgers] = await Promise.all([feeEnrollmentMap(cy, sids), loadLedgers(sids)]);
  for (const st of data || []) {
    const e = em[st.student_id] || {};
    const { lines } = ledgers[String(st.student_id)] || ledgerFrom({}, [], [], []);
    rows.push({
      id: st.student_id, name: st.name, className: e.className || "", phone: st.phone1 || "",
      roll_number: e.inactive ? null : (e.rollNumber ?? null), status: e.status || (e.className ? "Active" : "Inactive"),
      inactive: !!e.inactive, leavingDate: e.leavingDate || null, leavingReason: e.leavingReason || "", outstanding: totalOutstanding(lines)
    });
  }
  rows.sort((a, b) => (gradeWeight(a.className) - gradeWeight(b.className)) || ((a.inactive ? 1 : 0) - (b.inactive ? 1 : 0)) || ((Number(a.roll_number) || 999999) - (Number(b.roll_number) || 999999)) || a.name.localeCompare(b.name));
  return { count: rows.length, rows: rows.slice(0, 20) };
}

async function feeGetStudentFinance(sid: string) {
  const s = await studentRow(sid);
  if (!s) throw new Error("Student not found.");
  const cy = await currentYear();
  const { lines, payments, allocs } = await loadLedger(sid);
  const stats = runningStats(lines, payments, allocs);
  const years = [...new Set(stats.years.concat([cy]))].sort((a, b) => yNum(a) - yNum(b));
  const perYear: any[] = [];
  for (const y of years) {
    const st = stats.byYear[y] || { charged: 0, collected: 0, closing: outstandingUpto(lines, payments, allocs, y) };
    perYear.push({ year: y, className: await classInYear(sid, y, s.class), charged: R2(st.charged), collected: R2(st.collected), balance: R2(st.closing) });
  }
  const account = { ...(await buildAccount(sid, cy)), studentName: s.name, className: await classInYear(sid, cy, s.class), father: s.father_name || "", phone: s.phone || "" };
  return { student: { id: sid, name: s.name, father: s.father_name || "", phone: s.phone || "", admissionNo: "" }, perYear, suggestedYear: cy, totalOutstanding: totalOutstanding(lines), account };
}

async function feeGetAccount(year: string, sid: string) {
  const s = await studentRow(sid);
  const acc = await buildAccount(sid, year);
  return { ...acc, studentName: s?.name, className: await classInYear(sid, year, s?.class || ""), father: s?.father_name || "", phone: s?.phone || "" };
}

async function feePreviewPayment(payload: any) {
  return buildPlan(S(payload.studentId), S(payload.year) || (await currentYear()), N(payload.amount), S(payload.transportChoice));
}

async function feeGetReceipt(receiptId: string) {
  const rid = S(receiptId);
  if (!rid) throw new Error("Receipt ID is required.");

  const { data: p, error } = await db
    .from("fee_payments")
    .select("*")
    .eq("receipt_id", rid)
    .maybeSingle();

  if (error) {
    console.error("feeGetReceipt lookup failed", {
      receiptId: rid,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint
    });

    // PGRST116 is returned when a singular response cannot be produced,
    // including when more than one row matches the receipt ID.
    if (error.code === "PGRST116") {
      throw new Error(
        `Receipt ID ${rid} is duplicated in the payment database. Please contact the administrator.`
      );
    }

    throw new Error(`Unable to load receipt ${rid}: ${error.message}`);
  }

  if (!p) throw new Error(`Receipt ${rid} was not found.`);

  return await buildReceiptPayload(p);
}


async function feeVoidPayment(receiptId: string, reason: string, by: string) {
  const { error } = await db.from("fee_payments").update({ void: true, void_reason: (S(reason) || "Voided") + " by " + (by || "Admin") }).eq("receipt_id", S(receiptId));
  if (error) throw new Error(error.message);
  return { success: true };
}

async function feeEditPayment(receiptId: string, patch: any) {
  const rid = S(receiptId);
  if (!rid) throw new Error("Receipt ID is required.");
  const { data: p, error: readError } = await db.from("fee_payments")
    .select("receipt_id, void").eq("receipt_id", rid).maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!p) throw new Error("Receipt not found.");
  if (p.void) throw new Error("This payment has already been voided and cannot be edited.");

  const upd: any = {};
  if (patch.date !== undefined) {
    const dateInput = S(patch.date);
    const dmy = dateInput.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    const iso = dateInput.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dmy) upd.pay_date = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    else if (iso) upd.pay_date = dateInput;
    else throw new Error("Enter a valid payment date in DD-MM-YYYY or YYYY-MM-DD format.");
  }
  if (patch.mode !== undefined) {
    const mode = S(patch.mode);
    if (!MODES.includes(mode)) throw new Error("Choose a valid payment mode.");
    upd.mode = mode;
  }
  if (patch.remarks !== undefined) upd.remarks = S(patch.remarks);
  if (patch.receivedBy !== undefined) upd.received_by = S(patch.receivedBy);
  if (!Object.keys(upd).length) return { success: true };

  // Amount is deliberately not editable. Void the payment and enter a new one to correct it.
  const { data: updated, error } = await db.from("fee_payments")
    .update(upd).eq("receipt_id", rid).eq("void", false)
    .select("receipt_id").maybeSingle();
  if (error) throw new Error(error.message);
  if (!updated) throw new Error("Payment was not updated. Reload the ledger and try again.");
  return { success: true };
}

async function feeGetStatement(sid: string, years: string[] | null) {
  const s = await studentRow(sid);
  if (!s) throw new Error("Student not found.");
  const { lines, payments, allocs } = await loadLedger(sid);
  const tm = await typeMap();
  const stats = runningStats(lines, payments, allocs);
  const allYears = stats.years.slice();
  const sel = (years && years.length) ? years.slice().sort((a, b) => yNum(a) - yNum(b)) : allYears;

  const perYear: any[] = [];
  for (const y of sel) {
    const st = stats.byYear[y] || { opening: 0, charged: 0, collected: 0, closing: 0 };
    const yl = lines.filter((l) => l.year === y).sort((a, b) => (tm[a.code]?.sort_order || 45) - (tm[b.code]?.sort_order || 45));
    
    const chargeList = yl.map((l) => ({ code: l.code, label: l.name, assigned: l.assigned, paid: l.paid, balance: l.balance }));
    
    if (!chargeList.some(c => c.code === "OLD_DUE") && st.opening > 0.005) {
      const odPaid = (allocs || []).filter((a: any) => {
        const matchingPay = payments.find((px) => px.id === a.payment_id && !px.void);
        return matchingPay && matchingPay.receipt_year === y && a.fee_type_code === "OLD_DUE";
      }).reduce((sum: number, a: any) => sum + N(a.amount), 0);

      chargeList.unshift({
        code: "OLD_DUE",
        label: "Old Due",
        assigned: st.opening,
        paid: odPaid,
        balance: R2(Math.max(0, st.opening - odPaid))
      });
    }

    perYear.push({
      year: y,
      className: await classInYear(sid, y, s.class),
      openingBal: R2(st.opening),
      charged: R2(st.charged),
      collected: R2(st.collected),
      balance: R2(st.closing),
      charges: chargeList
    });
  }

  const payById: Record<number, any> = {};
  for (const p of payments) payById[p.id] = { receiptId: p.receipt_id, date: p.pay_date, amount: N(p.amount), mode: p.mode, status: p.void ? "Void" : "OK", allocations: [] };
  for (const a of allocs) {
    if (payById[a.payment_id]) {
      payById[a.payment_id].allocations.push({ label: tm[a.fee_type_code]?.name || (a.fee_type_code === "OLD_DUE" ? "Old Due" : a.fee_type_code), feeTypeCode: a.fee_type_code, year: a.academic_year, amount: N(a.amount) });
    }
  }

  const receipts = Object.values(payById).sort((a: any, b: any) => (a.date < b.date ? 1 : -1));
  const opening = sel.length ? (stats.byYear[sel[0]]?.opening || 0) : 0;
  const charged = R2(sel.reduce((s2, y) => s2 + (stats.byYear[y]?.charged || 0), 0));
  const collected = R2(sel.reduce((s2, y) => s2 + (stats.byYear[y]?.collected || 0), 0));
  const closing = sel.length ? (stats.byYear[sel[sel.length - 1]]?.closing || 0) : 0;

  return {
    student: { id: sid, name: s.name, father: s.father_name || "", phone: s.phone || "" },
    allYears,
    selectedYears: sel,
    perYear,
    receipts,
    openingBalance: R2(opening),
    totalCharged: charged,
    totalCollected: collected,
    closingBalance: R2(closing),
    school: await school()
  };
}

async function feeGetFeeSheet(year: string, cls: string) {
  const roster = await feeGetStudents(year, cls);
  const r = roster.map((x: any) => ({ student_id: x.id, name: x.name, left_school: x.left }));
  const em = await feeEnrollmentMap(year, r.map((s: any) => s.student_id), cls);
  const editable = (await feeTypes()).filter((t) => t.code !== "OLD_DUE");
  const ledgers = await loadLedgers(r.map((s: any) => s.student_id));
  const rows: any[] = [];

  for (const s of r) {
    const { lines, payments, allocs } = ledgers[String(s.student_id)] || ledgerFrom({}, [], [], []);
    const e = em[s.student_id] || {};
    const inactive = !!s.left_school || !!e.inactive;
    const fees: Record<string, number> = {};
    for (const t of editable) fees[t.code] = lines.find((l) => l.year === year && l.code === t.code)?.assigned || 0;
    const odLine = lines.find((l) => l.year === year && l.code === "OLD_DUE");
    const oldDue = odLine ? odLine.assigned : computeStartingPriorOldDue(lines, payments, allocs, year);
    rows.push({
      id: s.student_id,
      name: s.name,
      // Academic-year roll number. Expose all common key names because
      // different fee/report views consume the roster payload differently.
      rollNumber: inactive ? null : (e.rollNumber ?? null),
      roll_number: inactive ? null : (e.rollNumber ?? null),
      rollNo: inactive ? null : (e.rollNumber ?? null),
      left: inactive,
      inactive,
      status: inactive ? (e.status || (s.left_school ? "Left" : "Inactive")) : "Active",
      oldDue,
      oldDueEditable: year === (await migrationYear()),
      fees
    });
  }

  rows.sort((a: any, b: any) => {
    const ai = a.inactive ? 1 : 0, bi = b.inactive ? 1 : 0;
    if (ai !== bi) return ai - bi;
    const ar = Number(a.rollNumber) || 999999, br = Number(b.rollNumber) || 999999;
    if (ar !== br) return ar - br;
    return String(a.name).localeCompare(String(b.name));
  });

  return { year, className: cls, isMigrationYear: year === (await migrationYear()), feeTypes: editable.map((t) => ({ code: t.code, name: t.name })), rows };
}

async function ensureFeeStudentExists(sid: string) {
  const cleanSid = S(sid);
  if (!cleanSid) return;
  const s = await studentRow(cleanSid);
  if (!s) return;

  try {
    await db.from("fee_students").upsert({
      student_id: s.student_id,
      name: s.name,
      father_name: s.father_name || "",
      phone: s.phone || "",
      active: true
    }, { onConflict: "student_id" });
  } catch (_) {}
}

async function feeSaveFeeSheet(year: string, cls: string, rows: any[], by: string) {
  let changed = 0; const errors: string[] = [];
  const isMigrationYear = year === (await migrationYear());

  const allSids = [...new Set((rows || []).map((r: any) => S(r.id)).filter(Boolean))];
  const { data: existingStudents } = await db.from("students").select("student_id").in("student_id", allSids);
  const validSids = new Set((existingStudents || []).map((s: any) => S(s.student_id)));

  for (const r of rows || []) {
    const sid = S(r.id);
    if (!sid) continue;

    if (!validSids.has(sid)) {
      errors.push(`${sid}: Student not found in students master table. Please ensure the student was added with a valid Student ID.`);
      continue;
    }

    // Ensure student exists in fee_students to satisfy foreign key constraint
    await ensureFeeStudentExists(sid);

    const { lines } = await loadLedger(sid);
    const doType = async (code: string, amt: number) => {
      const paid = lines.find((l: any) => l.year === year && l.code === code)?.paid || 0;
      if (amt < paid - 0.005) { 
        errors.push(`${sid}/${code}: Cannot reduce assigned amount (₹${amt}) below collected amount (₹${paid}).`); 
        return; 
      }
      const { error } = await db.from("fee_charges").upsert({ 
        student_id: sid, 
        academic_year: year, 
        fee_type_code: code, 
        amount: amt, 
        updated_by: by, 
        updated_at: new Date().toISOString() 
      }, { onConflict: "student_id,academic_year,fee_type_code" });

      if (error) {
        errors.push(`${sid}/${code}: ${error.message}`);
      } else {
        changed++;
      }
    };

    for (const code of Object.keys(r.fees || {})) {
      await doType(code, N(r.fees[code]));
    }
    if (isMigrationYear && r.oldDue !== undefined) {
      await doType("OLD_DUE", N(r.oldDue));
    }
  }
  return { changed, errors };
}

async function feeGetStudentCharges(sid: string, year: string) {
  const { lines, payments, allocs } = await loadLedger(sid);
  const editable = (await feeTypes()).filter((t) => t.code !== "OLD_DUE");
  const fees: Record<string, number> = {};
  for (const t of editable) fees[t.code] = lines.find((l) => l.year === year && l.code === t.code)?.assigned || 0;
  const odLine = lines.find((l) => l.year === year && l.code === "OLD_DUE");
  const oldDue = odLine ? odLine.assigned : computeStartingPriorOldDue(lines, payments, allocs, year);
  return { year, isMigrationYear: year === (await migrationYear()), oldDue, feeTypes: editable.map((t) => ({ code: t.code, name: t.name })), fees };
}

async function feeSetStudentCharges(sid: string, year: string, fees: any, oldDue: any, by: string) {
  const s = await studentRow(sid);
  if (!s) throw new Error("Student not found in Student Management: " + sid);
  await ensureFeeStudentExists(sid);
  const { lines } = await loadLedger(sid);
  let changed = 0; const errors: string[] = [];
  const put = async (code: string, amt: number) => {
    const paid = lines.find((l) => l.year === year && l.code === code)?.paid || 0;
    if (N(amt) < paid - 0.005) { errors.push(`${code}: below collected (${paid})`); return; }
    const { error } = await db.from("fee_charges").upsert({ student_id: sid, academic_year: year, fee_type_code: code, amount: N(amt), updated_by: by, updated_at: new Date().toISOString() }, { onConflict: "student_id,academic_year,fee_type_code" });
    if (error) errors.push(`${code}: ${error.message}`); else changed++;
  };
  for (const code of Object.keys(fees || {})) await put(code, N(fees[code]));
  if (oldDue !== undefined && oldDue !== null) {
    if (year === (await migrationYear())) await put("OLD_DUE", N(oldDue));
    else errors.push("OLD_DUE: editing is locked after the opening/digitisation year.");
  }
  return { success: errors.length === 0, changed, errors };
}

async function feeAssignStudentOldDue(sid: string, by: string) {
  const s = await studentRow(sid);
  if (!s) throw new Error("Student not found in Student Management: " + sid);

  const targetYear = await currentYear();
  const sourceYear = prevYear(targetYear);

  const { lines, payments, allocs } = await loadLedger(sid);

  // Recalculate the source year's closing balance from the CURRENT
  // 2025-26 assignments and payments. This deliberately ignores any
  // previously stored 2026-27 Old Due value.
  const sourceLines = lines.filter((l) => l.year === sourceYear);
  const sourceAssigned = R2(sourceLines.reduce((sum, l) => sum + N(l.assigned), 0));

  const sourceCollected = R2((allocs || []).filter((a: any) => {
    const p = payments.find((px) => px.id === a.payment_id && !px.void);
    return p && p.receipt_year === sourceYear && a.academic_year === sourceYear;
  }).reduce((sum: number, a: any) => sum + N(a.amount), 0));

  const oldDue = R2(Math.max(0, sourceAssigned - sourceCollected));

  // Do not allow a new assignment below amounts already collected
  // against 2026-27 Old Due.
  const targetOldDuePaid = R2((allocs || []).filter((a: any) => {
    const p = payments.find((px) => px.id === a.payment_id && !px.void);
    return p && p.receipt_year === targetYear &&
      a.academic_year === targetYear &&
      a.fee_type_code === "OLD_DUE";
  }).reduce((sum: number, a: any) => sum + N(a.amount), 0));

  if (oldDue < targetOldDuePaid - 0.005) {
    throw new Error(
      `Updated ${sourceYear} closing due is ₹${oldDue.toLocaleString("en-IN")}, ` +
      `but ₹${targetOldDuePaid.toLocaleString("en-IN")} has already been collected ` +
      `against ${targetYear} Old Due. The new assignment cannot be lower than collected.`
    );
  }

  const { error } = await db.from("fee_charges").upsert({
    student_id: sid,
    academic_year: targetYear,
    fee_type_code: "OLD_DUE",
    amount: oldDue,
    updated_by: by,
    updated_at: new Date().toISOString()
  }, { onConflict: "student_id,academic_year,fee_type_code" });

  if (error) throw new Error(error.message);

  return {
    success: true,
    studentId: sid,
    sourceYear,
    targetYear,
    sourceAssigned,
    sourceCollected,
    oldDue
  };
}

// No fee-side student synchronisation exists.
// Student Management (app.students + app.student_enrollments) is the sole
// source of student identity, class, status and roll number for this module.

// Bulk student name & phone lookup for reports and receipts
async function nameMap(ids: string[]) {
  if (!ids.length) return {} as Record<string, any>;
  const cleanIds = [...new Set(ids)];
  const { data, error } = await db.from("students")
    .select("student_id, name, father_name, phone1")
    .in("student_id", cleanIds);
  if (error) throw new Error("Unable to load student master: " + error.message);
  const m: Record<string, any> = {};
  for (const s of data || []) m[s.student_id] = { student_id: s.student_id, name: s.name, father_name: s.father_name || "", phone: s.phone1 || "", class: "" };
  return m;
}

async function feeDailyCollection(date: string, year: string) {
  const m = S(date).match(/^(\d{2})-(\d{2})-(\d{4})$/); const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : S(date);
  const pays = await fetchAll("fee_payments", "id,receipt_id,student_id,amount,mode,void", (q) => q.eq("pay_date", iso).eq("void", false).eq("receipt_year", year));
  const ids = pays.map((p: any) => p.student_id);
  const nm = await nameMap(ids);
  const em = await feeEnrollmentMap(year, ids);
  const classMap: Record<string, any> = {};
  for (const sid of ids) { const e = em[sid]; if (e) classMap[sid] = { class: e.className, left_school: e.inactive }; }
  const total = R2(pays.reduce((s, p) => s + N(p.amount), 0)); const byMode: Record<string, number> = {};
  for (const p of pays) byMode[p.mode] = R2((byMode[p.mode] || 0) + N(p.amount));
  return { date: iso, total, count: pays.length, byMode, rows: pays.map((p: any) => {
    const e = em[p.student_id] || {}, rr = classMap[p.student_id] || {}, inactive = !!rr.left_school || !!e.inactive;
    return { receiptId: p.receipt_id, name: nm[p.student_id]?.name || p.student_id, className: e.className || rr.class || nm[p.student_id]?.class || "", roll_number: inactive ? null : (e.rollNumber ?? null), status: inactive ? (e.status || (rr.left_school ? "Left" : "Inactive")) : "Active", amount: N(p.amount), mode: p.mode };
  }) };
}

/* Month-wise collection by the date the money was received, whichever academic year the receipt belongs to. Read only; needs the school totals password. */
async function feeMonthlyCollection(password: string) {
  checkSchoolTotalsPassword(password);
  const pays = await fetchAll("fee_payments", "id,pay_date,amount,mode", (q) => q.eq("void", false).order("id"));
  const add = (o: any, p: any) => { const m = S(p.mode) || "Other"; o.total = R2(o.total + N(p.amount)); o.count += 1; o.byMode[m] = R2((o.byMode[m] || 0) + N(p.amount)); };
  const months: Record<string, any> = {};
  for (const p of pays) {
    const date = S(p.pay_date).slice(0, 10); if (!date) continue;
    const m = months[date.slice(0, 7)] ??= { month: date.slice(0, 7), total: 0, count: 0, byMode: {}, days: {} };
    add(m, p); add(m.days[date] ??= { date, total: 0, count: 0, byMode: {} }, p);
  }
  return { months: Object.values(months).map((m: any) => ({ ...m, days: Object.values(m.days).sort((a: any, b: any) => (a.date < b.date ? 1 : -1)) })).sort((a: any, b: any) => (a.month < b.month ? 1 : -1)) };
}

async function feeCollectionByRange(from: string, to: string, year: string) {
  const f = (d: string) => { const m = S(d).match(/^(\d{2})-(\d{2})-(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : S(d); };
  const isoF = f(from), isoT = f(to);
  const pays = await fetchAll("fee_payments", "receipt_id,student_id,pay_date,amount,mode", (q) => q.gte("pay_date", isoF).lte("pay_date", isoT).eq("void", false));
  const nm = await nameMap(pays.map((p: any) => p.student_id));
  return { from: isoF, to: isoT, total: R2(pays.reduce((s, p) => s + N(p.amount), 0)), count: pays.length, rows: pays.map((p: any) => ({ receiptId: p.receipt_id, date: p.pay_date, name: nm[p.student_id]?.name || p.student_id, amount: N(p.amount), mode: p.mode })) };
}

async function feeCollectionByType(year: string) {
  // Academic-year collection is determined by allocation.academic_year.
  // A receipt can contain allocations belonging to different academic years,
  // so receipt_year must NOT be used for this report.
  const al = await fetchAll(
    "fee_payment_allocations",
    "fee_type_code,amount,payment_id,academic_year",
    (q) => q.eq("academic_year", year)
  );

  const pids = [...new Set(al.map((a: any) => a.payment_id))];
  const { data: pays } = pids.length
    ? await db.from("fee_payments").select("id,void").in("id", pids)
    : { data: [] as any[] };

  const ok = new Set((pays || []).filter((p: any) => !p.void).map((p: any) => p.id));
  const tm = await typeMap();
  const by: Record<string, number> = {};

  for (const a of al) {
    if (!ok.has(a.payment_id)) continue;
    by[a.fee_type_code] = R2((by[a.fee_type_code] || 0) + N(a.amount));
  }

  const rows = Object.keys(by).map((c) => ({
    feeType: tm[c]?.name || c,
    amount: by[c]
  }));

  return {
    total: R2(rows.reduce((s, r) => s + r.amount, 0)),
    rows
  };
}

async function feeCollectionByClass(year: string) {
  // Same rule: sum allocations for the requested academic year, then map
  // each allocation back to the student's class in that academic year.
  const al = await fetchAll(
    "fee_payment_allocations",
    "payment_id,amount,academic_year",
    (q) => q.eq("academic_year", year)
  );

  const pids = [...new Set(al.map((a: any) => a.payment_id))];
  const { data: pays } = pids.length
    ? await db.from("fee_payments").select("id,student_id,void").in("id", pids)
    : { data: [] as any[] };

  const paymentById: Record<number, any> = {};
  for (const p of pays || []) {
    if (!p.void) paymentById[p.id] = p;
  }

  const enr = await fetchAll("student_enrollments", "student_uuid,class", (q) => q.eq("academic_year", year));
  const uuids = [...new Set(enr.map((e: any) => S(e.student_uuid)).filter(Boolean))];
  const { data: masters } = uuids.length ? await db.from("students").select("student_id,student_uuid").in("student_uuid", uuids) : { data: [] as any[] };
  const sidByUuid: Record<string, string> = {}; for (const st of masters || []) sidByUuid[S(st.student_uuid)] = S(st.student_id);
  const cls: Record<string, string> = {};
  for (const e of enr) { const sid = sidByUuid[S(e.student_uuid)]; if (sid) cls[sid] = e.class; }

  const by: Record<string, number> = {};

  for (const a of al) {
    const p = paymentById[a.payment_id];
    if (!p) continue;
    const c = cls[p.student_id] || "?";
    by[c] = R2((by[c] || 0) + N(a.amount));
  }

  return {
    total: R2(Object.values(by).reduce((s, v) => s + N(v), 0)),
    rows: sortClasses(Object.keys(by)).map((c) => ({
      className: c,
      amount: by[c]
    }))
  };
}

async function feeYearWiseCollection() {
  const pays = await fetchAll("fee_payments", "receipt_year,amount", (q) => q.eq("void", false));
  const by: Record<string, number> = {};
  for (const p of pays) by[p.receipt_year] = R2((by[p.receipt_year] || 0) + N(p.amount));
  return { total: R2(pays.reduce((s, p) => s + N(p.amount), 0)), rows: Object.keys(by).sort((a, b) => yNum(a) - yNum(b)).map((y) => ({ year: y, amount: by[y] })) };
}

async function feeOutstanding(year: string, cls: string) {
  const charges = await fetchAll("fee_charges", "student_id,academic_year,fee_type_code,amount");
  const allocs = await fetchAll("fee_payment_allocations", "payment_id,academic_year,fee_type_code,amount");
  const pays = await fetchAll("fee_payments", "id,student_id,void");
  const pById: Record<number, any> = {}; for (const p of pays) pById[p.id] = p;
  const Y = yNum(year);
  const line: Record<string, number> = {};
  for (const c of charges) if (yNum(c.academic_year) === Y) line[c.student_id + "|" + c.academic_year + "|" + c.fee_type_code] = (line[c.student_id + "|" + c.academic_year + "|" + c.fee_type_code] || 0) + N(c.amount);
  for (const a of allocs) { const p = pById[a.payment_id]; if (!p || p.void) continue; if (yNum(a.academic_year) !== Y) continue; const k = p.student_id + "|" + a.academic_year + "|" + a.fee_type_code; line[k] = (line[k] || 0) - N(a.amount); }
  const due: Record<string, number> = {};
  for (const k of Object.keys(line)) { const sid = k.split("|")[0]; due[sid] = R2((due[sid] || 0) + Math.max(0, line[k])); }
  const enr = await fetchAll("student_enrollments", "student_uuid,class", (q) => q.eq("academic_year", year));
  const uuids = [...new Set(enr.map((e: any) => S(e.student_uuid)).filter(Boolean))];
  const { data: masters } = uuids.length ? await db.from("students").select("student_id,student_uuid").in("student_uuid", uuids) : { data: [] as any[] };
  const sidByUuid: Record<string, string> = {}; for (const st of masters || []) sidByUuid[S(st.student_uuid)] = S(st.student_id);
  const clsOf: Record<string, string> = {}; for (const e of enr) { const sid = sidByUuid[S(e.student_uuid)]; if (sid) clsOf[sid] = e.class; }
  const ids = Object.keys(due).filter((s) => due[s] > 0.005);
  const nm = await nameMap(ids);
  const rows: any[] = [];
  for (const sid of ids) {
    const c = clsOf[sid] || nm[sid]?.class || "";
    if (cls && cls !== "ALL" && S(c) !== S(cls)) continue;
    rows.push({ studentId: sid, name: nm[sid]?.name || sid, className: c, phone: nm[sid]?.phone || "", outstanding: due[sid] });
  }
  rows.sort((a, b) => (gradeWeight(a.className) - gradeWeight(b.className)) || b.outstanding - a.outstanding);
  return { count: rows.length, total: R2(rows.reduce((s, r) => s + r.outstanding, 0)), rows };
}
async function feeDuesCallList(year: string, _classBand: string, feeType: string) {
  const cy = S(year) || await currentYear();
  const ft = S(feeType) || "ALL";

  const charges = await fetchAll(
    "fee_charges",
    "student_id,academic_year,fee_type_code,amount"
  );

  const allocations = await fetchAll(
    "fee_payment_allocations",
    "payment_id,academic_year,fee_type_code,amount"
  );

  const paymentIds = [...new Set(allocations.map((a: any) => a.payment_id))];

  const payments = paymentIds.length
    ? await fetchAll(
        "fee_payments",
        "id,student_id,receipt_year,void"
      )
    : [];

  const paymentById: Record<number, any> = {};
  for (const p of payments) {
    paymentById[p.id] = p;
  }

  /*
   * ---------------------------------------------------------------
   * Current-year direct fee balances
   * ---------------------------------------------------------------
   */
  const balance: Record<string, number> = {};

  for (const c of charges) {
    if (S(c.academic_year) !== cy) continue;

    const key = `${c.student_id}|${c.fee_type_code}`;
    balance[key] = R2(
      (balance[key] || 0) + N(c.amount)
    );
  }

  for (const a of allocations) {
    if (S(a.academic_year) !== cy) continue;

    const p = paymentById[a.payment_id];
    if (!p || p.void) continue;

    const key = `${p.student_id}|${a.fee_type_code}`;

    balance[key] = R2(
      (balance[key] || 0) - N(a.amount)
    );
  }

  /*
   * ---------------------------------------------------------------
   * Current-year Old Due
   *
   * If OLD_DUE is explicitly stored for the current year, use it.
   * Otherwise derive it from the previous academic year's closing
   * balance, exactly like the ledger engine does.
   * ---------------------------------------------------------------
   */
  const previousYearValue = prevYear(cy);

  const previousCharges: Record<string, number> = {};

  for (const c of charges) {
    if (S(c.academic_year) !== previousYearValue) continue;

    const key = `${c.student_id}|${c.fee_type_code}`;
    previousCharges[key] = R2(
      (previousCharges[key] || 0) + N(c.amount)
    );
  }

  const previousPaid: Record<string, number> = {};

  for (const a of allocations) {
    if (S(a.academic_year) !== previousYearValue) continue;

    const p = paymentById[a.payment_id];
    if (!p || p.void) continue;

    if (S(p.receipt_year) !== previousYearValue) continue;

    const key = `${p.student_id}|${a.fee_type_code}`;

    previousPaid[key] = R2(
      (previousPaid[key] || 0) + N(a.amount)
    );
  }

  const previousStudentTotals: Record<string, number> = {};

  for (const key of Object.keys(previousCharges)) {
    const sid = key.split("|")[0];

    previousStudentTotals[sid] = R2(
      (previousStudentTotals[sid] || 0) +
      Math.max(
        0,
        (previousCharges[key] || 0) -
        (previousPaid[key] || 0)
      )
    );
  }

  /*
   * Current-year Old Due payments.
   */
  const oldDuePaidCurrentYear: Record<string, number> = {};

  for (const a of allocations) {
    if (S(a.academic_year) !== cy) continue;
    if (S(a.fee_type_code) !== "OLD_DUE") continue;

    const p = paymentById[a.payment_id];
    if (!p || p.void) continue;
    if (S(p.receipt_year) !== cy) continue;

    oldDuePaidCurrentYear[p.student_id] = R2(
      (oldDuePaidCurrentYear[p.student_id] || 0) +
      N(a.amount)
    );
  }

  /*
   * Explicit current-year OLD_DUE charges override the derived
   * opening Old Due for that student.
   */
  const explicitOldDue: Record<string, number> = {};

  for (const c of charges) {
    if (S(c.academic_year) !== cy) continue;
    if (S(c.fee_type_code) !== "OLD_DUE") continue;

    explicitOldDue[c.student_id] = R2(
      (explicitOldDue[c.student_id] || 0) +
      N(c.amount)
    );
  }

  const oldDueStudents = new Set<string>([
    ...Object.keys(previousStudentTotals),
    ...Object.keys(explicitOldDue)
  ]);

  for (const sid of oldDueStudents) {
    const assigned =
      explicitOldDue[sid] !== undefined
        ? explicitOldDue[sid]
        : previousStudentTotals[sid] || 0;

    const paid = oldDuePaidCurrentYear[sid] || 0;

    const due = R2(Math.max(0, assigned - paid));

    balance[`${sid}|OLD_DUE`] = due;
  }

  /*
   * ---------------------------------------------------------------
   * Current-year canonical Student Management roster
   * ---------------------------------------------------------------
   */
  const enrollments = await fetchAll(
    "student_enrollments",
    "student_uuid,academic_year,class,enrollment_type,enrollment_date,leaving_date,leaving_reason,roll_number",
    (q) => q.eq("academic_year", cy)
  );

  const activeEnrollmentByUuid: Record<string, any> = {};

  for (const e of enrollments) {
    const uuid = S(e.student_uuid);
    if (!uuid) continue;

    if (!activeEnrollmentByUuid[uuid]) {
      activeEnrollmentByUuid[uuid] = e;
    }
  }

  const uuids = Object.keys(activeEnrollmentByUuid);

  const { data: students, error: studentError } = uuids.length
    ? await db
        .from("students")
        .select("student_id,student_uuid,name,father_name,phone1")
        .in("student_uuid", uuids)
    : { data: [], error: null };

  if (studentError) {
    throw new Error(
      "Unable to load students for parent follow-up: " +
      studentError.message
    );
  }

  const tm = await typeMap();

  const rows: any[] = [];

  for (const st of students || []) {
    const enrollment = activeEnrollmentByUuid[S(st.student_uuid)];
    if (!enrollment) continue;

    /*
     * Do not send follow-up messages to students who have already
     * left / become inactive in the current academic year.
     */
    if (enrollmentIsInactive(enrollment)) continue;

    const sid = S(st.student_id);

    let outstanding = 0;
    const dueByType: Record<string, number> = {};

    for (const key of Object.keys(balance)) {
      if (!key.startsWith(sid + "|")) continue;

      const code = key.split("|")[1];
      const due = R2(Math.max(0, balance[key] || 0));

      if (due <= 0.005) continue;

      dueByType[code] = R2(
        (dueByType[code] || 0) + due
      );
    }

    /*
     * Apply requested Fee Head filter.
     */
    if (ft !== "ALL") {
      outstanding = R2(dueByType[ft] || 0);
    } else {
      outstanding = R2(
        Object.values(dueByType).reduce(
          (sum: number, value: number) => sum + value,
          0
        )
      );
    }

    if (outstanding <= 0.005) continue;

    rows.push({
      id: sid,
      studentId: sid,
      name: st.name || sid,
      father: st.father_name || "",
      phone: st.phone1 || "",
      className: enrollment.class || "",
      rollNumber:
        enrollment.roll_number != null
          ? Number(enrollment.roll_number)
          : null,
      outstanding,
      academicYear: cy,
      feeType: ft === "ALL"
        ? "ALL"
        : (
            tm[ft]?.name ||
            (ft === "OLD_DUE" ? "Old Due" : ft)
          )
    });
  }

  rows.sort(
    (a, b) =>
      gradeWeight(a.className) - gradeWeight(b.className) ||
      (Number(a.rollNumber) || 999999) -
        (Number(b.rollNumber) || 999999) ||
      String(a.name).localeCompare(String(b.name))
  );

  return {
    year: cy,
    feeType: ft,
    count: rows.length,
    total: R2(
      rows.reduce(
        (sum, row) => sum + N(row.outstanding),
        0
      )
    ),
    rows
  };
}

async function feeGetInactiveStudents() {
  const cy = await currentYear();
  const students = await fetchAll("students", "student_id,student_uuid,name,father_name,phone1");
  const enrollments = await fetchAll("student_enrollments", "student_uuid,academic_year,class,enrollment_type,enrollment_date,leaving_date,leaving_reason,roll_number", (q) => q.order("academic_year", { ascending: false }));
  const byUuid: Record<string, any[]> = {};
  for (const e of enrollments) (byUuid[S(e.student_uuid)] ??= []).push(e);

  const charges = await fetchAll("fee_charges", "student_id,academic_year,fee_type_code,amount");
  const allocs = await fetchAll("fee_payment_allocations", "payment_id,academic_year,fee_type_code,amount");
  const payIds = [...new Set(allocs.map((a: any) => a.payment_id))];
  const payments = payIds.length ? await fetchAll("fee_payments", "id,student_id,void", (q) => q.in("id", payIds)) : [];
  const pById: Record<number, any> = {}; for (const p of payments) if (!p.void) pById[p.id] = p;

  const balance: Record<string, any> = {};
  for (const c of charges) {
    const k = `${c.student_id}|${c.academic_year}|${c.fee_type_code}`;
    (balance[k] ??= { studentId: c.student_id, academicYear: c.academic_year, feeTypeCode: c.fee_type_code, assigned: 0, paid: 0 });
    balance[k].assigned += N(c.amount);
  }
  for (const a of allocs) {
    const p = pById[a.payment_id]; if (!p) continue;
    const k = `${p.student_id}|${a.academic_year}|${a.fee_type_code}`;
    (balance[k] ??= { studentId: p.student_id, academicYear: a.academic_year, feeTypeCode: a.fee_type_code, assigned: 0, paid: 0 });
    balance[k].paid += N(a.amount);
  }
  const tm = await typeMap();
  const dueByStudent: Record<string, any[]> = {};
  for (const k of Object.keys(balance)) {
    const b = balance[k], due = R2(Math.max(0, b.assigned - b.paid));
    if (due <= 0.005) continue;
    (dueByStudent[b.studentId] ??= []).push({ academicYear: b.academicYear, feeTypeCode: b.feeTypeCode, feeHead: tm[b.feeTypeCode]?.name || (b.feeTypeCode === "OLD_DUE" ? "Old Due" : b.feeTypeCode), assigned: R2(b.assigned), paid: R2(b.paid), due });
  }

  const rows: any[] = [];
  for (const st of students) {
    const dues = dueByStudent[st.student_id] || []; if (!dues.length) continue;
    const list = (byUuid[S(st.student_uuid)] || []).slice().sort((a: any, b: any) => yNum(b.academic_year) - yNum(a.academic_year));
    const current = list.find((e: any) => e.academic_year === cy);
    const latest = list[0] || null;
    const currentlyInSchool = !!current && !enrollmentIsInactive(current);
    if (currentlyInSchool) continue;
    const leaving = (current && enrollmentIsInactive(current)) ? current : latest;
    if (!leaving || !enrollmentIsInactive(leaving)) continue;
    const totalDue = R2(dues.reduce((sum: number, d: any) => sum + d.due, 0));
    rows.push({
      id: st.student_id, name: st.name, father: st.father_name || "", phone: st.phone1 || "",
      className: leaving.class || "", status: leaving.leaving_reason || leaving.enrollment_type || "Inactive",
      leavingAcademicYear: leaving.academic_year || "", leavingDate: leaving.leaving_date || null,
      totalDue, dues: dues.sort((a: any, b: any) => yNum(a.academicYear) - yNum(b.academicYear) || String(a.feeHead).localeCompare(String(b.feeHead)))
    });
  }
  rows.sort((a, b) => yNum(b.leavingAcademicYear) - yNum(a.leavingAcademicYear) || b.totalDue - a.totalDue || a.name.localeCompare(b.name));
  return { currentYear: cy, count: rows.length, totalDue: R2(rows.reduce((s, r) => s + r.totalDue, 0)), rows };
}

async function feeReceiptRegister(year: string, from: string, to: string) {
  const build = (q: any) => { q = q.order("pay_date", { ascending: false }); if (year) q = q.eq("receipt_year", year); if (S(from)) q = q.gte("pay_date", from); if (S(to)) q = q.lte("pay_date", to); return q; };
  const pays = await fetchAll("fee_payments", "receipt_id,student_id,pay_date,amount,mode,void", build);
  const nm = await nameMap(pays.map((p: any) => p.student_id));
  const rows = pays.map((p: any) => ({ receiptId: p.receipt_id, date: p.pay_date, name: nm[p.student_id]?.name || p.student_id, amount: N(p.amount), mode: p.mode, status: p.void ? "Void" : "OK" }));
  return { count: rows.length, total: R2(rows.filter((r) => r.status === "OK").reduce((s, r) => s + r.amount, 0)), rows };
}

async function feeLongPending(year: string) {
  const r = await feeOutstanding(prevYear(year), "ALL");
  return { count: r.count, total: r.total, rows: r.rows.map((x: any) => ({ ...x, oldDue: x.outstanding })) };
}

function schoolTotalsNameKey(s: any) {
  return String(s || "")
    .toUpperCase()
    .trim()
    .replace(/[-_.:]/g, "")
    .replace(/\s+/g, "")
    .replace(/FEES/g, "FEE");
}

function schoolTotalsFeeWeight(r: any) {
  const k = schoolTotalsNameKey(r?.name);
  if (r?.code === "OLD_DUE" || k === "OLDDUE") return 1;
  if (k.indexOf("STUDYMATERIAL") !== -1) return 2;
  if (k.indexOf("TUITION") !== -1) return 3;
  if (k.indexOf("TRANSPORT") !== -1) return 4;
  if (k.indexOf("MISC") !== -1) return 5;
  return 50;
}

function checkSchoolTotalsPassword(password: string) {
  const configured = S(Deno.env.get("SCHOOL_TOTALS_PASSWORD") || "");
  if (!configured) {
    throw new Error("School totals password is not configured. Add the Edge Function secret SCHOOL_TOTALS_PASSWORD.");
  }
  if (S(password) !== configured) {
    throw new Error("Incorrect school totals password.");
  }
}

async function feeGetSchoolTotals(year: string, password: string) {
  checkSchoolTotalsPassword(password);

  const y = S(year);
  if (!y) throw new Error("Academic year is required.");

  /*
   * SCHOOL TOTALS ONLY
   * ------------------
   * This function is intentionally isolated from the student ledger,
   * receipt generation, payment recording, allocation waterfall and all
   * print/audit calculations elsewhere in this Edge Function.
   *
   * The school-report rule is deliberately simple:
   *
   *   Previous-year closing due
   *     = previous-year charges
   *       - payments received during the previous year that were allocated
   *         to that previous academic year.
   *
   *   Current-year Old Due Assigned
   *     = EXACTLY the previous-year closing due.
   *
   * A payment made during the current year against Old Due is a CURRENT-YEAR
   * collection. It reduces the current-year Old Due balance, but it does not
   * rewrite the previous year's closing report.
   *
   * For the current/latest year, the previous-year closing due is also split
   * only for class/report presentation:
   *   active students       -> normal class-wise Old Due
   *   left/inactive students -> "Inactive / Left" receivable
   *
   * The two are classifications of ONE carried-forward balance. They are
   * never added twice to school totals.
   */

  const tm = await typeMap();
  const activeTypes = await feeTypes();
  const prevY = prevYear(y);
  const isCurrentYear = y === await currentYear();

  // -----------------------------------------------------------------------
  // 1. Build canonical rosters for target and previous academic year.
  //    Historical years are never filtered by current inactive status.
  //    Therefore Class 10 remains in the 2025-26 report even if those
  //    students subsequently passed out.
  // -----------------------------------------------------------------------
  async function rosterFor(academicYear: string) {
    const enr = await fetchAll(
      "student_enrollments",
      "student_uuid,academic_year,class,enrollment_type,enrollment_date,leaving_date,leaving_reason,roll_number",
      (q) => q.eq("academic_year", academicYear).order("id", { ascending: false })
    );

    const latestByUuid: Record<string, any> = {};
    for (const e of enr) {
      const uuid = S(e.student_uuid);
      if (!uuid || latestByUuid[uuid]) continue;
      latestByUuid[uuid] = e;
    }

    const canonical = Object.values(latestByUuid);
    const uuids = canonical.map((e: any) => S(e.student_uuid)).filter(Boolean);
    const { data: students, error } = uuids.length
      ? await db.from("students").select("student_id,student_uuid,name").in("student_uuid", uuids)
      : { data: [], error: null };
    if (error) throw new Error("Unable to load school roster: " + error.message);

    const sidByUuid: Record<string, string> = {};
    for (const st of students || []) sidByUuid[S(st.student_uuid)] = S(st.student_id);

    const bySid: Record<string, any> = {};
    for (const e of canonical) {
      const sid = sidByUuid[S(e.student_uuid)];
      if (!sid || bySid[sid]) continue;
      const inactive = enrollmentIsInactive(e);
      bySid[sid] = {
        studentId: sid,
        className: S(e.class),
        inactive,
        status: inactive ? (e.leaving_reason || e.enrollment_type || "Inactive") : "Active"
      };
    }
    return bySid;
  }

  const targetRoster = await rosterFor(y);
  const previousRoster = await rosterFor(prevY);

  // -----------------------------------------------------------------------
  // 2. Bulk-load ONLY the financial facts required by this report.
  // -----------------------------------------------------------------------
  const charges = await fetchAll(
    "fee_charges",
    "student_id,academic_year,fee_type_code,amount",
    (q) => q.in("academic_year", [y, prevY])
  );

  const allocations = await fetchAll(
    "fee_payment_allocations",
    "payment_id,academic_year,fee_type_code,amount",
    (q) => q.in("academic_year", [y, prevY])
  );

  const paymentIds = [...new Set(
    allocations.map((a: any) => a.payment_id).filter((id: any) => id != null)
  )];

  const payments = paymentIds.length
    ? await fetchAll(
        "fee_payments",
        "id,student_id,receipt_year,pay_date,void",
        (q) => q.in("id", paymentIds)
      )
    : [];

  const paymentById: Record<number, any> = {};
  for (const p of payments) paymentById[p.id] = p;

  // -----------------------------------------------------------------------
  // 3. PREVIOUS-YEAR CLOSING BALANCE
  // -----------------------------------------------------------------------
  // This is the anchor for the entire current-year Old Due calculation.
  // It is calculated per student and per fee type, then summed.
  // Current-year receipts are deliberately NOT deducted here.
  // -----------------------------------------------------------------------
  const prevAssignedByStudentType: Record<string, number> = {};
  const prevCollectedByStudentType: Record<string, number> = {};

  for (const c of charges) {
    if (c.academic_year !== prevY) continue;
    const sid = S(c.student_id);
    const code = S(c.fee_type_code);
    if (!sid || !code) continue;
    const key = sid + "|" + code;
    prevAssignedByStudentType[key] = R2((prevAssignedByStudentType[key] || 0) + N(c.amount));
  }

  for (const a of allocations) {
    if (a.academic_year !== prevY) continue;
    const p = paymentById[a.payment_id];
    if (!p || p.void || p.receipt_year !== prevY) continue;
    const sid = S(p.student_id);
    const code = S(a.fee_type_code);
    if (!sid || !code) continue;
    const key = sid + "|" + code;
    prevCollectedByStudentType[key] = R2((prevCollectedByStudentType[key] || 0) + N(a.amount));
  }

  const prevClosingByStudent: Record<string, number> = {};
  const prevClosingByStudentType: Record<string, number> = {};

  for (const key of Object.keys(prevAssignedByStudentType)) {
    const parts = key.split("|");
    const sid = parts[0];
    const code = parts[1];
    const closing = R2(Math.max(
      0,
      N(prevAssignedByStudentType[key]) - N(prevCollectedByStudentType[key])
    ));
    if (closing <= 0.005) continue;

    prevClosingByStudentType[key] = closing;
    prevClosingByStudent[sid] = R2((prevClosingByStudent[sid] || 0) + closing);
  }

  const previousYearClosingDue = R2(
    Object.values(prevClosingByStudent).reduce((sum, v) => sum + N(v), 0)
  );

  // -----------------------------------------------------------------------
  // 4. Identify students who are carried into the current report as
  //    inactive/left. This is a presentation split of the same balance.
  // -----------------------------------------------------------------------
  const inactiveIds = new Set<string>();
  const inactiveClassBySid: Record<string, string> = {};

  if (isCurrentYear) {
    // Students explicitly marked inactive in the current year.
    for (const sid of Object.keys(targetRoster)) {
      if (targetRoster[sid]?.inactive) {
        inactiveIds.add(sid);
        inactiveClassBySid[sid] = targetRoster[sid].className || "";
      }
    }

    // Students who had a previous-year enrollment but have no active current
    // enrollment. This includes Class 10 students who passed out and students
    // who transferred/left the school.
    for (const sid of Object.keys(previousRoster)) {
      const current = targetRoster[sid];
      if (!current || current.inactive) {
        inactiveIds.add(sid);
        if (!inactiveClassBySid[sid]) {
          inactiveClassBySid[sid] = previousRoster[sid].className || "";
        }
      }
    }
  }

  // -----------------------------------------------------------------------
  // 5. CURRENT-YEAR COLLECTIONS
  // -----------------------------------------------------------------------
  // Collection is grouped strictly by allocation academic year + fee type.
  // receipt_year is not used for school totals.
  // -----------------------------------------------------------------------
  const collectedByType: Record<string, number> = {};
  const collectedByClass: Record<string, number> = {};
  const collectedByClassType: Record<string, number> = {};

  for (const a of allocations) {
    if (a.academic_year !== y) continue;
    const p = paymentById[a.payment_id];
    if (!p || p.void) continue;

    const sid = S(p.student_id);
    const code = S(a.fee_type_code);
    if (!sid || !code) continue;

    // A student who has already left/passed out is deliberately NOT treated as
    // a current-year collection. Their outstanding previous-year balance is
    // reported separately under Inactive / Left Old Due.
    if (isCurrentYear && inactiveIds.has(sid)) continue;

    collectedByType[code] = R2((collectedByType[code] || 0) + N(a.amount));

    const cls = targetRoster[sid]?.className || previousRoster[sid]?.className || "";
    const classKey = schoolTotalsNameKey(cls || "?");
    collectedByClass[classKey] = R2((collectedByClass[classKey] || 0) + N(a.amount));
    const ctKey = classKey + "|" + code;
    collectedByClassType[ctKey] = R2((collectedByClassType[ctKey] || 0) + N(a.amount));
  }

  // -----------------------------------------------------------------------
  // 6. CURRENT-YEAR ASSIGNMENTS
  // -----------------------------------------------------------------------
  // All normal fee heads come from current-year charges for active students.
  // OLD_DUE is NEVER manually taken from fee_charges here. It is always the
  // previous-year closing balance, exactly once.
  // -----------------------------------------------------------------------
  const assignedByType: Record<string, number> = {};
  const assignedByClass: Record<string, number> = {};
  const assignedByClassType: Record<string, number> = {};

  for (const c of charges) {
    if (c.academic_year !== y) continue;
    const sid = S(c.student_id);
    const code = S(c.fee_type_code);
    if (!sid || !code) continue;

    if (isCurrentYear && inactiveIds.has(sid)) continue;
    if (!targetRoster[sid]) continue;

    // School Totals uses the derived Old Due. Ignore any manually stored
    // current-year OLD_DUE charge so it cannot create a second Old Due pool.
    if (code === "OLD_DUE") continue;

    const amount = N(c.amount);
    assignedByType[code] = R2((assignedByType[code] || 0) + amount);

    const cls = targetRoster[sid].className || "";
    assignedByClass[cls] = R2((assignedByClass[cls] || 0) + amount);
    const ctKey = schoolTotalsNameKey(cls || "?") + "|" + code;
    assignedByClassType[ctKey] = R2((assignedByClassType[ctKey] || 0) + amount);
  }

  // Split the one carried-forward Old Due pool between active and inactive
  // students. The split is presentation-only and must reconcile exactly to
  // the previous-year closing balance.
  let activeOldDueAssigned = 0;
  let inactiveOldDueAssigned = 0;
  let activeOldDueCollected = 0;
  let inactiveOldDueCollected = 0;
  let inactiveDue = 0;
  let inactiveStudentCount = 0;
  const inactiveOldDueRowsMap: Record<string, any> = {};

  // Active students: a current-year OLD_DUE allocation is a genuine current
  // year collection against the carried-forward balance.
  for (const a of allocations) {
    if (!isCurrentYear || a.academic_year !== y || S(a.fee_type_code) !== "OLD_DUE") continue;
    const p = paymentById[a.payment_id];
    if (!p || p.void) continue;
    const sid = S(p.student_id);
    if (!sid || inactiveIds.has(sid)) continue;
    activeOldDueCollected = R2(activeOldDueCollected + N(a.amount));
  }

  // Inactive / passed-out students are NOT moved into the current-year Old Due
  // ledger. Their previous-year balance remains attached to the year in which
  // they left. If a post-year-end payment is recorded against that previous
  // academic year, its real payment date identifies it as collection against
  // this carried receivable. This also prevents previous-year collections from
  // being subtracted twice from the closing balance.
  const prevYearEnd = `${yNum(prevY) + 1}-03-31`;
  const inactiveOldDueCollectedByStudent: Record<string, number> = {};
  for (const a of allocations) {
    if (!isCurrentYear || a.academic_year !== prevY) continue;
    const p = paymentById[a.payment_id];
    if (!p || p.void || p.receipt_year !== prevY) continue;
    const sid = S(p.student_id);
    if (!sid || !inactiveIds.has(sid)) continue;

    const payDate = S(p.pay_date);
    if (!payDate || payDate <= prevYearEnd) continue;

    inactiveOldDueCollectedByStudent[sid] = R2(
      (inactiveOldDueCollectedByStudent[sid] || 0) + N(a.amount)
    );
  }

  for (const sid of Object.keys(prevClosingByStudent)) {
    const amount = N(prevClosingByStudent[sid]);
    if (amount <= 0.005) continue;

    if (isCurrentYear && inactiveIds.has(sid)) {
      const collected = N(inactiveOldDueCollectedByStudent[sid]);
      const remaining = Math.max(0, R2(amount - collected));

      inactiveOldDueAssigned = R2(inactiveOldDueAssigned + amount);
      inactiveOldDueCollected = R2(inactiveOldDueCollected + Math.min(amount, collected));
      inactiveDue = R2(inactiveDue + remaining);
      if (remaining > 0.005 || collected > 0.005) inactiveStudentCount += 1;

      const previousClass = previousRoster[sid]?.className || inactiveClassBySid[sid] || "Unknown";
      const current = targetRoster[sid];
      const status = current?.status && current.status !== "Active"
        ? current.status
        : (previousClass === "10" ? "Passed Out" : "Left / Inactive");
      const key = previousClass + "|" + status;
      if (!inactiveOldDueRowsMap[key]) {
        inactiveOldDueRowsMap[key] = {
          previousClass,
          leavingYear: prevY,
          status,
          students: 0,
          assigned: 0,
          collected: 0,
          due: 0,
          special: true
        };
      }
      inactiveOldDueRowsMap[key].students += 1;
      inactiveOldDueRowsMap[key].assigned = R2(inactiveOldDueRowsMap[key].assigned + amount);
      inactiveOldDueRowsMap[key].collected = R2(
        inactiveOldDueRowsMap[key].collected + Math.min(amount, collected)
      );
      inactiveOldDueRowsMap[key].due = R2(inactiveOldDueRowsMap[key].due + remaining);
    } else {
      activeOldDueAssigned = R2(activeOldDueAssigned + amount);
    }
  }

  // For historical reports, Old Due is not a synthetic current-year carry.
  // There is no separate inactive split. The report shows the actual financial
  // facts of that historical year.
  if (!isCurrentYear) {
    activeOldDueAssigned = 0;
  }

  // The total Old Due assigned for the current year is the complete prior-year
  // closing balance, including inactive/left students. The inactive amount is
  // returned separately for reporting, but is NOT added again to school totals.
  const historicalOldDueAssigned = !isCurrentYear
    ? R2(charges.filter((c: any) => c.academic_year === y && S(c.fee_type_code) === "OLD_DUE")
        .reduce((sum: number, c: any) => sum + N(c.amount), 0))
    : 0;
  const historicalOldDueCollected = !isCurrentYear
    ? R2(allocations.filter((a: any) => a.academic_year === y && S(a.fee_type_code) === "OLD_DUE")
        .reduce((sum: number, a: any) => { const p = paymentById[a.payment_id]; return (!p || p.void) ? sum : sum + N(a.amount); }, 0))
    : 0;

  const schoolOldDueAssigned = isCurrentYear
    ? R2(activeOldDueAssigned + inactiveOldDueAssigned)
    : historicalOldDueAssigned;

  const schoolOldDueCollected = isCurrentYear
    ? R2(activeOldDueCollected + inactiveOldDueCollected)
    : historicalOldDueCollected;

  const schoolOldDueDue = isCurrentYear
    ? Math.max(0, R2(schoolOldDueAssigned - schoolOldDueCollected))
    : Math.max(0, R2(historicalOldDueAssigned - historicalOldDueCollected));

  // -----------------------------------------------------------------------
  // 7. Fee-type totals
  // -----------------------------------------------------------------------
  const feeNames: Record<string, string> = { OLD_DUE: "Old Due" };
  for (const t of activeTypes) {
    if (t.code !== "OLD_DUE") feeNames[t.code] = t.name;
  }
  for (const code of Object.keys(assignedByType)) {
    if (!feeNames[code]) feeNames[code] = tm[code]?.name || code;
  }
  for (const code of Object.keys(collectedByType)) {
    if (!feeNames[code]) feeNames[code] = tm[code]?.name || code;
  }

  const feeRows: any[] = [];
  if (schoolOldDueAssigned > 0.005 || (isCurrentYear ? schoolOldDueCollected : historicalOldDueCollected) > 0.005) {
    feeRows.push({
      code: "OLD_DUE",
      name: "Old Due",
      assigned: schoolOldDueAssigned,
      collected: isCurrentYear ? schoolOldDueCollected : historicalOldDueCollected,
      due: schoolOldDueDue,
      special: true,
      carriedForwardFrom: isCurrentYear ? prevY : null
    });
  }

  for (const code of Object.keys(feeNames)) {
    if (code === "OLD_DUE") continue;
    const assigned = R2(assignedByType[code] || 0);
    const collected = R2(collectedByType[code] || 0);
    if (Math.abs(assigned) <= 0.005 && Math.abs(collected) <= 0.005) continue;
    feeRows.push({
      code,
      name: feeNames[code],
      assigned,
      collected,
      due: Math.max(0, R2(assigned - collected))
    });
  }

  feeRows.sort((a, b) => {
    const aw = schoolTotalsFeeWeight(a);
    const bw = schoolTotalsFeeWeight(b);
    return aw - bw || String(a.name || "").localeCompare(String(b.name || ""));
  });

  // -----------------------------------------------------------------------
  // 8. Class-wise totals
  // -----------------------------------------------------------------------
  // Current-year active classes include their share of the same carried Old
  // Due pool. Inactive/left balances are kept in separate rows so Class 10
  // from the previous year does not disappear and does not get mixed into a
  // current active class.
  // -----------------------------------------------------------------------
  const classAgg: Record<string, any> = {};

  function ensureClass(cls: string) {
    const key = cls || "Unknown";
    if (!classAgg[key]) {
      classAgg[key] = {
        className: key,
        students: 0,
        assigned: 0,
        collected: 0,
        outstanding: 0
      };
    }
    return classAgg[key];
  }

  if (isCurrentYear) {
    for (const sid of Object.keys(targetRoster)) {
      const r = targetRoster[sid];
      if (r.inactive) continue;
      const row = ensureClass(r.className || "Unknown");
      row.students += 1;
    }

    // Current-year non-Old-Due assignments.
    for (const cls of Object.keys(assignedByClass)) {
      const row = ensureClass(cls);
      row.assigned = R2(row.assigned + N(assignedByClass[cls]));
    }

    // Current-year collections.
    for (const cls of Object.keys(collectedByClass)) {
      const originalClass = Object.keys(targetRoster).map(sid => targetRoster[sid]?.className || "").find(c => schoolTotalsNameKey(c || "?") === cls);
      const row = ensureClass(originalClass || cls);
      row.collected = R2(row.collected + N(collectedByClass[cls]));
    }

    // Active share of carried Old Due.
    for (const sid of Object.keys(prevClosingByStudent)) {
      if (inactiveIds.has(sid)) continue;
      const amount = N(prevClosingByStudent[sid]);
      if (amount <= 0.005) continue;
      const cls = targetRoster[sid]?.className || previousRoster[sid]?.className || "Unknown";
      const row = ensureClass(cls);
      row.assigned = R2(row.assigned + amount);
    }
  } else {
    // Historical report: include EVERY student enrolled in that year,
    // including Class 10 / passed-out students. No current inactive filter.
    for (const sid of Object.keys(previousRoster)) {
      const r = previousRoster[sid];
      const row = ensureClass(r.className || "Unknown");
      row.students += 1;
    }

    for (const c of charges) {
      if (c.academic_year !== y) continue;
      const sid = S(c.student_id);
      const code = S(c.fee_type_code);
      const cls = previousRoster[sid]?.className || "Unknown";
      const row = ensureClass(cls);
      row.assigned = R2(row.assigned + N(c.amount));
    }

    for (const a of allocations) {
      if (a.academic_year !== y) continue;
      const p = paymentById[a.payment_id];
      if (!p || p.void) continue;
      const cls = previousRoster[S(p.student_id)]?.className || "Unknown";
      const row = ensureClass(cls);
      row.collected = R2(row.collected + N(a.amount));
    }
  }

  // Add carried Old Due to active classes for current year and calculate due.
  for (const cls of Object.keys(classAgg)) {
    const row = classAgg[cls];
    row.outstanding = Math.max(0, R2(row.assigned - row.collected));
  }

  let classRows = Object.values(classAgg).sort(
    (a: any, b: any) => gradeWeight(a.className) - gradeWeight(b.className)
  );

  // Inactive / passed-out receivables are intentionally NOT appended to the
  // normal class table. They are shown in a dedicated Old Due inactive table.
  const inactiveOldDueRows = Object.values(inactiveOldDueRowsMap).sort(
    (a: any, b: any) => gradeWeight(a.previousClass) - gradeWeight(b.previousClass) || String(a.status).localeCompare(String(b.status))
  );

  // -----------------------------------------------------------------------
  // 9. Optional class × fee-type data for the School Totals report only.
  //    This does not alter any other API calculation.
  // -----------------------------------------------------------------------
  const classFeeRows: any[] = [];
  const classNames = [...new Set(classRows.map((r: any) => r.className))];
  for (const cls of classNames) {
    const row = classRows.find((r: any) => r.className === cls);
    const isInactiveRow = !!row?.special;
    const byType: Record<string, any> = {};

    if (isInactiveRow) {
      // Kept for backward compatibility with any consumer that may still send
      // a special row. The normal classRows no longer contain inactive rows.
      byType.OLD_DUE = {
        code: "OLD_DUE",
        name: "Old Due",
        assigned: N(row.assigned),
        collected: N(row.collected),
        due: N(row.outstanding)
      };
    } else if (isCurrentYear) {
      // Normal current-year fee types.
      for (const code of Object.keys(feeNames)) {
        if (code === "OLD_DUE") continue;
        const key = schoolTotalsNameKey(cls || "?") + "|" + code;
        const assigned = R2(assignedByClassType[key] || 0);
        const collected = R2(collectedByClassType[key] || 0);
        if (assigned > 0.005 || collected > 0.005) {
          byType[code] = {
            code,
            name: feeNames[code],
            assigned,
            collected,
            due: Math.max(0, R2(assigned - collected))
          };
        }
      }

      // Add the active share of the carried Old Due for this class.
      let clsOld = 0;
      for (const sid of Object.keys(prevClosingByStudent)) {
        if (inactiveIds.has(sid)) continue;
        const stuCls = targetRoster[sid]?.className || previousRoster[sid]?.className || "";
        if (schoolTotalsNameKey(stuCls || "?") === schoolTotalsNameKey(cls || "?")) {
          clsOld = R2(clsOld + N(prevClosingByStudent[sid]));
        }
      }
      let clsOldCollected = 0;
      for (const a of allocations) {
        if (!isCurrentYear || a.academic_year !== y || S(a.fee_type_code) !== "OLD_DUE") continue;
        const p = paymentById[a.payment_id];
        if (!p || p.void) continue;
        const sid = S(p.student_id);
        if (!sid || inactiveIds.has(sid)) continue;
        const stuCls = targetRoster[sid]?.className || previousRoster[sid]?.className || "";
        if (schoolTotalsNameKey(stuCls || "?") === schoolTotalsNameKey(cls || "?")) {
          clsOldCollected = R2(clsOldCollected + N(a.amount));
        }
      }
      if (clsOld > 0.005 || clsOldCollected > 0.005) {
        byType.OLD_DUE = {
          code: "OLD_DUE",
          name: "Old Due",
          assigned: clsOld,
          collected: clsOldCollected,
          due: Math.max(0, R2(clsOld - clsOldCollected))
        };
      }
    } else {
      for (const code of Object.keys(feeNames)) {
        const assigned = R2(
          charges.filter((c: any) => c.academic_year === y && S(c.fee_type_code) === code && (previousRoster[S(c.student_id)]?.className || "Unknown") === cls)
            .reduce((sum: number, c: any) => sum + N(c.amount), 0)
        );
        const collected = R2(
          allocations.filter((a: any) => a.academic_year === y && S(a.fee_type_code) === code)
            .reduce((sum: number, a: any) => {
              const p = paymentById[a.payment_id];
              if (!p || p.void) return sum;
              return (previousRoster[S(p.student_id)]?.className || "Unknown") === cls ? sum + N(a.amount) : sum;
            }, 0)
        );
        if (assigned > 0.005 || collected > 0.005) {
          byType[code] = { code, name: feeNames[code], assigned, collected, due: Math.max(0, R2(assigned - collected)) };
        }
      }
    }

    const previousClassesForCurrentClass = isCurrentYear
      ? [...new Set(Object.keys(prevClosingByStudent)
          .filter(sid => !inactiveIds.has(sid))
          .filter(sid => schoolTotalsNameKey(targetRoster[sid]?.className || "Unknown") === schoolTotalsNameKey(cls || "Unknown"))
          .map(sid => previousRoster[sid]?.className || "Unknown"))]
      : [];

    classFeeRows.push({
      className: cls,
      previousClass: previousClassesForCurrentClass.length === 1 ? previousClassesForCurrentClass[0] : "Mixed",
      previousClasses: previousClassesForCurrentClass,
      special: isInactiveRow,
      feeRows: Object.values(byType).sort((a: any, b: any) => schoolTotalsFeeWeight(a) - schoolTotalsFeeWeight(b))
    });
  }

  // -----------------------------------------------------------------------
  // 10. School totals and explicit Old Due split for the School Totals report.
  // -----------------------------------------------------------------------
  const totalDueRows = feeRows
    .filter((r: any) => r.code !== "OLD_DUE")
    .map((r: any) => ({ ...r }));
  const totalCollectionRows = feeRows
    .filter((r: any) => r.code !== "OLD_DUE")
    .map((r: any) => ({ ...r }));

  if (isCurrentYear) {
    totalDueRows.unshift(
      { code: "OLD_DUE_ACTIVE", name: "Old Due · Active Students", assigned: activeOldDueAssigned, collected: activeOldDueCollected, due: Math.max(0, R2(activeOldDueAssigned - activeOldDueCollected)) },
      { code: "OLD_DUE_INACTIVE", name: "Old Due · Inactive / Left Students", assigned: inactiveOldDueAssigned, collected: inactiveOldDueCollected, due: Math.max(0, R2(inactiveOldDueAssigned - inactiveOldDueCollected)), special: true }
    );
    totalCollectionRows.unshift(
      { code: "OLD_DUE_ACTIVE", name: "Old Due · Active Students", assigned: activeOldDueAssigned, collected: activeOldDueCollected, due: Math.max(0, R2(activeOldDueAssigned - activeOldDueCollected)) },
      { code: "OLD_DUE_INACTIVE", name: "Old Due · Inactive / Left Students", assigned: inactiveOldDueAssigned, collected: inactiveOldDueCollected, due: Math.max(0, R2(inactiveOldDueAssigned - inactiveOldDueCollected)), special: true }
    );
  } else if (historicalOldDueAssigned > 0.005 || historicalOldDueCollected > 0.005) {
    totalDueRows.unshift({ code: "OLD_DUE", name: "Old Due", assigned: historicalOldDueAssigned, collected: historicalOldDueCollected, due: Math.max(0, R2(historicalOldDueAssigned - historicalOldDueCollected)), special: true });
    totalCollectionRows.unshift({ code: "OLD_DUE", name: "Old Due", assigned: historicalOldDueAssigned, collected: historicalOldDueCollected, due: Math.max(0, R2(historicalOldDueAssigned - historicalOldDueCollected)), special: true });
  }

  const assigned = R2(totalDueRows.reduce((sum, r) => sum + N(r.assigned), 0));
  const collected = R2(totalCollectionRows.reduce((sum, r) => sum + N(r.collected), 0));
  const outstanding = R2(totalDueRows.reduce((sum, r) => sum + N(r.due), 0));

  const activeOldDueReconciled = R2(
    isCurrentYear
      ? Object.keys(prevClosingByStudent).filter(sid => !inactiveIds.has(sid)).reduce((sum, sid) => sum + N(prevClosingByStudent[sid]), 0)
      : 0
  );
  const inactiveOldDueReconciled = R2(
    isCurrentYear
      ? Object.keys(prevClosingByStudent).filter(sid => inactiveIds.has(sid)).reduce((sum, sid) => sum + N(prevClosingByStudent[sid]), 0)
      : 0
  );
  const reconciliationDifference = R2(
    isCurrentYear
      ? previousYearClosingDue - R2(activeOldDueReconciled + inactiveOldDueReconciled)
      : 0
  );

  return {
    year: y,
    feeRows,
    classRows,
    classFeeRows,
    assigned,
    collected,
    outstanding,
    inactiveStudentCount,
    inactiveDue: R2(inactiveDue),
    previousYear: prevY,
    previousYearClosingDue,
    oldDueAssigned: R2(schoolOldDueAssigned),
    oldDueCollected: R2(schoolOldDueCollected),
    oldDueDue: R2(schoolOldDueDue),
    oldDueBreakdown: {
      active: {
        assigned: R2(activeOldDueAssigned),
        collected: R2(activeOldDueCollected),
        due: Math.max(0, R2(activeOldDueAssigned - activeOldDueCollected))
      },
      inactive: {
        assigned: R2(inactiveOldDueAssigned),
        collected: R2(inactiveOldDueCollected),
        due: Math.max(0, R2(inactiveOldDueAssigned - inactiveOldDueCollected))
      },
      total: {
        assigned: R2(schoolOldDueAssigned),
        collected: R2(schoolOldDueCollected),
        due: R2(schoolOldDueDue)
      }
    },
    inactiveOldDueRows,
    totalDueRows,
    totalCollectionRows,
    activeOldDueAssigned: R2(activeOldDueReconciled),
    inactiveOldDueAssigned: R2(inactiveOldDueReconciled),
    reconciliationDifference,
    reconciliationOk: Math.abs(reconciliationDifference) <= 0.01,
    byTypeTotal: collected,
    byClassTotal: R2(classRows.reduce((sum: number, r: any) => sum + N(r.collected), 0))
  };
}

async function feeTotals(year: string) {
  const y = S(year);

  const charges = await fetchAll(
    "fee_charges",
    "academic_year,amount",
    (q) => q.eq("academic_year", y)
  );
  const assigned = R2(charges.reduce((s, c) => s + N(c.amount), 0));

  // Collection belongs to the academic year of the allocation, not the
  // receipt year. This keeps split receipts and Old Due transfers correct.
  const allocs = await fetchAll(
    "fee_payment_allocations",
    "payment_id,academic_year,amount",
    (q) => q.eq("academic_year", y)
  );

  const pids = [...new Set(allocs.map((a: any) => a.payment_id).filter((id: any) => id != null))];
  const payments = pids.length
    ? await fetchAll("fee_payments", "id,void", (q) => q.in("id", pids))
    : [];

  const valid = new Set((payments || []).filter((p: any) => !p.void).map((p: any) => p.id));
  const collected = R2(
    allocs
      .filter((a: any) => valid.has(a.payment_id))
      .reduce((s, a) => s + N(a.amount), 0)
  );

  const out = await feeOutstanding(y, "ALL");
  return { year: y, assigned, collected, outstanding: out.total };
}
async function feeAddFeeType(payload: any) {
  const code = S(payload.code).toUpperCase().replace(/\s+/g, "_"), name = S(payload.name);
  if (!code || !name) throw new Error("Name and code required.");
  const { error } = await db.from("fee_types").insert({ code, name, kind: S(payload.kind) || "other", sort_order: N(payload.sort) || 25, active: true });
  if (error) throw new Error(String(error.message).includes("duplicate") ? "That code already exists." : error.message);
  _types = null; return { success: true, code };
}

async function feeSetSetting(key: string, value: string) {
  await db.from("fee_settings").upsert({ key, value: S(value) }, { onConflict: "key" });
  delete _set[key]; return { success: true };
}

async function feeSetPassword(newPw: string) {
  const pw = S(newPw);
  if (!pw) throw new Error("Password cannot be blank.");
  await db.from("fee_settings").upsert({ key: "ModulePasswordHash", value: await sha256(pw) }, { onConflict: "key" });
  return { success: true };
}

async function feeChangeStudentId(oldId: string, newId: string) {
  const { data, error } = await db.rpc("fee_change_student_id", { p_old: S(oldId), p_new: S(newId) });
  if (error) throw new Error(error.message);
  if (data && data.ok === false) throw new Error(S(data.error));
  return { success: true, studentId: S(newId) };
}

async function feeMigrationReport() {
  const mig = await migrationYear();
  const charges = await fetchAll("fee_charges", "student_id,academic_year,fee_type_code,amount");
  const stored: Record<string, number> = {};
  for (const c of charges) if (c.academic_year === mig && c.fee_type_code === "OLD_DUE") stored[c.student_id] = R2((stored[c.student_id] || 0) + N(c.amount));
  const nm = await nameMap(Object.keys(stored));
  const rows = Object.keys(stored).map((sid) => ({ studentId: sid, name: nm[sid]?.name || sid, storedOldDue: stored[sid], calculatedOldDue: stored[sid], difference: 0, status: "OK" }));
  return { migrationYear: mig, storedTotal: R2(rows.reduce((s, r) => s + r.storedOldDue, 0)), calculatedTotal: R2(rows.reduce((s, r) => s + r.storedOldDue, 0)), discrepancyTotal: 0, rows };
}

const HANDLERS: Record<string, (a: any[], who: any) => Promise<any>> = {
  feeVerifyPassword: (a) => feeVerifyPassword(S(a[0])),
  feeBootstrap: () => feeBootstrap(),
  feeGetClasses: (a) => feeGetClasses(S(a[0])),
  feeGetStudents: (a) => feeGetStudents(S(a[0]), S(a[1])),
  feeSearchStudents: (a) => feeSearchStudents(S(a[0])),
  feeGetStudentFinance: (a) => feeGetStudentFinance(S(a[0])),
  feeGetAccount: (a) => feeGetAccount(S(a[0]), S(a[1])),
  feePreviewPayment: (a) => feePreviewPayment(a[0]),
  feeRecordPayment: (a, w) => feeRecordPayment({ ...a[0], receivedBy: a[0]?.receivedBy || w?.name }),
  feeGetReceipt: (a) => feeGetReceipt(S(a[0])),
  feeVoidPayment: (a, w) => feeVoidPayment(S(a[0]), S(a[1]), w?.name),
  feeVoidAllocation: (a, w) => feeVoidAllocation(S(a[0]), S(a[2]), S(a[3]), w?.name),
  feeEditPayment: (a) => feeEditPayment(S(a[0]), a[1] || {}),
  feeGetStatement: (a) => feeGetStatement(S(a[0]), a[1] || null),
  feeGetFeeSheet: (a) => feeGetFeeSheet(S(a[0]), S(a[1])),
  feeSaveFeeSheet: (a, w) => feeSaveFeeSheet(S(a[0]), S(a[1]), a[2] || [], S(a[3]) || w?.name),
  feeGetStudentCharges: (a) => feeGetStudentCharges(S(a[0]), S(a[1])),
  feeSetStudentCharges: (a, w) => feeSetStudentCharges(S(a[0]), S(a[1]), a[2] || {}, a[3], S(a[4]) || w?.name),
  feeAssignStudentOldDue: (a, w) => feeAssignStudentOldDue(S(a[0]), S(a[1]) || w?.name),
  feeDailyCollection: (a) => feeDailyCollection(S(a[0]), S(a[1])),
  feeMonthlyCollection: (a) => feeMonthlyCollection(S(a[0])),
  feeCollectionByRange: (a) => feeCollectionByRange(S(a[0]), S(a[1]), S(a[2])),
  feeCollectionByType: (a) => feeCollectionByType(S(a[0])),
  feeCollectionByClass: (a) => feeCollectionByClass(S(a[0])),
  feeGetSchoolTotals: (a) => feeGetSchoolTotals(S(a[0]), S(a[1])),
  feeYearWiseCollection: () => feeYearWiseCollection(),
  feeOutstanding: (a) => feeOutstanding(S(a[0]), S(a[1]) || "ALL"),
  feeReceiptRegister: (a) => feeReceiptRegister(S(a[0]), S(a[1]), S(a[2])),
  feeLongPending: (a) => feeLongPending(S(a[0])),
  feeGetInactiveStudents: () => feeGetInactiveStudents(),
  feeTotals: (a) => feeTotals(S(a[0])),
  feeMigrationReport: () => feeMigrationReport(),
  feeAddFeeType: (a) => feeAddFeeType(a[0]),
  feeSetCurrentYear: (a) => feeSetSetting("CurrentYear", S(a[0])),
  feeSetMigrationYear: (a) => feeSetSetting("MigrationYear", S(a[0])),
  feeSetPassword: (a) => feeSetPassword(S(a[0])),
  feeChangeStudentId: (a) => feeChangeStudentId(S(a[0]), S(a[1])),
  feeGetFullAuditStatement: (a) => feeGetFullAuditStatement(S(a[0])),
  feeDuesCallList: (a) => feeDuesCallList(S(a[0]), S(a[1]), S(a[2])),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return errJson("POST only");
  let body: any;
  try { body = await req.json(); } catch { return errJson("Invalid JSON body"); }
  const fn = body.fn;
  const args = body.args || [];
  const h = HANDLERS[fn];
  if (!h) return errJson("Unknown function: " + fn);

  try {
    const token = (req.headers.get("x-session-token") || "").trim();
    const who = token ? (await db.rpc("whoami", { p_token: token })).data : null;
    if (!who) return errJson("Not signed in or session expired.");
    const perms = who.permissions || {};
    const allowed = who.role === "Management" || perms["Fee Management System"] || perms["Fee Ledger Database"] || perms["Student Management"];
    if (!allowed) return errJson("Not authorised for the Fee module.");
    const data = await h(args, who);
    return okJson(data);
  } catch (e) {
    return errJson(String((e as any)?.message || e));
  }
});