/* Student Growth Passport - annual A4 report generator (browser + Node). Needs PDFLib (pdf-lib) and JSZip.
   Pure client-side: no network, no third-party service. Management preview only - nothing here sends a report to parents.
   window.SGPdf = { studentPdf(data, student) -> Uint8Array, classZip(data) -> {blob,count,log}, classSummaryPdf(data) -> Uint8Array }
   Honest states: Assessed (L1-L4) / Absent / Not assessed / Insufficient evidence. Absent is never shown as L1. */
(function (root) {
  "use strict";
  var MAROON = "800000", INK = "222222", GREY = "666666", LINE = "CCCCCC";
  var AREAS = ["Telugu", "English", "Hindi", "Mathematics", "Spoken English"];
  var AREA_OF = { TEL: "Telugu", ENG: "English", HIN: "Hindi", MAT: "Mathematics", SPK: "Spoken English" };
  function aOf(c) { return AREA_OF[c.area] || c.area; }
  var LV = { L1: "Not Yet Acquired", L2: "Learning", L3: "Competent", L4: "Mastered" };
  var LVCOL = { L1: "C0392B", L2: "E67E22", L3: "2E86C1", L4: "1E8449" };
  var W = 595.28, H = 841.89, MX = 40;

  function lib() { var L = root.PDFLib || (typeof require === "function" ? require("pdf-lib") : null); if (!L) throw new Error("pdf-lib not loaded"); return L; }
  function zipLib() { var Z = root.JSZip || (typeof require === "function" ? require("jszip") : null); if (!Z) throw new Error("JSZip not loaded"); return Z; }
  // Standard PDF fonts are WinAnsi: keep Latin-1, replace the rest. (Telugu/Hindi glyphs cannot be embedded without a font file.)
  function clean(t) {
    return String(t == null ? "" : t).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/₹/g, "Rs ")
      .replace(/[^\x09\x0a\x20-\x7e\xa0-\xff]/g, "?");
  }
  function compState(c) {
    if (c.taskStatus === "ABSENT") return { key: "ABSENT", label: "Absent" };
    if (c.taskStatus === "ASSESSED" && c.current) return { key: c.current, label: c.current + " " + (LV[c.current] || "") };
    return { key: "NA", label: "Not assessed" };
  }
  function trendText(c) {
    if (c.taskStatus !== "ASSESSED" || !c.current) return "-";
    if (!c.baseline) return "Insufficient evidence";
    var a = +String(c.baseline).slice(1), b = +String(c.current).slice(1);
    if (!(a > 0) || !(b > 0)) return "Insufficient evidence";
    return b > a ? "Improved (" + c.baseline + " to " + c.current + ")" : b < a ? "Dropped - review (" + c.baseline + " to " + c.current + ")" : "Steady";
  }
  function summarise(st) {
    var out = {}, tot = { assessed: 0, absent: 0, na: 0, flagged: 0, all: 0 };
    AREAS.forEach(function (a) { out[a] = { assessed: 0, absent: 0, na: 0, flagged: 0, all: 0, levels: { L1: 0, L2: 0, L3: 0, L4: 0 } }; });
    (st.competencies || []).forEach(function (c) {
      var o = out[aOf(c)] || (out[aOf(c)] = { assessed: 0, absent: 0, na: 0, flagged: 0, all: 0, levels: { L1: 0, L2: 0, L3: 0, L4: 0 } }), s = compState(c);
      o.all++; tot.all++;
      if (s.key === "ABSENT") { o.absent++; tot.absent++; } else if (s.key === "NA") { o.na++; tot.na++; } else { o.assessed++; tot.assessed++; o.levels[s.key]++; }
      if (c.regressed) { o.flagged++; tot.flagged++; }
    });
    return { byArea: out, total: tot };
  }

  function Doc(PL, pdf, studentName, title) {
    var self = this; this.PL = PL; this.pdf = pdf; this.pageNo = 0; this.total = 4; this.title = title;
    this.rgb = function (h) { return PL.rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255); };
    this.init = async function () { self.font = await pdf.embedFont(PL.StandardFonts.Helvetica); self.bold = await pdf.embedFont(PL.StandardFonts.HelveticaBold); };
    this.page = function (sub) {
      var p = pdf.addPage([W, H]); self.p = p; self.pageNo++; self.y = H - 80;
      p.drawRectangle({ x: 0, y: H - 46, width: W, height: 46, color: self.rgb(MAROON) });
      p.drawText("Sapthagiri Digital School", { x: MX, y: H - 29, size: 15, font: self.bold, color: PL.rgb(1, 1, 1) });
      p.drawText(clean(title), { x: W - MX - self.bold.widthOfTextAtSize(clean(title), 10), y: H - 28, size: 10, font: self.bold, color: PL.rgb(1, 1, 1) });
      p.drawText(clean(sub), { x: MX, y: H - 66, size: 13, font: self.bold, color: self.rgb(MAROON) });
      self.y = H - 90;
      p.drawText(clean(studentName) + "  |  Page " + self.pageNo + " of " + self.total + "  |  Management preview - not sent to parents", { x: MX, y: 22, size: 7.5, font: self.font, color: self.rgb(GREY) });
    };
    this.txt = function (t, o) {
      o = o || {}; var size = o.size || 10, f = o.bold ? self.bold : self.font, width = (o.width || W - 2 * MX), x = MX + (o.x || 0);
      var words = clean(t).split(/\s+/), line = "", lines = [];
      words.forEach(function (w) { var tr = line ? line + " " + w : w; if (f.widthOfTextAtSize(tr, size) > width && line) { lines.push(line); line = w; } else line = tr; });
      lines.push(line);
      lines.forEach(function (l) { self.p.drawText(l, { x: x, y: self.y - size, size: size, font: f, color: self.rgb(o.color || INK) }); self.y -= size + 3; });
      self.y -= o.gap == null ? 3 : o.gap; return lines.length;
    };
    this.rule = function () { self.p.drawLine({ start: { x: MX, y: self.y }, end: { x: W - MX, y: self.y }, thickness: 0.6, color: self.rgb(LINE) }); self.y -= 8; };
    this.chip = function (x, y, label, colHex) {
      var w = self.bold.widthOfTextAtSize(clean(label), 8) + 12;
      self.p.drawRectangle({ x: x, y: y - 3, width: w, height: 13, color: self.rgb(colHex) });
      self.p.drawText(clean(label), { x: x + 6, y: y, size: 8, font: self.bold, color: PL.rgb(1, 1, 1) }); return w;
    };
    this.bar = function (x, y, w, parts) { // parts [{n,col}] proportional stacked bar; draws nothing when total is 0
      var t = parts.reduce(function (a, b) { return a + b.n; }, 0); if (!t) return; var cx = x;
      parts.forEach(function (q) { if (!q.n) return; var pw = w * q.n / t; self.p.drawRectangle({ x: cx, y: y, width: pw, height: 9, color: self.rgb(q.col) }); cx += pw; });
    };
  }

  // One area block: heading, distribution bar and a row per competency. Returns when y runs low -> caller paginates by area.
  function areaBlock(d, st, area, sum) {
    var comps = (st.competencies || []).filter(function (c) { return aOf(c) === area; }), a = sum.byArea[area];
    d.txt(area, { size: 12, bold: true, color: MAROON, gap: 2 });
    if (!comps.length) { d.txt("No competencies are configured for this area and class.", { color: GREY, gap: 8 }); return; }
    d.txt(a.assessed + " assessed  |  " + a.absent + " absent  |  " + a.na + " not assessed" + (a.flagged ? "  |  " + a.flagged + " dropped (flagged for review)" : ""), { size: 8.5, color: GREY, gap: 3 });
    d.bar(MX, d.y - 8, 300, [{ n: a.levels.L1, col: LVCOL.L1 }, { n: a.levels.L2, col: LVCOL.L2 }, { n: a.levels.L3, col: LVCOL.L3 }, { n: a.levels.L4, col: LVCOL.L4 }, { n: a.absent, col: "999999" }, { n: a.na, col: "DDDDDD" }]);
    d.y -= 16;
    var shown = 0;
    comps.forEach(function (c) {
      var s = compState(c), y0 = d.y, sup = c.support && c.support.flag ? c.support.reason : (typeof c.support === "string" ? c.support : "");
      if (d.y < 64) return;                                   // out of room: counted below, never silently dropped
      shown++;
      if (s.key === "NA" && !c.observation) {                 // compact row: nothing recorded yet
        d.txt(c.name + (c.isCore ? "" : " (extension)"), { size: 9, width: 330, gap: 0 });
        d.chip(W - MX - 120, y0 - 8, "Not assessed", "AAB7B8"); d.y -= 3; return;
      }
      d.txt(c.name + (c.isCore ? "" : " (extension)"), { size: 9.5, bold: true, width: 330, gap: 1 });
      d.chip(W - MX - 120, y0 - 9, s.label, s.key === "ABSENT" ? "7F8C8D" : s.key === "NA" ? "AAB7B8" : LVCOL[s.key]);
      if (s.key !== "NA") d.txt("Progress: " + trendText(c) + (c.assessor ? "   Assessed by: " + c.assessor : ""), { size: 8, color: GREY, gap: 1 });
      if (s.key === "ABSENT") d.txt("Student was absent on the assessment day; this is not a low score.", { size: 8, color: GREY, gap: 1 });
      if (c.observation) d.txt("Teacher observation: " + c.observation, { size: 8.5, gap: 1 });
      if (sup) d.txt("Review note: " + sup, { size: 8.5, color: GREY, gap: 1 });
      d.y -= 4;
    });
    if (shown < comps.length) d.txt("+ " + (comps.length - shown) + " more competenc" + (comps.length - shown === 1 ? "y" : "ies") + " not shown on this page; see the student passport in the portal.", { size: 8, color: "B9770E", gap: 2 });
    d.y -= 6;
  }

  async function build(data, st, PL) {
    var pdf = await PL.PDFDocument.create(), stu = st.student || {};
    pdf.setTitle("Student Growth Passport - " + clean(stu.name)); pdf.setAuthor("Sapthagiri Digital School"); pdf.setCreationDate(new Date());
    var d = new Doc(PL, pdf, stu.name || "", "Student Growth Passport " + (data.year || "")); await d.init();
    var sum = summarise(st);

    // ---- page 1: profile + overall growth
    d.page("Annual Growth Report");
    d.txt(stu.name || "Student", { size: 18, bold: true, gap: 4 });
    d.txt("Class: " + (stu.classCode || data.classCode || "") + (stu.roll ? "    Roll no: " + stu.roll : "") + (stu.studentId ? "    Student ID: " + stu.studentId : "") + "    Academic year: " + (data.year || ""), { size: 10, gap: 2 });
    d.txt("Class in-charge: " + (st.classIncharge || "-") + "    Report generated: " + (data.generatedOn || ""), { size: 9, color: GREY });
    d.rule();
    d.txt("Overall picture", { size: 12, bold: true, color: MAROON });
    var T = sum.total;
    d.txt(T.assessed + " of " + T.all + " competencies assessed this year; " + T.absent + " absent on assessment day; " + T.na + " not yet assessed.", { size: 10 });
    var cp = st.completion && typeof st.completion === "object" ? st.completion.pct : st.completion;
    if (cp != null && cp !== "" && isFinite(+cp)) d.txt("Assessment coverage: " + Math.round(+cp) + "% of planned assessments recorded (coverage describes record completeness, not the student's ability).", { size: 8.5, color: GREY });
    if (T.assessed < 3) d.txt("Insufficient evidence: fewer than 3 competencies have been assessed, so no overall conclusion is drawn.", { size: 10, bold: true, color: "B9770E" });
    d.y -= 4;
    AREAS.forEach(function (a) {
      var o = sum.byArea[a]; d.txt(a, { size: 10, bold: true, gap: 1 });
      if (!o.all) { d.txt("No competencies configured.", { size: 8.5, color: GREY, gap: 4 }); return; }
      d.bar(MX, d.y - 8, 260, [{ n: o.levels.L1, col: LVCOL.L1 }, { n: o.levels.L2, col: LVCOL.L2 }, { n: o.levels.L3, col: LVCOL.L3 }, { n: o.levels.L4, col: LVCOL.L4 }, { n: o.absent, col: "999999" }, { n: o.na, col: "DDDDDD" }]);
      d.p.drawText(o.assessed + " assessed, " + o.absent + " absent, " + o.na + " not assessed", { x: MX + 270, y: d.y - 8, size: 8, font: d.font, color: d.rgb(GREY) }); d.y -= 20;
    });
    d.rule();
    d.txt("How to read this report", { size: 10, bold: true, gap: 1 });
    ["L1 Not Yet Acquired, L2 Learning, L3 Competent, L4 Mastered describe skill level at the latest assessment.", "Absent: the student missed the assessment. This is never counted as L1.", "Not assessed: no assessment has been recorded yet.", "Insufficient evidence: not enough assessments to describe progress."].forEach(function (t) { d.txt("- " + t, { size: 8.5, color: GREY, gap: 1 }); });

    // ---- page 2: languages, page 3: Mathematics + Spoken English
    d.page("Languages: Telugu, English, Hindi"); ["Telugu", "English", "Hindi"].forEach(function (a) { areaBlock(d, st, a, sum); });
    d.page("Mathematics and Spoken English"); ["Mathematics", "Spoken English"].forEach(function (a) { areaBlock(d, st, a, sum); });

    // ---- page 4: learning journey + remarks
    d.page("Learning Journey and Remarks");
    d.txt("Baseline to latest, competency by competency", { size: 10, bold: true });
    var rows = (st.competencies || []).filter(function (c) { return c.taskStatus === "ASSESSED" && c.current; }).slice(0, 26);
    if (!rows.length) d.txt("Insufficient evidence: no assessed competencies yet, so no learning journey can be shown.", { size: 9.5, color: "B9770E" });
    rows.forEach(function (c) { if (d.y < 200) return; d.txt(aOf(c) + " - " + c.name + ":  " + (c.baseline || "no baseline") + "  >  " + c.current + "   (" + trendText(c) + ")", { size: 8.5, gap: 1 }); });
    var flagged = (st.competencies || []).filter(function (c) { return c.regressed; });
    if (flagged.length) { d.y -= 4; d.txt("Flagged for teacher review (a drop is a prompt to look closer, not a failure):", { size: 9, bold: true, gap: 1 }); flagged.slice(0, 6).forEach(function (c) { d.txt("- " + aOf(c) + ": " + c.name, { size: 8.5, gap: 1 }); }); }
    d.y = Math.min(d.y, 190); d.rule();
    var r = st.remarks || {};
    d.txt("Class teacher remarks", { size: 10, bold: true, gap: 1 }); d.txt(r.teacher || "No remark recorded.", { size: 9, color: r.teacher ? INK : GREY, gap: 6 });
    d.txt("Principal remarks", { size: 10, bold: true, gap: 1 }); d.txt(r.principal || "No remark recorded.", { size: 9, color: r.principal ? INK : GREY });
    return pdf;
  }

  async function studentPdf(data, st) { var PL = lib(), pdf = await build(data, st, PL); return pdf.save(); }

  async function sha256Hex(bytes) {
    var c = root.crypto && root.crypto.subtle ? root.crypto : (typeof require === "function" ? require("crypto").webcrypto : null);
    if (!c) return ""; var h = new Uint8Array(await c.subtle.digest("SHA-256", bytes)); return Array.prototype.map.call(h, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  function safeName(s) { return clean(s).replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "_") || "student"; }

  async function classZip(data) {
    var Z = zipLib(), zip = new Z(), log = [], seen = {};
    for (var i = 0; i < data.students.length; i++) {
      var st = data.students[i], bytes = await studentPdf(data, st), base = safeName((st.student.roll ? st.student.roll + "_" : "") + st.student.name), n = base;
      if (seen[n]) n = base + "_" + (++seen[base]); else seen[n] = 1;
      zip.file(n + ".pdf", bytes); log.push({ studentUuid: st.student.uuid, sha256: await sha256Hex(bytes) });
    }
    zip.file("class-summary.pdf", await classSummaryPdf(data));
    var blob = await zip.generateAsync({ type: root.Blob ? "blob" : "uint8array" });
    return { blob: blob, count: data.students.length, log: log };
  }

  // Class summary: per-area distribution across the class. Counts only; no ranking of students and none of teachers.
  async function classSummaryPdf(data) {
    var PL = lib(), pdf = await PL.PDFDocument.create(); pdf.setTitle("Class growth summary " + clean(data.classCode)); pdf.setAuthor("Sapthagiri Digital School");
    var d = new Doc(PL, pdf, "Class " + data.classCode, "Class Growth Summary " + (data.year || "")); await d.init(); d.total = 1;
    d.page("Class " + (data.classCode || "") + " - " + data.students.length + " students");
    d.txt("Counts show how many competency records sit at each state. Students are not ranked or compared.", { size: 9, color: GREY });
    AREAS.forEach(function (a) {
      var agg = { L1: 0, L2: 0, L3: 0, L4: 0, absent: 0, na: 0, flagged: 0 }, any = false;
      data.students.forEach(function (st) { var s = summarise(st).byArea[a]; if (s.all) any = true; ["L1", "L2", "L3", "L4"].forEach(function (k) { agg[k] += s.levels[k]; }); agg.absent += s.absent; agg.na += s.na; agg.flagged += s.flagged; });
      d.txt(a, { size: 11, bold: true, color: MAROON, gap: 1 });
      if (!any) { d.txt("No competencies configured for this area.", { size: 9, color: GREY }); return; }
      d.bar(MX, d.y - 8, 360, [{ n: agg.L1, col: LVCOL.L1 }, { n: agg.L2, col: LVCOL.L2 }, { n: agg.L3, col: LVCOL.L3 }, { n: agg.L4, col: LVCOL.L4 }, { n: agg.absent, col: "999999" }, { n: agg.na, col: "DDDDDD" }]); d.y -= 16;
      d.txt("L1 " + agg.L1 + "   L2 " + agg.L2 + "   L3 " + agg.L3 + "   L4 " + agg.L4 + "   Absent " + agg.absent + "   Not assessed " + agg.na + "   Flagged drops " + agg.flagged, { size: 8.5, gap: 6 });
    });
    d.txt("Students with a flagged drop (for teacher review):", { size: 10, bold: true, gap: 1 });
    var fl = data.students.filter(function (st) { return summarise(st).total.flagged > 0; }).map(function (st) { return st.student.name; });
    d.txt(fl.length ? fl.join(", ") : "None.", { size: 9 });
    return pdf.save();
  }

  var api = { studentPdf: studentPdf, classZip: classZip, classSummaryPdf: classSummaryPdf, _summarise: summarise, _compState: compState, _trendText: trendText, _clean: clean };
  root.SGPdf = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
