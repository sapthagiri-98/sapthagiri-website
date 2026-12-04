/* student-growth.js — Student Growth Passport.
   TEACHER: pick class -> area -> bulk-enter L1–L4 (+ optional observation) or mark Absent. "Absent" is never L1; an
   untouched cell stays "Not assessed". Save progress keeps partial work; history is never overwritten (the server appends).
   MANAGEMENT: overview with filters, support list, assignments, configuration, individual passports and annual reports.
   All authorisation is enforced by student-growth-api; nothing here ranks teachers. */
(function () {
  "use strict";
  var P = window.Portal; if (!P) return;
  var esc = P.esc, ROOT = null, ME = null, TAB = "work";
  var LV = ["L1", "L2", "L3", "L4"], LVN = { L1: "Not Yet Acquired", L2: "Learning", L3: "Competent", L4: "Mastered" };
  function $(id) { return document.getElementById(id); }
  function toast(m, ok) { var t = document.createElement("div"); t.className = "x-toast" + (ok === false ? " bad" : ""); t.textContent = m; document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3500); }
  function dlg(title, body, ok, cb) {
    var d = document.createElement("div"); d.className = "x-dlg";
    d.innerHTML = "<div><h3 style='margin:0 0 6px'>" + esc(title) + "</h3>" + body + "<div class='row'><button class='x-btn' data-x>" + (ok ? "Cancel" : "Close") + "</button>" + (ok ? "<button class='x-btn primary' data-ok>" + esc(ok) + "</button>" : "") + "</div></div>";
    document.body.appendChild(d);
    d.addEventListener("click", function (e) { if (e.target === d || (e.target.hasAttribute && e.target.hasAttribute("data-x"))) d.remove(); });
    if (ok) d.querySelector("[data-ok]").addEventListener("click", function () { Promise.resolve(cb(d)).then(function () { d.remove(); }).catch(function (e) { toast(e.message || String(e), false); }); });
  }
  function stat(l, v, c) { return "<div class='x-stat " + (c || "") + "'><b>" + (v == null ? "—" : esc(v)) + "</b><span>" + esc(l) + "</span></div>"; }
  function sel(id, opts, cur, ph) { return "<select id='" + id + "'>" + (ph ? "<option value=''>" + esc(ph) + "</option>" : "") + opts.map(function (o) { return "<option value='" + esc(o[0]) + "'" + (String(o[0]) === String(cur) ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>"; }

  // ---------- teacher / admin: assessment work ----------
  var G = null, DIRTY = {};       // G = sgClassTasks result; DIRTY[taskId] = {level|absent, observation}
  function workHome(el) {
    return P.api("sgMyWork", []).then(function (items) {
      if (!items.length) { el.innerHTML = "<div class='x-empty'>You have no open assessments right now. They appear here when an assessment window opens and you are the assigned assessor.</div>"; return; }
      el.innerHTML = "<p class='x-note'>Choose a class and area to assess. Pending counts show what is still to do in the open window.</p>" + items.map(function (i) {
        return "<div class='x-card'><div class='x-row'><div><b>Class " + esc(i.classCode) + " · " + esc(i.areaName) + "</b>" + i.cycles.map(function (c) { return "<div class='x-muted'>" + esc(c.label) + " — closes " + esc(c.closesOn) + " · " + c.done + " done, " + c.absent + " absent, <b>" + c.pending + " pending</b></div>"; }).join("") + "</div><button class='x-btn primary' data-c='" + esc(i.classCode) + "' data-a='" + esc(i.areaCode) + "'>" + (i.pending ? "Assess (" + i.pending + ")" : "Review") + "</button></div></div>";
      }).join("");
      el.querySelectorAll("[data-c]").forEach(function (b) { b.onclick = function () { openGrid(el, b.getAttribute("data-c"), b.getAttribute("data-a")); }; });
    });
  }
  function openGrid(el, cls, area, cycleId) {
    DIRTY = {};
    return P.api("sgClassTasks", [cls, area, cycleId || null]).then(function (g) { G = g; drawGrid(el); }).catch(function (e) { toast(e.message, false); });
  }
  function cellOf(s, c) { return s.cells[c.id] || null; }
  function drawGrid(el) {
    if (!G.cycle) { el.innerHTML = "<div class='x-empty'>" + esc(G.message || "No assessment window is open.") + "</div>"; return; }
    var n = Object.keys(DIRTY).length;
    var h = "<div class='x-bar'><button class='x-btn' id='gBack'>← Back</button><b>Class " + esc(G.classCode) + " · " + esc(G.areaCode) + "</b><span class='x-muted'>" + esc(G.cycle.label) + " · closes " + esc(G.cycle.closesOn) + (G.cycle.open ? "" : " · <b>closed</b>") + "</span></div>";
    h += "<p class='x-note'>Tap a level for each student. <b>A</b> = absent today (not a low level). Untouched cells stay “Not assessed”. Levels: " + LV.map(function (l) { return l + " " + LVN[l]; }).join(" · ") + ".</p>";
    h += "<div class='x-scroll'><table class='g-grid'><thead><tr><th class='g-name'>Student</th>" + G.competencies.map(function (c) { return "<th><a href='#' data-info='" + c.id + "'>" + esc(c.name) + "</a></th>"; }).join("") + "</tr></thead><tbody>";
    G.students.forEach(function (s) {
      h += "<tr><td class='g-name'>" + (s.roll ? esc(s.roll) + ". " : "") + esc(s.name) + "</td>";
      G.competencies.forEach(function (c) {
        var cell = cellOf(s, c); if (!cell) { h += "<td class='g-cur'>—</td>"; return; }
        var d = DIRTY[cell.taskId], lv = d ? d.level : (cell.level), ab = d ? d.absent : (cell.status === "ABSENT" && !cell.level);
        h += "<td><div class='g-lv'>" + LV.map(function (l) { return "<button class='" + l + (lv === l && !ab ? " on" : "") + (!d && cell.level === l ? " saved" : "") + "' data-t='" + cell.taskId + "' data-l='" + l + "'>" + l.slice(1) + "</button>"; }).join("") + "<button class='abs" + (ab ? " on" : "") + "' data-t='" + cell.taskId + "' data-l='A' title='Absent'>A</button></div><div class='g-cur'>" + (lv && !ab ? LVN[lv] : ab ? "Absent" : "Not assessed") + "</div></td>";
      });
      h += "</tr>";
    });
    h += "</tbody></table></div><div class='x-sticky'><span class='x-muted' id='gCount'>" + n + " change(s) not saved</span><span><button class='x-btn' id='gFill'>Set all untouched…</button> <button class='x-btn primary' id='gSave'" + (n ? "" : " disabled") + ">Save progress</button></span></div>";
    el.innerHTML = h;
    $("gBack").onclick = function () { if (Object.keys(DIRTY).length && !confirm("Discard unsaved changes?")) return; render(); };
    el.querySelectorAll("button[data-t]").forEach(function (b) { b.onclick = function () { var id = b.getAttribute("data-t"), l = b.getAttribute("data-l"); DIRTY[id] = l === "A" ? { absent: true } : { level: l }; drawGrid(el); }; });
    el.querySelectorAll("[data-info]").forEach(function (a) { a.onclick = function (e) { e.preventDefault(); var c = G.competencies.filter(function (x) { return String(x.id) === a.getAttribute("data-info"); })[0]; dlg(c.name, "<p>" + esc(c.objective || "") + "</p><p class='x-muted'><b>How to assess:</b> " + esc(c.instructions || "") + "</p><p class='x-muted'><b>Activity:</b> " + esc(c.activity || "") + "</p>" + (c.levels ? LV.map(function (l) { return "<div class='x-row'><b>" + l + "</b><span class='x-muted' style='flex:1;margin-left:10px'>" + esc(c.levels[l]) + "</span></div>"; }).join("") : ""), null); }; });
    $("gFill").onclick = function () { dlg("Set all untouched cells", "<label>Level</label>" + sel("fl", LV.map(function (l) { return [l, l + " " + LVN[l]]; }), "L3"), "Apply", function (d) { var l = d.querySelector("#fl").value; G.students.forEach(function (s) { G.competencies.forEach(function (c) { var cell = cellOf(s, c); if (cell && !cell.level && cell.status !== "ABSENT" && !DIRTY[cell.taskId]) DIRTY[cell.taskId] = { level: l }; }); }); drawGrid(el); }); };
    $("gSave").onclick = function () {
      var entries = Object.keys(DIRTY).map(function (id) { return Object.assign({ taskId: Number(id) }, DIRTY[id]); });
      $("gSave").disabled = true;
      P.api("sgSaveAssessments", [{ classCode: G.classCode, entries: entries }]).then(function (r) {
        var pend = 0; G.students.forEach(function (s) { G.competencies.forEach(function (c) { var cell = cellOf(s, c); if (cell && !cell.level && cell.status === "PENDING" && !DIRTY[cell.taskId]) pend++; }); });
        toast(r.message + (r.skipped.length ? " " + r.skipped.length + " skipped: " + r.skipped[0].reason : "") + " " + pend + " still pending."); return openGrid(el, G.classCode, G.areaCode, G.cycle.id);
      }).catch(function (e) { toast(e.message, false); $("gSave").disabled = false; });
    };
  }

  // ---------- management ----------
  function overview(el) {
    var F = { classCode: "", areaCode: "", teacherId: "" };
    function go() {
      el.innerHTML = "<div class='x-empty'>Loading…</div>";
      return P.api("sgOverview", [{ classCode: F.classCode, areaCode: F.areaCode, teacherId: F.teacherId }]).then(function (o) {
        var c = o.completionOverall, pr = o.progress;
        var h = "<div class='x-bar'>" + sel("fC", ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"].map(function (x) { return [x, "Class " + x]; }), F.classCode, "All classes") + sel("fA", [["TEL", "Telugu"], ["ENG", "English"], ["HIN", "Hindi"], ["MAT", "Mathematics"], ["SPK", "Spoken English"]], F.areaCode, "All areas") + "<button class='x-btn' id='fGo'>Apply</button></div>";
        h += "<p class='x-note'>" + esc(o.note) + "</p><div class='x-stats'>" + stat("Assessments done", c.pct == null ? null : c.pct + "%", "") + stat("Done / Absent / Pending", c.done + " / " + c.absent + " / " + c.pending) + stat("Students assessed", o.coverage.pct == null ? null : o.coverage.pct + "%") + stat("Improved", pr.improved, "ok") + stat("Unchanged", pr.same) + stat("Dropped (review)", pr.regressed, pr.regressed ? "warn" : "") + stat("Need more history", pr.notEnoughHistory) + stat("Need support", o.support.students, o.support.students ? "warn" : "") + "</div>";
        h += "<h3>By area</h3><div class='x-scroll'><table class='x-tbl'><thead><tr><th>Area</th><th>Assessed</th><th>L1</th><th>L2</th><th>L3</th><th>L4</th></tr></thead><tbody>" + o.areas.map(function (a) { return "<tr><td>" + esc(a.area) + "</td><td>" + a.assessed + "</td><td>" + a.distribution.L1 + "</td><td>" + a.distribution.L2 + "</td><td>" + a.distribution.L3 + "</td><td>" + a.distribution.L4 + "</td></tr>"; }).join("") + "</tbody></table></div>";
        h += "<h3>Completion by class</h3><div class='x-scroll'><table class='x-tbl'><thead><tr><th>Class</th><th>Done</th><th>Absent</th><th>Pending</th><th>%</th></tr></thead><tbody>" + o.completionByClass.map(function (r) { return "<tr><td>" + esc(r.classCode) + "</td><td>" + r.done + "</td><td>" + r.absent + "</td><td>" + r.pending + "</td><td>" + (r.pct == null ? "—" : r.pct + "%") + "</td></tr>"; }).join("") + "</tbody></table></div>";
        h += "<h3>Assessor completion <span class='x-muted'>(alphabetical, not a ranking)</span></h3><div class='x-scroll'><table class='x-tbl'><tbody>" + o.teachers.map(function (t) { return "<tr><td>" + esc(t.name) + "</td><td>" + t.done + " done, " + t.pending + " pending</td></tr>"; }).join("") + "</tbody></table></div>";
        el.innerHTML = h; $("fC").value = F.classCode; $("fA").value = F.areaCode;
        $("fGo").onclick = function () { F.classCode = $("fC").value; F.areaCode = $("fA").value; go(); };
      });
    }
    return go();
  }
  function support(el) {
    return P.api("sgSupportList", [{}]).then(function (rows) {
      el.innerHTML = "<p class='x-note'>Students flagged for review: a drop in level, a core competency still at L1, or no movement below L3 over three assessments. This is a prompt for support, not a judgement.</p>" + (rows.length ? rows.map(function (s) { return "<div class='x-card'><div class='x-row'><div><b>" + esc(s.name) + "</b> <span class='x-muted'>Class " + esc(s.classCode) + "</span><div class='x-muted'>" + s.items.map(function (i) { return esc(i.competency) + " (" + esc(i.reason || "") + ")"; }).join("; ") + "</div></div><button class='x-btn' data-u='" + esc(s.uuid) + "'>Passport</button></div></div>"; }).join("") : "<div class='x-empty'>No students flagged.</div>");
      el.querySelectorAll("[data-u]").forEach(function (b) { b.onclick = function () { passport(b.getAttribute("data-u")); }; });
    });
  }
  function passport(uuid) {
    P.api("sgStudentPassport", [uuid, ""]).then(function (p) {
      var T = { IMPROVED: "▲ improved", SAME: "= same", REGRESSED: "▼ dropped — for review", INSUFFICIENT: "needs another assessment" };
      var body = "<div class='x-muted'>Class " + esc(p.student.classCode) + " · " + esc(p.year) + "</div>" + p.competencies.map(function (c) { return "<div class='x-row'><div><b>" + esc(c.name) + "</b><div class='x-muted'>" + esc(c.area) + (c.assessor ? " · " + esc(c.assessor) : "") + "</div></div><div style='text-align:right'>" + (c.current ? "<b>" + c.current + "</b> " + esc(LVN[c.current]) + "<div class='x-muted'>" + (c.baseline ? "baseline " + c.baseline + " · " : "") + esc(T[c.trend] || "") + "</div>" : "<span class='x-badge'>" + ({ ABSENT: "Absent", PENDING: "Pending", NOT_ASSESSED: "Not assessed" }[c.taskStatus] || c.taskStatus) + "</span>") + "</div></div>"; }).join("");
      dlg(p.student.name, body, null);
    }).catch(function (e) { toast(e.message, false); });
  }
  function assignments(el) {
    return P.api("sgListAssignments", [""]).then(function (r) {
      var open = r.assignments.filter(function (a) { return a.open; });
      el.innerHTML = "<p class='x-note'>Assign who assesses each class and area. Changing an assignment ends the old one on the day before the new start; past results keep their original assessor.</p>" +
        "<div class='x-card'><h4>Set assignment</h4><div class='x-bar'>" + sel("aC", r.classes.map(function (c) { return [c, "Class " + c]; }), "", "Class") + sel("aA", r.areas.map(function (a) { return [a.code, a.name]; }), "", "All areas (single assessor)") + sel("aT", r.teachers.map(function (t) { return [t.id, t.name]; }), "", "Teacher") + "<input id='aF' type='date'><button class='x-btn primary' id='aGo'>Save</button></div><div class='x-muted'>Leave area empty to make one teacher the single assessor for every area of the class.</div></div>" +
        "<div class='x-scroll'><table class='x-tbl'><thead><tr><th>Class</th><th>Area</th><th>Assessor</th><th>From</th><th></th></tr></thead><tbody>" + open.map(function (a) { return "<tr><td>" + esc(a.class_code) + "</td><td>" + esc(a.area_code) + (a.competencyName ? " · " + esc(a.competencyName) : "") + "</td><td>" + esc(a.user_name) + "</td><td>" + esc(a.valid_from) + "</td><td><button class='x-btn' data-e='" + a.id + "'>End</button></td></tr>"; }).join("") + "</tbody></table></div>";
      $("aGo").onclick = function () { var c = $("aC").value, a = $("aA").value, t = $("aT").value, f = $("aF").value; if (!c || !t) { toast("Choose a class and a teacher.", false); return; } P.api(a ? "sgSetAssignment" : "sgSetSingleAssessor", [{ classCode: c, areaCode: a, userId: Number(t), validFrom: f || undefined }]).then(function () { toast("Saved."); assignments(el); }).catch(function (e) { toast(e.message, false); }); };
      el.querySelectorAll("[data-e]").forEach(function (b) { b.onclick = function () { if (confirm("End this assignment today?")) P.api("sgEndAssignment", [Number(b.getAttribute("data-e"))]).then(function () { assignments(el); }).catch(function (e) { toast(e.message, false); }); }; });
    });
  }
  function config(el) {
    return P.api("sgGetConfig", []).then(function (r) {
      var c = r.config;
      el.innerHTML = "<div class='x-card'><h4>Rollout and schedule</h4><p class='x-muted'>No assessment cycle is created before the rollout date, so past months are never back-filled with invented results.</p><div class='x-bar'><label>Rollout start <input id='cR' type='date' value='" + esc(c.rolloutStart) + "'></label><label>Year end <input id='cE' type='date' value='" + esc(c.yearEnd) + "'></label><label>Term ends (comma) <input id='cT' value='" + esc((c.termEnds || []).join(",")) + "'></label><label>Window days <input id='cW' type='number' style='width:70px' value='" + c.windowDays + "'></label><label>Rotation groups <input id='cG' type='number' style='width:70px' value='" + c.rotationGroups + "'></label></div><button class='x-btn primary' id='cS'>Save schedule</button></div>" +
        "<div class='x-card'><h4>Competency library</h4><p class='x-muted'>A starter library covering Telugu, English, Hindi, Mathematics and Spoken English for Nursery–Class 10. It is not official SCERT-aligned content; review and disable what does not fit.</p><button class='x-btn' id='cL'>Install starter library</button> <button class='x-btn' id='cGen'>Generate due assessment tasks</button></div>";
      $("cS").onclick = function () { P.api("sgSaveConfig", [Object.assign({}, c, { rolloutStart: $("cR").value, yearEnd: $("cE").value, termEnds: $("cT").value.split(",").map(function (x) { return x.trim(); }).filter(Boolean), windowDays: Number($("cW").value), rotationGroups: Number($("cG").value) })]).then(function () { toast("Saved."); }).catch(function (e) { toast(e.message, false); }); };
      $("cL").onclick = function () { P.api("sgSeedLibrary", []).then(function (x) { toast(x.seeded ? "Installed " + x.competencies + " competencies." : x.message); }).catch(function (e) { toast(e.message, false); }); };
      $("cGen").onclick = function () { P.api("sgGenerateTasks", []).then(function (x) { toast(x.note || ((x.tasksCreated || 0) + " new assessment task(s) created in " + ((x.cycles || []).length) + " window(s).")); }).catch(function (e) { toast(e.message, false); }); };
    });
  }
  function reports(el) {
    el.innerHTML = "<p class='x-note'>Annual Student Growth Report: 4 A4 pages per student, built only from recorded assessments. Management previews and downloads; nothing is ever sent to parents automatically.</p><div class='x-bar'>" + sel("rC", ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"].map(function (x) { return [x, "Class " + x]; }), "", "Class") + "<button class='x-btn' id='rPrev'>Preview first student</button><button class='x-btn primary' id='rZip'>Download class ZIP</button><button class='x-btn' id='rSum'>Class summary PDF</button></div><div id='rMsg' class='x-muted'></div>";
    function need() { if (!window.SGPdf) { toast("PDF generator not loaded.", false); return null; } var c = $("rC").value; if (!c) { toast("Choose a class.", false); return null; } return c; }
    function save(blob, name) { var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
    $("rPrev").onclick = function () { var c = need(); if (!c) return; P.api("sgReportData", [c, ""]).then(function (d) { if (!d.students.length) throw new Error("No active students in this class."); return window.SGPdf.studentPdf(d, d.students[0]); }).then(function (b) { var w = window.open(URL.createObjectURL(new Blob([b], { type: "application/pdf" }))); if (!w) toast("Allow pop-ups to preview.", false); }).catch(function (e) { toast(e.message, false); }); };
    $("rZip").onclick = function () { var c = need(); if (!c) return; $("rMsg").textContent = "Building…"; P.api("sgReportData", [c, ""]).then(function (d) { return window.SGPdf.classZip(d); }).then(function (r) { save(r.blob, "growth-reports-class-" + c + ".zip"); $("rMsg").textContent = r.count + " report(s) built."; return P.api("sgLogReports", [{ classCode: c, items: r.log }]); }).catch(function (e) { $("rMsg").textContent = ""; toast(e.message, false); }); };
    $("rSum").onclick = function () { var c = need(); if (!c) return; P.api("sgReportData", [c, ""]).then(function (d) { return window.SGPdf.classSummaryPdf(d); }).then(function (b) { save(new Blob([b], { type: "application/pdf" }), "class-summary-" + c + ".pdf"); }).catch(function (e) { toast(e.message, false); }); };
  }

  function render() {
    var tabs = ME.isAdmin ? [["work", "Assess"], ["overview", "Overview"], ["support", "Support list"], ["assign", "Assignments"], ["reports", "Annual reports"], ["config", "Setup"]] : [["work", "Assess"]];
    ROOT.innerHTML = "<h2>Student Growth Passport</h2><p class='x-note'>Telugu · English · Hindi · Mathematics · Spoken English. Levels: L1 Not Yet Acquired · L2 Learning · L3 Competent · L4 Mastered.</p>" + (tabs.length > 1 ? "<div class='x-tabs'>" + tabs.map(function (t) { return "<button class='x-tab" + (TAB === t[0] ? " on" : "") + "' data-t='" + t[0] + "'>" + t[1] + "</button>"; }).join("") + "</div>" : "") + "<div id='tab'></div>";
    ROOT.querySelectorAll("[data-t]").forEach(function (b) { b.onclick = function () { TAB = b.getAttribute("data-t"); render(); }; });
    var f = { work: workHome, overview: overview, support: support, assign: assignments, reports: reports, config: config }[TAB];
    Promise.resolve(f($("tab"))).catch(function (e) { $("tab").innerHTML = "<div class='x-empty'>" + esc(e.message || e) + "</div>"; });
  }
  function boot() { P.bootPage("growth"); ROOT = $("root"); P.api("sgWhoAmI", []).then(function (m) { ME = m; if (!m.isAdmin && !m.canAssess) { ROOT.innerHTML = "<h2>Student Growth Passport</h2><div class='x-empty'>You have no assessment responsibilities assigned. Please contact administration.</div>"; return; } render(); }).catch(function (e) { ROOT.innerHTML = "<div class='x-empty'>" + esc(e.message || e) + "</div>"; }); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
