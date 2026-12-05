/* weekly-verification.js — mobile-first weekly verification for teachers (own responsibilities only).
   The server decides which class/area pairs belong to the signed-in teacher; this page only displays them.
   An item the teacher never verifies is shown as UNVERIFIED (it is NOT reported as incomplete work). */
(function () {
  "use strict";
  var P = window.Portal; if (!P) return;
  var esc = P.esc, ROOT = null, DATA = null;
  var AREA = { ATTENDANCE: "Attendance", HOMEWORK: "Homework", MARKS: "Marks", SYLLABUS: "Syllabus" };
  var ST = { CONFIRMED: ["Confirmed", "ok"], MISSED: ["Reported missed", "bad"], EXPLAINED: ["Explained", "info"], ISSUE: ["Issue flagged", "warn"], UNVERIFIED: ["UNVERIFIED", ""] };
  var DS = { RECORDED: "Records look complete", INCOMPLETE: "Some records are missing", MISSING: "No records found", NO_UPDATE: "No update this week", NOT_APPLICABLE: "Nothing to compare" };
  function toast(m, ok) { var t = document.createElement("div"); t.className = "x-toast" + (ok === false ? " bad" : ""); t.textContent = m; document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3200); }
  function ask(title, label, needNote, cb) {
    var d = document.createElement("div"); d.className = "x-dlg";
    d.innerHTML = "<div><h3 style='margin:0 0 6px'>" + esc(title) + "</h3><label>" + esc(label) + "</label><textarea id='vn' rows='3' maxlength='500' placeholder='Short note'></textarea><div class='row'><button class='x-btn' data-x>Cancel</button><button class='x-btn primary' data-ok>Submit</button></div></div>";
    document.body.appendChild(d);
    d.addEventListener("click", function (e) { if (e.target === d || (e.target.hasAttribute && e.target.hasAttribute("data-x"))) d.remove(); });
    d.querySelector("[data-ok]").addEventListener("click", function () { var v = d.querySelector("#vn").value.trim(); if (needNote && !v) { toast("A note is required.", false); return; } d.remove(); cb(v); });
  }
  function fmt(d) { var p = String(d).split("-"); return p[2] + "/" + p[1]; }
  function render() {
    if (!DATA.items.length) { ROOT.innerHTML = "<h2>Weekly Verification</h2><div class='x-empty'>" + esc(DATA.note || "Nothing to verify.") + "</div>"; return; }
    var byClass = {}; DATA.items.forEach(function (i) { (byClass[i.classCode] = byClass[i.classCode] || []).push(i); });
    var done = DATA.items.filter(function (i) { return i.status !== "UNVERIFIED"; }).length;
    var h = "<h2>Weekly Verification</h2><p class='x-note'>Week " + fmt(DATA.week.start) + " – " + fmt(DATA.week.end) + ". " + (DATA.open ? "Open until " + esc(DATA.closes) + "." : "<b>Closed.</b> Items not verified are reported as UNVERIFIED.") + " Your confirmation, not an estimate, is what the weekly report shows.</p>";
    h += "<div class='x-stats'><div class='x-stat " + (done === DATA.items.length ? "ok" : "warn") + "'><b>" + done + " / " + DATA.items.length + "</b><span>Verified</span></div></div>";
    Object.keys(byClass).forEach(function (c) {
      h += "<div class='v-class'><h4>Class " + esc(c) + "</h4>";
      byClass[c].forEach(function (i) {
        var s = ST[i.status] || ST.UNVERIFIED;
        h += "<div class='v-item'><div><b>" + esc(AREA[i.area] || i.area) + "</b>" + (i.role === "SUBJECT" ? " <span class='x-muted'>(" + esc((i.subjects || []).join(", ")) + ")</span>" : "") + " <span class='x-badge " + s[1] + "'>" + s[0] + "</span></div>";
        h += "<div class='v-data'>System check: " + esc(DS[i.data.state] || i.data.state) + " — " + esc(i.data.detail) + (i.note ? "<br>Your note: " + esc(i.note) : "") + "</div>";
        if (DATA.open) h += "<div class='v-opts'>" + [["CONFIRMED", "✓ Confirm"], ["MISSED", "Report missed"], ["EXPLAINED", "Explain exception"], ["ISSUE", "Flag an issue"]].map(function (o) { return "<button class='x-btn" + (i.status === o[0] ? " sel" : "") + "' data-c='" + esc(i.classCode) + "' data-a='" + i.area + "' data-s='" + o[0] + "'>" + o[1] + "</button>"; }).join("") + "</div>";
        h += "</div>";
      });
      h += "</div>";
    });
    ROOT.innerHTML = h;
    ROOT.querySelectorAll("button[data-s]").forEach(function (b) {
      b.addEventListener("click", function () {
        var c = b.getAttribute("data-c"), a = b.getAttribute("data-a"), s = b.getAttribute("data-s");
        var go = function (note) { P.api("miSubmitVerification", [{ weekStart: DATA.week.start, classCode: c, area: a, status: s, note: note }]).then(function () { toast("Saved."); return load(); }).catch(function (e) { toast(e.message, false); }); };
        if (s === "CONFIRMED") go(""); else ask({ MISSED: "Report missed", EXPLAINED: "Explain exception", ISSUE: "Flag an issue" }[s], "What happened? (required)", true, go);
      });
    });
  }
  function load() { return P.api("miMyVerifications", []).then(function (d) { DATA = d; render(); }).catch(function (e) { ROOT.innerHTML = "<div class='x-empty'>" + esc(e.message || e) + "</div>"; }); }
  function boot() { P.bootPage("weekverify"); ROOT = document.getElementById("root"); load(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
