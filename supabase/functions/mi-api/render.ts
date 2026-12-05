// =============================================================================
// render.ts — weekly report renderers (PDF via pdf-lib, PPTX via pptxgenjs). Free/open-source only.
// Works unchanged in Node (tests, GitHub Actions fallback) and — UNVERIFIED until deployed — in the Supabase
// Deno runtime, where the libraries load through `npm:` specifiers. If loading fails there, mi-api/index.ts
// keeps the run at ANALYSED and the Node fallback (scripts/mi-render.mjs) finishes it.
// Input is the `model` built by mi-service (aggregates only; no student-level financial or personal data).
// Fonts are PDF standard (WinAnsi) fonts, so text is sanitised to Latin-1 (e.g. ₹ -> "Rs").
// =============================================================================
import { LOGO_JPG_BASE64 } from "./logo.ts";

const isDeno = typeof (globalThis as any).Deno !== "undefined";
// Libraries load lazily. In Deno they come from `npm:` specifiers; Node callers (tests, GitHub Actions fallback) inject
// their already-imported modules with useLibs() because a bare specifier cannot be resolved from this folder.
let injected: Record<string, any> = {};
export const useLibs = (libs: Record<string, any>) => { injected = libs; };
const load = (name: string, ver: string) => injected[name] ? Promise.resolve(injected[name]) : import(/* @vite-ignore */ isDeno ? `npm:${name}@${ver}` : name);
const MAROON = "800000", INK = "1F2937", MUTED = "64748B", LIGHT = "F8FAFC";
const AREA_LABEL: Record<string, string> = { ATTENDANCE: "Attendance", HOMEWORK: "Homework", MARKS: "Marks", SYLLABUS: "Syllabus" };

const clean = (s: any) => String(s ?? "").replace(/₹/g, "Rs ").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, "...").replace(/→/g, "->").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
const fmtD = (iso: string) => { const [y, m, d] = String(iso).split("-"); return `${d}/${m}/${y}`; };
const money = (n: any) => "Rs " + Number(n || 0).toLocaleString("en-IN");
export const logoBytes = (): Uint8Array => { const bin = atob(LOGO_JPG_BASE64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };

// ------------------------------------------------------------------ model helpers (shared by PDF + PPTX)
const mv = (m: any, key: string, scope = "school", id = "") => (m.metrics || []).find((x: any) => x.key === key && x.scope === scope && x.scope_id === id)?.value ?? null;
const byClass = (m: any, key: string) => (m.metrics || []).filter((x: any) => x.key === key && x.scope === "class" && x.value != null);
const finds = (m: any, kind: string) => (m.findings || []).filter((f: any) => f.kind === kind);
export function sections(m: any) {
  const att = byClass(m, "attendance_pct"), marks = byClass(m, "marks_avg_pct"), syl = byClass(m, "syllabus_done_pct"), hw = byClass(m, "homework_coverage_pct");
  const feeOk = ["fee_collected_week", "fee_collected_year", "fee_outstanding"].some((k) => Number(mv(m, k) ?? 0) > 0), acts = m.actions?.counts || {};
  const resp = m.responsibilities || [];
  return { att, marks, syl, hw, feeOk, acts, resp, sg: m.growth };
}

// ------------------------------------------------------------------ PDF
export async function renderPdf(m: any): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await load("pdf-lib", "1.17.1");
  const doc = await PDFDocument.create();
  doc.setTitle(`Weekly Management Report ${m.week.start}`); doc.setAuthor("Sapthagiri Digital School"); doc.setCreationDate(new Date(m.generatedAt || Date.now()));
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedJpg(logoBytes());
  const W = 595.28, H = 841.89, MX = 44, TOP = H - 70, BOT = 54, col = (h: string) => rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
  let page: any, y = 0, pageNo = 0; const pages: any[] = [];
  const newPage = () => {
    page = doc.addPage([W, H]); pages.push(page); pageNo++; y = TOP;
    page.drawRectangle({ x: 0, y: H - 34, width: W, height: 34, color: col(MAROON) });
    page.drawImage(logo, { x: MX, y: H - 29, width: 24, height: 24 });
    page.drawText("Sapthagiri Digital School", { x: MX + 32, y: H - 22, size: 11, font: bold, color: rgb(1, 1, 1) });
    page.drawText(clean(`Weekly Management Report  ${fmtD(m.week.start)} - ${fmtD(m.week.end)}`), { x: W - MX - 210, y: H - 22, size: 9, font, color: rgb(1, 1, 1) });
  };
  const need = (h: number) => { if (y - h < BOT) newPage(); };
  const wrap = (t: string, size: number, f: any, width: number) => {
    const out: string[] = []; for (const para of clean(t).split("\n")) { let line = ""; for (const w of para.split(/\s+/)) { const tryL = line ? line + " " + w : w; if (f.widthOfTextAtSize(tryL, size) > width && line) { out.push(line); line = w; } else line = tryL; } out.push(line); } return out;
  };
  const text = (t: string, o: { size?: number; bold?: boolean; color?: string; indent?: number; gap?: number } = {}) => {
    const size = o.size || 10, f = o.bold ? bold : font, lines = wrap(t, size, f, W - 2 * MX - (o.indent || 0));
    for (const l of lines) { need(size + 4); page.drawText(l, { x: MX + (o.indent || 0), y: y - size, size, font: f, color: col(o.color || INK) }); y -= size + 4; }
    y -= o.gap ?? 2;
  };
  const h1 = (n: number, t: string) => { need(40); y -= 6; page.drawRectangle({ x: MX, y: y - 18, width: 4, height: 18, color: col(MAROON) }); page.drawText(clean(`${n}. ${t}`), { x: MX + 10, y: y - 14, size: 13, font: bold, color: col(MAROON) }); y -= 28; };
  const none = (why: string) => text(why, { color: MUTED, size: 9 });
  const table = (head: string[], rows: string[][], widths: number[]) => {
    if (!rows.length) return; need(22); const total = W - 2 * MX; const ws = widths.map((w) => (w / widths.reduce((a, b) => a + b, 0)) * total);
    const draw = (cells: string[], hd: boolean) => { const size = 8.5, f = hd ? bold : font; const ls = cells.map((c, i) => wrap(c, size, f, ws[i] - 6)); const h = Math.max(...ls.map((l) => l.length)) * (size + 3) + 5; need(h + 2); if (hd) page.drawRectangle({ x: MX, y: y - h, width: total, height: h, color: col("F1F5F9") }); let x = MX; ls.forEach((l, i) => { l.forEach((ln, k) => page.drawText(ln, { x: x + 3, y: y - 10 - k * (size + 3), size, font: f, color: col(INK) })); x += ws[i]; }); page.drawLine({ start: { x: MX, y: y - h }, end: { x: MX + total, y: y - h }, thickness: 0.4, color: col("E2E8F0") }); y -= h; };
    draw(head, true); rows.forEach((r) => draw(r, false)); y -= 6;
  };
  const bars = (items: { label: string; value: number }[], max = 100) => {
    if (!items.length) return; const bw = 300; for (const it of items) { need(14); page.drawText(clean(it.label), { x: MX, y: y - 9, size: 8.5, font, color: col(INK) }); page.drawRectangle({ x: MX + 70, y: y - 10, width: bw, height: 9, color: col("EEF2F7") }); page.drawRectangle({ x: MX + 70, y: y - 10, width: Math.max(1, (Math.min(it.value, max) / max) * bw), height: 9, color: col(MAROON) }); page.drawText(`${it.value}%`, { x: MX + 78 + bw, y: y - 9, size: 8.5, font: bold, color: col(INK) }); y -= 14; } y -= 6;
  };
  const S = sections(m);

  // cover block
  newPage();
  page.drawImage(logo, { x: MX, y: y - 56, width: 56, height: 56 });
  page.drawText("Weekly Management Intelligence Report", { x: MX + 70, y: y - 22, size: 18, font: bold, color: col(MAROON) });
  page.drawText(clean(`Week ${fmtD(m.week.start)} to ${fmtD(m.week.end)} (Mon-Sat, IST)  |  Academic year ${m.year}`), { x: MX + 70, y: y - 40, size: 10, font, color: col(MUTED) });
  y -= 78;
  text("Facts are taken from the portal's records. Items a teacher has not verified are shown as UNVERIFIED (not as incomplete). Data-quality warnings are listed separately from operational findings. Suggestions are rule-based prompts, not conclusions.", { size: 8.5, color: MUTED, gap: 8 });

  h1(1, "Executive summary");
  const sev = (m.findings || []).filter((f: any) => f.kind === "FACT" && (f.severity === "HIGH" || f.severity === "CRITICAL"));
  const att = mv(m, "attendance_pct"); text(`School attendance this week: ${att == null ? "no data" : att + "%"}${mv(m, "attendance_pct_prev_week") != null ? ` (previous week ${mv(m, "attendance_pct_prev_week")}%)` : ""}. Expected attendance sessions marked: ${mv(m, "attendance_sessions_marked") ?? "n/a"}${mv(m, "attendance_sessions_marked") != null ? "%" : ""}. Weekly verification submitted: ${mv(m, "verification_rate") ?? "n/a"}${mv(m, "verification_rate") != null ? "%" : ""}.`);
  if (sev.length) { text("Needs attention:", { bold: true }); sev.slice(0, 8).forEach((f: any) => text("- " + f.title, { indent: 8 })); } else text("No high-severity facts this week.");

  h1(2, "Academic performance");
  if (S.marks.length) { bars(S.marks.map((x: any) => ({ label: classLabel(x.scope_id), value: x.value }))); text("Year-to-date average of scored, non-absent marks. The portal records no marks deadline, so nothing is reported as overdue.", { size: 8.5, color: MUTED }); } else none("No exam marks on record.");
  if (mv(m, "marks_declining_students")) text(`${mv(m, "marks_declining_students")} student(s) dropped ${m.settings.marksDropPts}+ points between their last two exams (count only; names are in Examinations).`);

  h1(3, "Attendance intelligence");
  if (S.att.length) { table(["Class", "Attendance", "Present / marks", "Band"], S.att.map((x: any) => { const t = m.settings.thresholds; const b = x.value < t.critical ? "Critical" : x.value < t.high ? "High" : x.value < t.attention ? "Attention" : "OK"; return [classLabel(x.scope_id), x.value + "%", `${x.numerator} / ${x.denominator}`, b]; }), [2, 2, 3, 2]); text(`Thresholds: attention < ${m.settings.thresholds.attention}%, high < ${m.settings.thresholds.high}%, critical < ${m.settings.thresholds.critical}%. Holidays and Sundays excluded.`, { size: 8.5, color: MUTED }); } else none("No attendance records for this week.");
  const miss = (m.attendance?.missing || []); if (miss.length) text(`${miss.length} expected session(s) have no attendance record: ` + miss.slice(0, 10).map((x: any) => `${x.classCode} ${x.date.slice(5)} ${x.session}`).join("; ") + (miss.length > 10 ? " ..." : ""));

  h1(4, "Teacher responsibilities");
  if (S.resp.length) {
    const c = { v: 0, u: 0, f: 0 }; S.resp.forEach((r: any) => { if (r.verification === "CONFIRMED") c.v++; else if (r.verification === "UNVERIFIED") c.u++; else c.f++; });
    text(`Verified ${c.v} | UNVERIFIED ${c.u} | Reported missed / explained / flagged ${c.f}. Listed alphabetically; this is not a ranking.`);
    const flagged = S.resp.filter((r: any) => r.verification !== "CONFIRMED" && r.verification !== "UNVERIFIED");
    table(["Teacher", "Class", "Area", "Teacher says", "Note"], flagged.slice(0, 25).map((r: any) => [r.teacher, r.classCode, AREA_LABEL[r.area] || r.area, r.verification, r.note || ""]), [3, 1.4, 2, 2.2, 4]);
    const unv = S.resp.filter((r: any) => r.verification === "UNVERIFIED"); if (unv.length) text("UNVERIFIED (no confirmation received): " + [...new Set(unv.map((r: any) => r.teacher))].sort().join(", "), { size: 9 });
  } else none("No teacher responsibilities could be derived.");

  h1(5, "Fee intelligence");
  if (S.feeOk) { table(["Measure", "Value"], [["Collected this week", money(mv(m, "fee_collected_week"))], ["Collected this year", money(mv(m, "fee_collected_year"))], ["Outstanding (school total)", money(mv(m, "fee_outstanding"))], ["Students with dues", String(mv(m, "fee_students_with_dues"))], ["Voided receipts this week (excluded)", `${mv(m, "fee_void_week_count")} (${money(mv(m, "fee_void_week_amount"))})`], ["Payment-allocation mismatches", String(mv(m, "fee_allocation_mismatch"))]], [5, 3]); text("School-level totals only. No individual student financial details appear in this report. Unmatched UPI payments are not reported because no verified UPI integration exists.", { size: 8.5, color: MUTED }); } else none("Fee data was not available for this run.");

  h1(6, "Teaching and learning");
  if (S.syl.length) { text("Syllabus lessons completed", { bold: true }); bars(S.syl.map((x: any) => ({ label: classLabel(x.scope_id), value: x.value }))); }
  if (S.hw.length) { text("Homework recorded vs timetable", { bold: true }); bars(S.hw.map((x: any) => ({ label: classLabel(x.scope_id), value: x.value }))); }
  if (!S.syl.length && !S.hw.length) none("No syllabus or homework data.");

  h1(7, "Student growth (aggregate)");
  if (S.sg) text(`Assessment tasks generated: ${S.sg.tasks}. Completed ${S.sg.done}, absent ${S.sg.absent}, pending ${S.sg.pending} (${mv(m, "growth_assessment_completion")}% of tasks resolved). Aggregate only; no student is named. Completion shows whether assessments were recorded, not teaching quality.`); else none("Student Growth assessments have not started.");

  h1(8, "Administrative operations");
  const a = S.acts; text(`Actions: ${a.PENDING || 0} pending, ${a.IN_PROGRESS || 0} in progress, ${a.OVERDUE || 0} overdue, ${a.DEFERRED || 0} deferred, ${a.COMPLETED || 0} completed.`);
  const open = (m.actions?.carried || []); if (open.length) table(["Action", "Owner", "Priority", "Due", "Status"], open.slice(0, 20).map((x: any) => [x.description, x.owner_name || "-", x.priority, x.due_date || "-", x.effective || x.status]), [6, 2.2, 1.5, 1.8, 1.8]); else none("No outstanding actions.");

  h1(9, "Parent communication");
  if (m.fees && (m.fees.followupsWeek != null)) text(`Fee follow-up contacts logged this week: ${m.fees.followupsWeek}. Promises falling due: ${m.fees.pendingPromises}. (Other parent communication is not tracked in the portal.)`); else none("No fee follow-up data.");

  h1(10, "Data quality and exceptions");
  const dq = finds(m, "DATA_QUALITY"); if (dq.length) dq.forEach((f: any) => text(`- ${f.title}${f.detail ? " - " + f.detail : ""}`, { indent: 6, size: 9 })); else text("No data-quality warnings.");

  h1(11, "Monday decisions - review");
  const dec = m.decisions || []; if (dec.length) table(["Decision / action", "Owner", "Status", "Remarks"], dec.map((x: any) => [x.description, x.owner_name || "-", x.status, x.remarks || ""]), [6, 2.2, 1.8, 4]); else none("No decisions were recorded for this week's Monday meeting.");

  h1(12, "Suggested focus for next week (rule-based)");
  const sg = finds(m, "SUGGESTION"); if (sg.length) sg.forEach((f: any) => text("- " + f.title, { indent: 6 })); else text("No suggestions generated.");

  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}  |  Generated ${fmtD(String(m.generatedAt).slice(0, 10))}  |  Confidential - school management use`, { x: MX, y: 28, size: 7.5, font, color: col(MUTED) }));
  return await doc.save();
}

// ------------------------------------------------------------------ PPTX
export async function renderPptx(m: any): Promise<Uint8Array> {
  const mod: any = await load("pptxgenjs", "4.0.1"); const Pptx = mod.default || mod;
  const p = new Pptx(); p.layout = "LAYOUT_16x9"; p.title = `Weekly Management Report ${m.week.start}`; p.author = "Sapthagiri Digital School";
  const logo = "image/jpeg;base64," + LOGO_JPG_BASE64, S = sections(m);
  p.defineSlideMaster({ title: "SAPTHAGIRI", background: { color: "FFFFFF" }, objects: [{ rect: { x: 0, y: 0, w: 10, h: 0.55, fill: { color: MAROON } } }, { image: { x: 0.25, y: 0.07, w: 0.42, h: 0.42, data: logo } }, { text: { text: "Sapthagiri Digital School", options: { x: 0.8, y: 0.1, w: 4, h: 0.35, fontSize: 12, bold: true, color: "FFFFFF", fontFace: "Calibri" } } }, { text: { text: `Week ${fmtD(m.week.start)} - ${fmtD(m.week.end)}`, options: { x: 6.3, y: 0.1, w: 3.5, h: 0.35, fontSize: 10, color: "FFFFFF", align: "right", fontFace: "Calibri" } } }], slideNumber: { x: 9.3, y: 5.3, fontSize: 9, color: MUTED } });
  const slide = (title: string, sub = "") => { const s = p.addSlide({ masterName: "SAPTHAGIRI" }); s.addText(clean(title), { x: 0.5, y: 0.7, w: 9, h: 0.55, fontSize: 24, bold: true, color: MAROON, fontFace: "Calibri" }); if (sub) s.addText(clean(sub), { x: 0.5, y: 1.2, w: 9, h: 0.3, fontSize: 11, color: MUTED, fontFace: "Calibri" }); return s; };
  const bullets = (s: any, lines: string[], y = 1.6, size = 14) => s.addText(lines.slice(0, 7).map((t) => ({ text: clean(t), options: { bullet: true, breakLine: true } })), { x: 0.6, y, w: 8.8, h: 3.4, fontSize: size, color: INK, fontFace: "Calibri", valign: "top", paraSpaceAfter: 6 });
  const bar = (s: any, labels: string[], vals: number[], name: string, o: any = {}) => s.addChart(p.charts.BAR, [{ name, labels, values: vals }], { x: 0.5, y: 1.55, w: 9, h: 3.7, barDir: "col", chartColors: [MAROON], showValue: true, valAxisMaxVal: 100, valAxisMinVal: 0, catAxisLabelFontSize: 10, valAxisLabelFontSize: 10, dataLabelFontSize: 9, showLegend: false, ...o });
  const tile = (s: any, x: number, y: number, label: string, v: string, hot = false) => { s.addShape(p.ShapeType.roundRect, { x, y, w: 2.1, h: 1.1, fill: { color: hot ? "FEF2F2" : LIGHT }, line: { color: hot ? "FECACA" : "E2E8F0" }, rectRadius: 0.1 }); s.addText(clean(v), { x, y: y + 0.12, w: 2.1, h: 0.55, fontSize: 24, bold: true, align: "center", color: hot ? "B91C1C" : INK, fontFace: "Calibri" }); s.addText(clean(label), { x, y: y + 0.68, w: 2.1, h: 0.35, fontSize: 10, align: "center", color: MUTED, fontFace: "Calibri" }); };

  // 1 title
  { const s = p.addSlide(); s.background = { color: MAROON }; s.addImage({ data: logo, x: 0.6, y: 0.7, w: 1.2, h: 1.2 }); s.addText("Weekly Management\nIntelligence Report", { x: 0.6, y: 2.1, w: 8.8, h: 1.5, fontSize: 38, bold: true, color: "FFFFFF", fontFace: "Calibri" }); s.addText(clean(`Week ${fmtD(m.week.start)} - ${fmtD(m.week.end)}  |  Academic year ${m.year}`), { x: 0.6, y: 3.7, w: 8.8, h: 0.5, fontSize: 16, color: "F3E5E5", fontFace: "Calibri" }); s.addText("Sapthagiri Digital School", { x: 0.6, y: 4.6, w: 8.8, h: 0.4, fontSize: 14, color: "FFFFFF", fontFace: "Calibri" }); }
  // 2 executive summary
  { const s = slide("Executive summary", "What the records show this week"); const att = mv(m, "attendance_pct"), vr = mv(m, "verification_rate"), c = S.acts;
    tile(s, 0.5, 1.7, "School attendance", att == null ? "n/a" : att + "%"); tile(s, 2.8, 1.7, "Sessions marked", mv(m, "attendance_sessions_marked") == null ? "n/a" : mv(m, "attendance_sessions_marked") + "%"); tile(s, 5.1, 1.7, "Verification", vr == null ? "n/a" : vr + "%"); tile(s, 7.4, 1.7, "Overdue actions", String(c.OVERDUE || 0), (c.OVERDUE || 0) > 0);
    const top = (m.findings || []).filter((f: any) => f.kind === "FACT" && (f.severity === "HIGH" || f.severity === "CRITICAL")).map((f: any) => f.title); s.addText("Needs attention", { x: 0.6, y: 3.05, w: 8.8, h: 0.35, fontSize: 14, bold: true, color: MAROON }); bullets(s, top.length ? top : ["No high-severity facts this week."], 3.4, 12); }
  // 3 attendance by class (only with data)
  if (S.att.length) { const s = slide("Attendance by class", "Present marks / (present + absent), holidays and Sundays excluded"); bar(s, S.att.map((x: any) => classLabel(x.scope_id, true)), S.att.map((x: any) => x.value), "Attendance %"); }
  // 4 attendance exceptions
  { const miss = m.attendance?.missing || [], rep = mv(m, "repeated_absence_students"), late = mv(m, "attendance_marked_late"); const lines: string[] = [];
    (m.findings || []).filter((f: any) => f.rule_key === "att_band").forEach((f: any) => lines.push(f.title)); if (miss.length) lines.push(`${miss.length} expected session(s) not marked: ` + miss.slice(0, 4).map((x: any) => `${x.classCode} ${x.date.slice(5)} ${x.session}`).join("; ")); if (rep) lines.push(`${rep} student(s) absent ${m.settings.repeatedAbsenceDays}+ days (count only)`); if (late) lines.push(`${late} session(s) marked after the attendance date`);
    if (lines.length) { const s = slide("Attendance exceptions"); bullets(s, lines); } }
  // 5 marks
  if (S.marks.length) { const s = slide("Academic performance", "Year-to-date average of scored marks (no marks deadline exists, so nothing is called overdue)"); bar(s, S.marks.map((x: any) => classLabel(x.scope_id, true)), S.marks.map((x: any) => x.value), "Average %"); }
  // 6 syllabus
  if (S.syl.length) { const s = slide("Syllabus progress", "Lessons completed / lessons planned"); bar(s, S.syl.map((x: any) => classLabel(x.scope_id, true)), S.syl.map((x: any) => x.value), "Completed %"); }
  // 7 homework
  if (S.hw.length) { const s = slide("Homework coverage", "Homework recorded vs timetable subject-days"); bar(s, S.hw.map((x: any) => classLabel(x.scope_id, true)), S.hw.map((x: any) => x.value), "Coverage %"); }
  // 8 verification mix (doughnut) — only when there are responsibilities
  if (S.resp.length) { const c: Record<string, number> = {}; S.resp.forEach((r: any) => { c[r.verification] = (c[r.verification] || 0) + 1; }); const labels = Object.keys(c), vals = labels.map((k) => c[k]);
    const s = slide("Teacher verification", "UNVERIFIED means no confirmation was received - not that work was incomplete"); s.addChart(p.charts.DOUGHNUT, [{ name: "Responsibilities", labels, values: vals }], { x: 0.5, y: 1.6, w: 5, h: 3.6, showLegend: true, legendPos: "b", showPercent: false, showValue: true, chartColors: ["16A34A", "94A3B8", "DC2626", "F59E0B", "0EA5E9"], dataLabelFontSize: 11 });
    const flagged = S.resp.filter((r: any) => !["CONFIRMED", "UNVERIFIED"].includes(r.verification)).slice(0, 6).map((r: any) => `${r.teacher} - ${classLabel(r.classCode)} ${AREA_LABEL[r.area] || r.area}: ${r.verification}`); s.addText("Reported by teachers", { x: 5.7, y: 1.7, w: 4, h: 0.35, fontSize: 13, bold: true, color: MAROON }); s.addText(flagged.length ? flagged.map((t: string) => ({ text: clean(t), options: { bullet: true, breakLine: true } })) : [{ text: "No missed items or issues reported.", options: {} }], { x: 5.7, y: 2.1, w: 4, h: 3, fontSize: 11, color: INK, valign: "top" }); }
  // 9 fees
  if (S.feeOk) { const s = slide("Fee overview", "School-level totals; voided receipts are excluded from collections"); tile(s, 0.5, 1.7, "Collected this week", money(mv(m, "fee_collected_week"))); tile(s, 2.8, 1.7, "Collected this year", money(mv(m, "fee_collected_year"))); tile(s, 5.1, 1.7, "Outstanding", money(mv(m, "fee_outstanding"))); tile(s, 7.4, 1.7, "Voided this week", String(mv(m, "fee_void_week_count")), (mv(m, "fee_void_week_count") || 0) > 0);
    const l = [`${mv(m, "fee_students_with_dues")} students have dues`, `${m.fees?.followupsWeek ?? 0} fee follow-up contacts logged this week; ${m.fees?.pendingPromises ?? 0} promises falling due`]; if (mv(m, "fee_allocation_mismatch")) l.push(`${mv(m, "fee_allocation_mismatch")} payment allocation mismatch(es) - data-quality warning`); bullets(s, l, 3.2, 13); }
  // 10 student growth
  if (S.sg && S.sg.tasks) { const s = slide("Student growth - assessments", "Aggregate only; completion shows whether assessments were recorded"); s.addChart(p.charts.PIE, [{ name: "Tasks", labels: ["Done", "Absent", "Pending"], values: [S.sg.done, S.sg.absent, S.sg.pending] }], { x: 0.5, y: 1.6, w: 5, h: 3.6, showLegend: true, legendPos: "b", showValue: true, chartColors: ["16A34A", "94A3B8", "F59E0B"], dataLabelFontSize: 11 }); tile(s, 6.2, 2.0, "Tasks resolved", (mv(m, "growth_assessment_completion") ?? 0) + "%"); }
  // 11 actions
  { const c = S.acts, tot = (c.PENDING || 0) + (c.IN_PROGRESS || 0) + (c.OVERDUE || 0) + (c.DEFERRED || 0) + (c.COMPLETED || 0);
    if (tot) { const s = slide("Action tracker", "Outstanding actions carry into every report until closed"); s.addChart(p.charts.BAR, [{ name: "Actions", labels: ["Pending", "In progress", "Overdue", "Deferred", "Completed"], values: [c.PENDING || 0, c.IN_PROGRESS || 0, c.OVERDUE || 0, c.DEFERRED || 0, c.COMPLETED || 0] }], { x: 0.5, y: 1.55, w: 4.6, h: 3.6, barDir: "bar", chartColors: [MAROON], showValue: true, showLegend: false, catAxisLabelFontSize: 10 });
      s.addText((m.actions?.carried || []).slice(0, 6).map((x: any) => ({ text: clean(`${x.description} (${x.owner_name || "no owner"}, ${x.effective || x.status})`), options: { bullet: true, breakLine: true } })), { x: 5.3, y: 1.7, w: 4.3, h: 3.4, fontSize: 11, color: INK, valign: "top" }); } }
  // 12 decisions review
  { const dec = m.decisions || []; if (dec.length) { const s = slide("Monday decisions - review", "Decisions recorded in this week's Monday meeting and where they stand"); s.addTable([[{ text: "Decision", options: { bold: true, fill: { color: "F1F5F9" } } }, { text: "Owner", options: { bold: true, fill: { color: "F1F5F9" } } }, { text: "Status", options: { bold: true, fill: { color: "F1F5F9" } } }], ...dec.slice(0, 7).map((x: any) => [clean(x.description), clean(x.owner_name || "-"), clean(x.status)])], { x: 0.5, y: 1.6, w: 9, colW: [5.4, 2, 1.6], fontSize: 11, color: INK, border: { type: "solid", color: "E2E8F0", pt: 0.5 } }); } }
  // 13 data quality
  { const dq = finds(m, "DATA_QUALITY"); if (dq.length) { const s = slide("Data quality and exceptions", "Warnings about the records - not operational failures"); bullets(s, dq.map((f: any) => f.title), 1.6, 13); } }
  // 14 suggestions
  { const sg = finds(m, "SUGGESTION"); if (sg.length) { const s = slide("Suggested focus for next week", "Rule-based prompts for the Monday meeting"); bullets(s, sg.map((f: any) => f.title), 1.6, 14); } }
  // 15 method
  { const s = slide("How these numbers are made"); bullets(s, ["Every figure is stored as an immutable weekly snapshot with its formula, source table, period and scope.", "Week = Monday to Saturday (IST). Holidays and Sundays are excluded from attendance.", "Teacher confirmations are shown separately from system data; no confirmation = UNVERIFIED.", "No individual student fee details and no teacher rankings appear in this deck.", `Generated ${fmtD(String(m.generatedAt).slice(0, 10))}.`], 1.6, 13); }
  const out: any = await p.write({ outputType: "uint8array" });
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

export async function renderWeekly(model: any) { return { pdf: await renderPdf(model), pptx: await renderPptx(model) }; }

/** QA D-013: numeric classes read "Class 4" ("Cl 4" when short); named classes (Nursery, LKG, UKG) are shown as-is. */
export function classLabel(code: unknown, short = false): string { const c = String(code ?? ""); return /^\d+$/.test(c) ? (short ? "Cl " : "Class ") + c : c; }
