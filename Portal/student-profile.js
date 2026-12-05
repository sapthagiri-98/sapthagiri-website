/* student-profile.js — Student destination (UX Spec screen 8): search → one profile (Academic · Foundational · Creative, sports and school life)
   → printable A4 annual growth report. Scope is enforced by the server; read-only users simply get no edit controls.
   Missing information is shown as "Not assessed" / "No record" — never as a low result. Nothing is ever sent to parents from here. */
(function () {
  "use strict";
  var P = window.Portal; if (!P) return;
  var RD = window.RD, esc = RD.esc, ROOT;
  function api(fn, args) { return P.api(fn, args || [], { overlay: false }); }
  var MON = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], fm = function (m) { return MON[Number(m.slice(5))] + " " + m.slice(2, 4); };
  var TREND = { IMPROVING: ["▲ Improving", "ok"], DECLINING: ["▼ Declining", "warn"], STEADY: ["Steady", "info"], ONE_EXAM: ["One exam so far", ""] };
  var STRAND = { CREATIVE: "Creative", SPORTS: "Sports", SCHOOL: "School life" };
  var na = function (t) { return "<span class='rd-na na'>" + esc(t) + "</span>"; };

  function search() {
    ROOT.innerHTML = "<h2>Student</h2><p class='x-note'>Find a child to see their profile and annual growth report.</p><div class='x-bar'><input id='q' placeholder='Name or ID (2+ letters)' style='min-width:220px'><select id='c'><option value=''>All my classes</option></select><button class='x-btn primary' id='go'>Search</button></div><div id='res'></div>";
    function run() {
      var q = RD.$("q").value.trim(), c = RD.$("c").value;
      if (!q && !c) { RD.$("res").innerHTML = "<div class='x-empty'>Type at least 2 letters or pick a class.</div>"; return; }
      RD.load(RD.$("res"), api("stuSearch", [{ q: q, classCode: c }]), function (d) {
        RD.$("res").innerHTML = d.students.length ? "<div class='x-card'>" + d.students.map(function (s) { return "<div class='x-row'><div class='rd-names'><b>" + esc(s.name) + "</b> <span class='x-muted'>" + esc(RD.cls(s.classCode)) + (s.roll ? " · Roll " + esc(s.roll) : "") + "</span></div><a class='x-btn' href='#s/" + s.uuid + "'>Open</a></div>"; }).join("") + "</div>" : "<div class='x-empty'>" + esc(d.note || "No student found in the classes you can access.") + "</div>";
      });
    }
    RD.$("go").onclick = run; RD.$("q").onkeydown = function (e) { if (e.key === "Enter") run(); }; RD.$("c").onchange = run;
    api("stuWhoAmI").then(function (w) { if (!w.canSeeAnyStudent) { RD.$("res").innerHTML = "<div class='x-empty'>You are not assigned to any class, so there are no student profiles for you.</div>"; return; } (w.classes || []).forEach(function (k) { var o = document.createElement("option"); o.value = k; o.textContent = RD.cls(k); RD.$("c").appendChild(o); }); }).catch(function (e) { RD.$("res").innerHTML = "<div class='x-empty'>" + esc(e.message) + "</div>"; });
  }

  function attTable(a) { return a.attendance.length ? "<table class='x-tbl'><tr><th>Month</th><th>Present</th><th>Absent</th><th>%</th></tr>" + a.attendance.map(function (m) { return "<tr><td>" + esc(fm(m.month)) + "</td><td>" + m.present + "</td><td>" + m.absent + "</td><td>" + (m.pct == null ? "—" : esc(m.pct) + "%") + "</td></tr>"; }).join("") + "</table>" + (a.attendanceTotal ? "<div class='x-muted'>Whole year: " + esc(a.attendanceTotal.pct) + "% (" + a.attendanceTotal.present + " present, " + a.attendanceTotal.absent + " absent)</div>" : "") : na("No attendance recorded"); }
  function marksTable(a) { return a.subjects.length ? "<table class='x-tbl'><tr><th>Subject</th>" + a.buckets.map(function (b) { return "<th>" + esc(b) + "</th>"; }).join("") + "<th>Trend</th></tr>" + a.subjects.map(function (s) { var by = {}; s.points.forEach(function (p) { by[p.bucket] = p; }); return "<tr><td>" + esc(s.subject) + "</td>" + a.buckets.map(function (b) { var p = by[b]; return "<td>" + (!p ? na("—") : p.absent ? "Absent" : p.pct == null ? "—" : esc(p.pct) + "%") + "</td>"; }).join("") + "<td>" + RD.badge(TREND[s.trend][0], TREND[s.trend][1]) + "</td></tr>"; }).join("") + "</table><div class='x-muted'>Percentage of marks scored in each exam. Trend compares the last two exams (5-point change).</div>" : na("No exam marks recorded"); }
  function seLine(a) { return a.spoken.length ? a.spoken.map(function (x) { return esc(fm(x.month)) + ": <b>" + esc(x.label) + "</b>"; }).join(" → ") : na("Not assessed"); }
  function flnTable(f) { return "<table class='x-tbl'><tr><th>Skill</th><th>Level</th><th>When</th></tr>" + f.map(function (x) { return x.status === "NOT_ASSESSED" ? "<tr><td>" + esc(x.name) + "</td><td colspan='2'>" + na("Not assessed") + "</td></tr>" : "<tr><td>" + esc(x.name) + "</td><td><b>" + esc(x.levelLabel) + "</b>" + (x.description ? "<div class='x-muted'>" + esc(x.description) + "</div>" : "") + (x.steps > 0 ? " " + RD.badge("+" + x.steps + " since " + x.baselineOn, "ok") : "") + "</td><td>" + esc(x.assessedOn) + "</td></tr>"; }).join("") + "</table>"; }
  function actTable(acts) { return acts.length ? "<table class='x-tbl'><tr><th>Area</th><th>Activity</th><th>Date</th><th>Result</th></tr>" + acts.map(function (a) { return "<tr><td>" + esc(STRAND[a.strand] || "") + "</td><td>" + esc(a.activity) + (a.event ? " — " + esc(a.event) : "") + "</td><td>" + esc(a.date) + "</td><td>" + esc(a.result) + "</td></tr>"; }).join("") + "</table>" : na("No record"); }

  function profile(id) {
    ROOT.innerHTML = "<div id='pf'></div>";
    RD.load(RD.$("pf"), api("stuProfile", [id]), function (p) {
      var s = p.student, a = p.academic;
      RD.$("pf").innerHTML = "<div class='x-bar no-print'><a class='x-btn' href='#'>← Search</a></div><div class='x-card'><div class='x-row' style='border:0'><div><h2 class='rd-names' style='margin:0'>" + esc(s.name) + "</h2><div class='x-muted'>" + esc(RD.cls(s.classCode)) + (s.roll ? " · Roll " + esc(s.roll) : "") + " · " + esc(p.year) + (p.permissions.readOnly ? " · " + RD.badge("Read-only", "info") : "") + "</div></div><a class='x-btn primary' href='#r/" + s.uuid + "'>Open annual report</a></div></div>" +
        "<div class='rd-two'><div class='x-card'><h4>Academic</h4><h5 style='margin:6px 0'>Attendance</h5>" + attTable(a) + "<h5 style='margin:10px 0 6px'>Exam marks</h5>" + marksTable(a) + "<h5 style='margin:10px 0 6px'>Spoken English</h5><div>" + seLine(a) + "</div>" + (a.holistic.length ? "<h5 style='margin:10px 0 6px'>Holistic records (existing)</h5>" + a.holistic.map(function (h) { return "<div class='x-muted'><b>" + esc(h.bucket) + ":</b> " + h.rows.map(function (r) { return esc(r.parameter) + " " + esc(r.scored == null ? "—" : r.scored) + "/" + esc(r.max); }).join(" · ") + "</div>"; }).join("") : "") + "</div>" +
        "<div><div class='x-card'><h4>Foundational</h4>" + flnTable(p.foundational) + "</div><div class='x-card'><h4>Creative, sports and school life</h4>" + actTable(p.activities) + "</div></div></div>" +
        RD.how("Attendance = present ÷ (present + absent); marks = scored ÷ maximum per exam; foundational levels = latest FLN assessment (earlier ones are kept); activities are recorded once per group by the activity teacher.", "attendance_records, exam_marks, holistic_marks, se_checks, sg_results, student_activities");
    });
  }

  function report(id) {
    ROOT.innerHTML = "<div id='rp'></div>";
    RD.load(RD.$("rp"), api("stuProfile", [id]), function (p) {
      var s = p.student, a = p.academic, rep = p.report, canEdit = p.permissions.canRemark && !rep.released;
      RD.$("rp").innerHTML = "<div class='x-bar no-print'><a class='x-btn' href='#s/" + s.uuid + "'>← Profile</a><button class='x-btn primary' id='prn'>Print / save as PDF (A4)</button>" + (p.permissions.canRelease ? (rep.released ? RD.badge("Released by " + rep.releasedBy, "ok") : "<button class='x-btn' id='rel'>Mark as released…</button>") : "") + "</div>" +
        (canEdit ? "<div class='x-card no-print'><h4>Class in-charge remark</h4><textarea id='rm' rows='3' maxlength='600' style='width:100%;padding:8px;border:1px solid #cbd5e1;border-radius:8px;font:inherit' class='rd-names'>" + esc(rep.remark) + "</textarea><div class='x-bar'><button class='x-btn' id='rms'>Save remark</button><span class='x-muted'>Optional. Printed on the report. Locked once released.</span></div></div>" : "") +
        "<article class='rpt'><div class='hd'><div><h1>Sapthagiri School · Annual Growth Report</h1><div class='na' style='margin-top:2px'>Academic year " + esc(p.year) + "</div></div><div style='text-align:right'><div style='font-size:1.15rem'><b>" + esc(s.name) + "</b></div><div>" + esc(RD.cls(s.classCode)) + (s.roll ? " · Roll " + esc(s.roll) : "") + "</div></div></div>" +
        "<h2>1. Academic</h2><h3 style='font-size:.9rem;margin:6px 0'>Attendance</h3>" + attTable(a).replace(/x-tbl/g, "") + "<h3 style='font-size:.9rem;margin:10px 0 6px'>Exam marks</h3>" + marksTable(a).replace(/x-tbl/g, "") + "<h3 style='font-size:.9rem;margin:10px 0 6px'>Spoken English</h3><div>" + seLine(a) + "</div>" +
        "<h2>2. Foundational skills</h2>" + flnTable(p.foundational).replace(/x-tbl/g, "") +
        "<h2>3. Creative, sports and school life</h2>" + actTable(p.activities).replace(/x-tbl/g, "") +
        "<h2>4. Remark</h2><div class='remark rd-names'>" + (rep.remark || rep.principalRemark ? esc([rep.remark, rep.principalRemark].filter(Boolean).join("\n\n")) : "<span class='na'>No remark written.</span>") + "</div>" +
        "<p class='na' style='margin-top:12px;font-size:.78rem'>“Not assessed” and “No record” mean nothing was recorded — they do not indicate low performance. Prepared from school records on " + esc(new Date().toISOString().slice(0, 10)) + ". This report is reviewed by the class in-charge and is never sent to parents automatically.</p></article>";
      RD.$("prn").onclick = function () { window.print(); };
      if (canEdit) RD.$("rms").onclick = function () { api("stuSaveRemark", [{ studentUuid: s.uuid, remark: RD.$("rm").value }]).then(function () { RD.toast("Remark saved"); report(id); }).catch(function (e) { RD.toast(e.message, false); }); };
      var rel = RD.$("rel"); if (rel) rel.onclick = function () { RD.dlg("Mark this report as released?", "<p>This records that you have reviewed the report and it is ready to hand over. <b>Nothing is sent to anyone.</b> The remark can no longer be changed.</p>", "Mark as released", function () { return api("stuReleaseReport", [{ studentUuid: s.uuid, confirm: true }]).then(function () { RD.toast("Marked as released"); report(id); }); }); };
    });
  }
  function route() {
    var h = (location.hash || "#").slice(1).split("/");
    if (h[0] === "s" && h[1]) return profile(h[1]); if (h[0] === "r" && h[1]) return report(h[1]); search();
  }
  function boot() { var s = P.bootPage("student"); if (!s) return; ROOT = RD.$("root"); window.addEventListener("hashchange", route); route(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
