/* management-intelligence.js — Management-only weekly review. Every number comes from mi-api (metrics carry their formula
   and source table; click a number's row to see them). Facts, data-quality warnings and suggestions are shown separately.
   Nothing here is estimated; sections without data say so. */
(function () {
  "use strict";
  var P = window.Portal; if (!P) return;
  var esc = P.esc, ROOT = null, D = null, TAB = "overview", WEEK = "";
  function $(id) { return document.getElementById(id); }
  function toast(m, ok) { var t = document.createElement("div"); t.className = "x-toast" + (ok === false ? " bad" : ""); t.textContent = m; document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3500); }
  var money = function (n) { return "₹" + Number(n || 0).toLocaleString("en-IN"); };
  function dlg(title, body, ok, cb) {
    var d = document.createElement("div"); d.className = "x-dlg";
    d.innerHTML = "<div><h3 style='margin:0 0 6px'>" + esc(title) + "</h3>" + body + "<div class='row'><button class='x-btn' data-x>Cancel</button><button class='x-btn primary' data-ok>" + esc(ok) + "</button></div></div>";
    document.body.appendChild(d);
    d.addEventListener("click", function (e) { if (e.target === d || (e.target.hasAttribute && e.target.hasAttribute("data-x"))) d.remove(); });
    d.querySelector("[data-ok]").addEventListener("click", function () { Promise.resolve(cb(d)).then(function () { d.remove(); }).catch(function (e) { toast(e.message || String(e), false); }); });
  }
  function M(key, scope, id) { return (D.metrics || []).filter(function (m) { return m.key === key && (!scope || m.scope === scope) && (id == null || m.scope_id === id); }); }
  function one(key) { var m = M(key, "school", "")[0]; return m ? m.value : null; }
  function stat(label, v, cls, unit) { return "<div class='x-stat " + (cls || "") + "'><b>" + (v == null ? "—" : esc(v) + (unit || "")) + "</b><span>" + esc(label) + "</span></div>"; }
  function sev(s) { return { CRITICAL: "bad", HIGH: "bad", ATTENTION: "warn", INFO: "info" }[s] || ""; }
  function findingsOf(kind) { return (D.findings || []).filter(function (f) { return f.kind === kind; }); }
  function list(fs) { return fs.length ? fs.map(function (f) { return "<div class='x-row'><div><b>" + esc(f.title) + "</b>" + (f.detail ? "<div class='x-muted'>" + esc(f.detail) + "</div>" : "") + "</div><span class='x-badge " + sev(f.severity) + "'>" + esc(f.severity) + "</span></div>"; }).join("") : "<div class='x-muted'>Nothing to report.</div>"; }
  function noData(t) { return "<div class='x-empty'>" + esc(t) + "</div>"; }
  function classTable(rows, cols) {
    if (!rows.length) return noData("No data for this section this week.");
    return "<div class='x-scroll'><table class='x-tbl'><thead><tr>" + cols.map(function (c) { return "<th>" + esc(c[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" + rows.map(function (r) { return "<tr>" + cols.map(function (c) { return "<td>" + c[1](r) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
  }
  var pct = function (m) { return m.value == null ? "—" : m.value + "%"; };
  var band = function (v) { var t = D.thresholds; return v == null ? "" : v < t.critical ? "bad" : v < t.high ? "bad" : v < t.attention ? "warn" : "ok"; };

  var TABS = [["overview", "Overview"], ["academic", "Academic"], ["attendance", "Attendance"], ["teachers", "Teachers"], ["fees", "Fees"], ["teaching", "Teaching"], ["growth", "Growth"], ["quality", "Data quality"], ["actions", "Actions"], ["reports", "Reports"], ["settings", "Settings"]];
  function paint() {
    var h = "<h2>Management Intelligence</h2><p class='x-note'>Week " + esc(D.week.start) + " – " + esc(D.week.end) + " (Mon–Sat, IST). " + esc(D.note || "") + "</p>";
    h += "<div class='x-bar'><label>Week of <input type='date' id='wk' value='" + esc(D.week.start) + "'></label><button class='x-btn' id='wkgo'>Load</button></div>";
    h += "<div class='x-tabs'>" + TABS.map(function (t) { return "<button class='x-tab" + (TAB === t[0] ? " on" : "") + "' data-t='" + t[0] + "'>" + t[1] + "</button>"; }).join("") + "</div><div id='tab'></div>";
    ROOT.innerHTML = h;
    $("wkgo").onclick = function () { WEEK = $("wk").value; load(); };
    ROOT.querySelectorAll("[data-t]").forEach(function (b) { b.onclick = function () { TAB = b.getAttribute("data-t"); paint(); }; });
    var f = { overview: tOverview, academic: tAcademic, attendance: tAttendance, teachers: tTeachers, fees: tFees, teaching: tTeaching, growth: tGrowth, quality: tQuality, actions: tActions, reports: tReports, settings: tSettings }[TAB];
    Promise.resolve(f($("tab"))).catch(function (e) { $("tab").innerHTML = noData(e.message || String(e)); });
  }
  function tOverview(el) {
    var c = D.actions.counts, att = one("attendance_pct"), vr = one("verification_rate");
    el.innerHTML = "<div class='x-stats'>" + stat("School attendance", att, att == null ? "" : band(att), "%") + stat("Sessions marked", one("attendance_sessions_marked"), "", "%") + stat("Verification", vr, vr != null && vr < 100 ? "warn" : "ok", "%") +
      stat("Open actions", c.PENDING + c.IN_PROGRESS + c.OVERDUE) + stat("Overdue actions", c.OVERDUE, c.OVERDUE ? "hot" : "ok") + "</div>" +
      "<div class='x-card'><h4>Facts needing attention</h4>" + list(findingsOf("FACT").filter(function (f) { return f.severity !== "INFO"; })) + "</div>" +
      "<div class='x-card'><h4>Data-quality warnings <span class='x-badge dq'>not operational failures</span></h4>" + list(findingsOf("DATA_QUALITY")) + "</div>" +
      "<div class='x-card'><h4>Suggestions <span class='x-badge info'>rule-based</span></h4>" + list(findingsOf("SUGGESTION")) + "</div>";
  }
  function tAcademic(el) {
    var rows = M("marks_avg_pct", "class"); el.innerHTML = "<p class='x-note'>Marks are year-to-date averages. The portal has no marks deadline, so nothing is called overdue.</p>" +
      classTable(rows, [["Class", function (m) { return esc(m.scope_id); }], ["Average", function (m) { return pct(m); }], ["Marks", function (m) { return esc(m.numerator) + " / " + esc(m.denominator); }]]) +
      "<div class='x-stats'>" + stat("Marks entry complete", one("marks_entry_complete"), "", "%") + stat("Students with a drop", one("marks_declining_students")) + "</div><div class='x-card'><h4>Findings</h4>" + list((D.findings || []).filter(function (f) { return /^marks_/.test(f.rule_key); })) + "</div>";
  }
  function tAttendance(el) {
    var rows = M("attendance_pct", "class"); el.innerHTML = "<div class='x-stats'>" + stat("School", one("attendance_pct"), band(one("attendance_pct")), "%") + stat("Previous week", one("attendance_pct_prev_week"), "", "%") + stat("Sessions marked", one("attendance_sessions_marked"), "", "%") + stat("Marked late", one("attendance_marked_late")) + stat("Repeated absence", one("repeated_absence_students")) + "</div>" +
      "<p class='x-note'>Thresholds: attention below " + D.thresholds.attention + "%, high below " + D.thresholds.high + "%, critical below " + D.thresholds.critical + "% (editable in Settings). Holidays and Sundays are excluded.</p>" +
      classTable(rows, [["Class", function (m) { return esc(m.scope_id); }], ["Attendance", function (m) { return "<span class='x-badge " + band(m.value) + "'>" + pct(m) + "</span>"; }], ["Present / marks", function (m) { return esc(m.numerator) + " / " + esc(m.denominator); }]]) +
      "<div class='x-card'><h4>Findings</h4>" + list((D.findings || []).filter(function (f) { return /^att_/.test(f.rule_key) && f.kind !== "DATA_QUALITY"; })) + "</div>";
  }
  function tTeachers(el) {
    var rs = D.responsibilities || [];
    var counts = { VERIFIED: 0, UNVERIFIED: 0, FLAG: 0 }; rs.forEach(function (r) { if (r.verification === "CONFIRMED") counts.VERIFIED++; else if (r.verification === "UNVERIFIED") counts.UNVERIFIED++; else counts.FLAG++; });
    var DS = { RECORDED: "Records complete", INCOMPLETE: "Incomplete", MISSING: "Missing", NO_UPDATE: "No update", NOT_APPLICABLE: "n/a" };
    el.innerHTML = "<div class='x-stats'>" + stat("Verified", counts.VERIFIED, "ok") + stat("UNVERIFIED", counts.UNVERIFIED, counts.UNVERIFIED ? "warn" : "ok") + stat("Missed / flagged", counts.FLAG, counts.FLAG ? "hot" : "") + "</div>" +
      "<p class='x-note'>“Data shows” comes from the system; “Teacher says” is the teacher's own confirmation. Unverified is not the same as incomplete. Teachers are listed alphabetically, not ranked.</p>" +
      classTable(rs, [["Teacher", function (r) { return esc(r.teacher); }], ["Class", function (r) { return esc(r.classCode); }], ["Area", function (r) { return esc(r.area); }], ["Data shows", function (r) { return esc(DS[r.data.state] || r.data.state) + "<div class='x-muted'>" + esc(r.data.detail) + "</div>"; }], ["Teacher says", function (r) { return "<span class='x-badge " + ({ CONFIRMED: "ok", UNVERIFIED: "", MISSED: "bad", ISSUE: "warn", EXPLAINED: "info" }[r.verification] || "") + "'>" + esc(r.verification) + "</span>" + (r.note ? "<div class='x-muted'>" + esc(r.note) + "</div>" : ""); }]]);
  }
  function tFees(el) {
    if (one("fee_collected_week") == null) { el.innerHTML = noData("Fee data is not available in this run. Nothing is estimated."); return; }
    el.innerHTML = "<p class='x-note'>School-level totals only. Student-level fee details stay in Fee Management and Fee Follow-up. UPI-unmatched is not shown because no verified UPI table is integrated.</p><div class='x-stats'>" + stat("Collected this week", money(one("fee_collected_week")), "ok") + stat("Collected this year", money(one("fee_collected_year"))) + stat("Outstanding", money(one("fee_outstanding")), "warn") + stat("Students with dues", one("fee_students_with_dues")) +
      stat("Voided this week", one("fee_void_week_count"), "", " receipts") + stat("Void amount (excluded)", money(one("fee_void_week_amount"))) + stat("Follow-ups logged", one("fee_followups_week")) + stat("Allocation mismatches", one("fee_allocation_mismatch"), one("fee_allocation_mismatch") ? "warn" : "ok") + "</div><div class='x-card'><h4>Findings</h4>" + list((D.findings || []).filter(function (f) { return /^fee_/.test(f.rule_key); })) + "</div>";
  }
  function tTeaching(el) {
    el.innerHTML = "<h3>Syllabus completion</h3>" + classTable(M("syllabus_done_pct", "class"), [["Class", function (m) { return esc(m.scope_id); }], ["Lessons done", function (m) { return pct(m); }], ["Count", function (m) { return esc(m.numerator) + " / " + esc(m.denominator); }]]) +
      "<h3>Homework coverage vs timetable</h3>" + classTable(M("homework_coverage_pct", "class"), [["Class", function (m) { return esc(m.scope_id); }], ["Coverage", function (m) { return pct(m); }], ["Slots", function (m) { return esc(m.numerator) + " / " + esc(m.denominator); }]]);
  }
  function tGrowth(el) {
    if (!D.sg) { el.innerHTML = noData("No Student Growth assessments have been generated yet. Open Student Growth to set up the rollout."); return; }
    el.innerHTML = "<p class='x-note'>Aggregate only. Individual student levels are in Student Growth.</p><div class='x-stats'>" + stat("Assessment completion", one("growth_assessment_completion"), "", "%") + stat("Done", D.sg.done) + stat("Absent", D.sg.absent) + stat("Pending", D.sg.pending) + "</div>";
  }
  function tQuality(el) { el.innerHTML = "<div class='x-card'><h4>Data-quality warnings</h4>" + list(findingsOf("DATA_QUALITY")) + "</div>" + (D.unmatchedTeachers.length ? "<div class='x-card'><h4>Timetable names not linked to a user</h4>" + D.unmatchedTeachers.map(function (u) { return "<div class='x-row'>" + esc(u.name) + "<span class='x-muted'>" + u.slots + " slots</span></div>"; }).join("") + "<div class='x-muted'>Link them with a teacher alias to include them in verification. They are never guessed.</div></div>" : ""); }
  function tActions(el) {
    return P.api("miActions", ["ALL"]).then(function (r) {
      el.innerHTML = "<div class='x-bar'><button class='x-btn primary' id='newA'>+ New action</button><span class='x-muted'>Open: " + (r.summary.PENDING + r.summary.IN_PROGRESS) + " · Overdue: " + r.summary.OVERDUE + " · Deferred: " + r.summary.DEFERRED + " · Done: " + r.summary.COMPLETED + "</span></div>" +
        (r.actions.length ? r.actions.map(function (a) { return "<div class='x-card'><div class='x-row'><div><b>" + esc(a.description) + "</b><div class='x-muted'>Owner: " + esc(a.owner_name || "—") + " · " + esc(a.priority) + " · Due " + esc(a.due_date || "—") + (a.meeting_week ? " · Decided week of " + esc(a.meeting_week) : "") + (a.remarks ? "<br>" + esc(a.remarks) : "") + "</div></div><span class='x-badge " + ({ OVERDUE: "bad", COMPLETED: "ok", DEFERRED: "", IN_PROGRESS: "info", PENDING: "warn" }[a.effective] || "") + "'>" + esc(a.effective) + "</span></div><div class='x-bar'>" + ["IN_PROGRESS", "COMPLETED", "DEFERRED"].filter(function (s) { return s !== a.status; }).map(function (s) { return "<button class='x-btn' data-id='" + a.id + "' data-s='" + s + "'>" + s.replace("_", " ").toLowerCase() + "</button>"; }).join("") + "<button class='x-btn' data-h='" + a.id + "'>history</button></div></div>"; }).join("") : noData("No actions yet."));
      $("newA").onclick = function () {
        dlg("New action", "<label>What needs to happen</label><textarea id='aD' rows='3' maxlength='500'></textarea><label>Owner user id (optional)</label><input id='aO' type='number'><label>Priority</label><select id='aP'><option>MEDIUM</option><option>HIGH</option><option>URGENT</option><option>LOW</option></select><label>Due date</label><input id='aU' type='date'><label>Decided in the Monday meeting of week</label><input id='aW' type='date' value='" + esc(D.week.start) + "'>", "Save", function (d) { return P.api("miSaveAction", [{ description: d.querySelector("#aD").value, ownerUserId: d.querySelector("#aO").value || null, priority: d.querySelector("#aP").value, dueDate: d.querySelector("#aU").value || null, meetingWeek: d.querySelector("#aW").value || null }]).then(function () { toast("Saved."); tActions(el); }); });
      };
      el.querySelectorAll("button[data-s]").forEach(function (b) { b.onclick = function () { var s = b.getAttribute("data-s"), id = b.getAttribute("data-id"); dlg("Set " + s.toLowerCase().replace("_", " "), "<label>Remark" + (s === "IN_PROGRESS" ? "" : " (required)") + "</label><textarea id='aR' rows='2' maxlength='500'></textarea>", "Save", function (d) { return P.api("miSetActionStatus", [Number(id), s, d.querySelector("#aR").value]).then(function () { toast("Updated."); tActions(el); }); }); }; });
      el.querySelectorAll("button[data-h]").forEach(function (b) { b.onclick = function () { P.api("miActionHistory", [Number(b.getAttribute("data-h"))]).then(function (h) { dlg("Status history", h.map(function (x) { return "<div class='x-row'><span>" + esc(x.from_status || "—") + " → <b>" + esc(x.to_status) + "</b><div class='x-muted'>" + esc(x.changed_by) + " · " + esc(String(x.changed_at).slice(0, 16).replace("T", " ")) + (x.remark ? " · " + esc(x.remark) : "") + "</div></span></div>"; }).join(""), "Close", function () {}); }); }; });
    });
  }
  function tReports(el) {
    return P.api("miListReports", []).then(function (r) {
      el.innerHTML = "<div class='x-bar'><button class='x-btn primary' id='runW'>Generate report for the selected week</button></div><p class='x-note'>The system generates the report automatically on Saturday at 10:00 PM IST. Use the button only for a catch-up. A week that already succeeded is never regenerated.</p>" +
        "<h3>Reports</h3>" + (r.reports.length ? "<div class='x-scroll'><table class='x-tbl'><thead><tr><th>Week</th><th>Type</th><th>Size</th><th></th></tr></thead><tbody>" + r.reports.map(function (x) { return "<tr><td>" + esc(x.week_start) + "</td><td>" + esc(x.kind) + "</td><td>" + Math.round((x.size_bytes || 0) / 1024) + " KB</td><td>" + (x.url ? "<a class='x-btn' href='" + esc(x.url) + "' target='_blank' rel='noopener'>Open</a>" : "") + "</td></tr>"; }).join("") + "</tbody></table></div>" : noData("No reports yet.")) +
        "<h3>Runs</h3>" + classTable(r.runs, [["Week", function (x) { return esc(x.week_start); }], ["Status", function (x) { return "<span class='x-badge " + ({ SUCCESS: "ok", FAILED: "bad" }[x.status] || "warn") + "'>" + esc(x.status) + "</span>"; }], ["Tries", function (x) { return esc(x.attempts); }], ["How", function (x) { return esc(x.trigger); }], ["Note", function (x) { return esc(x.error || x.stage_note || ""); }]]);
      $("runW").onclick = function () { $("runW").disabled = true; P.api("miRunWeek", [{ weekStart: D.week.start }]).then(function (x) { toast(x.skipped ? x.reason : "Run: " + x.status, !x.error); tReports(el); }).catch(function (e) { toast(e.message, false); $("runW").disabled = false; }); };
    });
  }
  function tSettings(el) {
    return P.api("miGetSettings", []).then(function (r) {
      var s = r.settings, t = s.thresholds;
      el.innerHTML = "<div class='x-card'><h4>Thresholds and rules</h4><div class='x-bar'><label>Attention below <input id='sA' type='number' value='" + t.attention + "' style='width:70px'>%</label><label>High below <input id='sH' type='number' value='" + t.high + "' style='width:70px'>%</label><label>Critical below <input id='sC' type='number' value='" + t.critical + "' style='width:70px'>%</label></div>" +
        "<div class='x-bar'><label>Repeated absence days <input id='sR' type='number' value='" + s.repeatedAbsenceDays + "' style='width:70px'></label><label>Attendance drop pts <input id='sD' type='number' value='" + s.attendanceDropPts + "' style='width:70px'></label><label>Marks drop pts <input id='sM' type='number' value='" + s.marksDropPts + "' style='width:70px'></label><label>Homework coverage % <input id='sW' type='number' value='" + s.homeworkCoveragePct + "' style='width:70px'></label><label>Verification closes (Sat, IST) <input id='sV' type='time' value='" + esc(s.verifyCloseTime) + "'></label></div><button class='x-btn primary' id='sSave'>Save settings</button><p class='x-muted'>Thresholds are management warning levels, not disciplinary measures. Changes apply to the next report.</p></div>";
      $("sSave").onclick = function () { var n = function (i) { return Number($(i).value); }; P.api("miSaveSettings", [{ thresholds: { attention: n("sA"), high: n("sH"), critical: n("sC") }, repeatedAbsenceDays: n("sR"), attendanceDropPts: n("sD"), marksDropPts: n("sM"), homeworkCoveragePct: n("sW"), verifyCloseTime: $("sV").value }]).then(function () { toast("Saved."); load(); }).catch(function (e) { toast(e.message, false); }); };
    });
  }
  function load() { ROOT.innerHTML = "<div class='x-empty'>Loading…</div>"; return P.api("miDashboard", WEEK ? [WEEK] : []).then(function (d) { D = d; paint(); }).catch(function (e) { ROOT.innerHTML = "<div class='x-empty'>" + esc(e.message || e) + "</div>"; }); }
  function boot() { P.bootPage("mi"); ROOT = $("root"); load(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
