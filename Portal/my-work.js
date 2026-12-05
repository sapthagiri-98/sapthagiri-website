/* my-work.js — Teacher workspace (UX Spec screens 9 and 10). Shows only what the SERVER says the signed-in teacher is responsible for.
   Existing attendance / marks / syllabus pages are linked, not rebuilt. Defaults first, then exceptions; nothing is saved until Save. */
(function () {
  "use strict";
  var P = window.Portal; if (!P) return;
  var RD = window.RD, esc = RD.esc, ROOT, ME = null;
  function api(fn, args) { return P.api(fn, args || [], { overlay: false }); }
  var FLN_LV = [["L1", "Step 1"], ["L2", "Step 2"], ["L3", "Step 3"], ["L4", "Step 4"], ["L5", "Step 5"]], SE_LV = [["SILENT", "Silent"], ["WORDS", "Words"], ["SENTENCES", "Sentences"], ["FLUENT", "Fluent"]];
  var MON = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var fmtMonth = function (m) { return MON[Number(m.slice(5))] + " " + m.slice(0, 4); };

  /* ---------- My Work home ---------- */
  function home() {
    ROOT.innerHTML = "<h2>My Work</h2><p class='x-note'>What needs your attention in your classes. Use the existing pages for daily attendance, marks and syllabus.</p><div id='mw'></div>";
    RD.load(RD.$("mw"), Promise.all([api("rdMyWork"), api("stuWhoAmI")]), function (r) {
      var w = r[0], me = r[1]; ME = me; var h = "";
      var att = w.attendance ? w.attendance.missing : null;
      h += "<div class='rd-cards'>" +
        stat("Attendance not saved", att ? att.length : null, att ? (att.length ? att.slice(0, 3).map(function (m) { return RD.cls(m.classCode) + " " + m.date.slice(5) + " " + m.session; }).join(", ") : "All saved (last 14 days)") : "You are not a class in-charge", "attendance.html") +
        stat("Marks entries late", w.marks ? w.marks.filter(function (m) { return m.late || m.incompleteAfterWeek; }).length : null, w.marks ? "of " + w.marks.length + " exams held" : "Not available (exam mapping not confirmed, or no subjects)", "examinations.html") +
        stat("Subjects behind plan", w.syllabus ? w.syllabus.filter(function (s) { return s.status === "BEHIND"; }).length : null, w.syllabus ? "of " + w.syllabus.length + " subjects" : "Not available", "syllabus.html") + "</div>";
      var tasks = [];
      me.flnClasses.forEach(function (c) { tasks.push(["#fln/" + c, "FLN check — " + RD.cls(c), "Reading, writing, numbers and arithmetic ladder"]); });
      me.seClasses.forEach(function (c) { tasks.push(["#se/" + c, "Spoken English check — " + RD.cls(c), "Monthly speaking level for the class"]); });
      if (me.canActivity) tasks.push(["#activity", "Activity entry", "Sports, arts and assembly for a group"]);
      h += "<div class='x-card'><h4>Assessments and entries</h4>" + (tasks.length ? tasks.map(function (t) { return "<div class='x-row'><div><b>" + esc(t[1]) + "</b><div class='x-muted'>" + esc(t[2]) + "</div></div><a class='x-btn primary' href='" + t[0] + "'>Open</a></div>"; }).join("") : "<div class='x-empty'>You have no assessment responsibilities. Class in-charges (Classes 1–5) do the FLN check; the Spoken English teacher does the monthly speaking check.</div>") + "</div>";
      h += RD.how("Only classes where you are the class in-charge or the assigned subject teacher are shown. Status uses the same rules as Management Home.", "class_incharge, teaching assignments, attendance_records, exam_marks, syllabus_lesson_progress");
      RD.$("mw").innerHTML = h;
    });
  }
  function stat(label, v, detail, href) { return "<a class='rd-card " + (v > 0 ? "warn" : v == null ? "na" : "") + "' href='" + href + "' style='text-decoration:none'><div class='l'>" + esc(label) + "</div><div class='v'>" + (v == null ? "—" : esc(v)) + "</div><div class='d'>" + esc(detail) + "</div></a>"; }
  function back() { return "<a class='x-btn no-print' href='#'>← My Work</a>"; }

  /* ---------- FLN assessment ---------- */
  function fln(cls) {
    ROOT.innerHTML = "<h2>FLN check — " + esc(RD.cls(cls)) + "</h2><div id='fl'></div>";
    RD.load(RD.$("fl"), api("flnRoster", [cls]), function (d) {
      var base = d.mode === "BASELINE", showAll = base, V = {}, shown;
      d.students.forEach(function (s) { d.domains.forEach(function (dm) { var l = s.levels[dm.code]; if (l) V[s.uuid + "|" + dm.code] = l.level; }); });
      function list() { return d.students.filter(function (s) { return showAll || s.belowLevel || !s.assessed; }); }
      function doms(s) { return base || showAll || !s.assessed ? d.domains : d.domains.filter(function (dm) { var l = s.levels[dm.code]; return dm.code === "FLN-READ" || dm.code === "FLN-ARITH" ? !l || l.level < "L" + dm.expected : false; }); }
      function paint() {
        shown = list();
        var rows = shown.map(function (s) { return "<tr><td class='rd-names'><b>" + esc(s.name) + "</b></td><td>" + doms(s).map(function (dm) { var cur = V[s.uuid + "|" + dm.code]; return "<div style='margin:3px 0'><span class='x-muted'>" + esc(dm.name) + " · expected step " + esc(dm.expected) + ": " + esc(dm.levels["L" + dm.expected] || "") + "</span><div class='rd-lv'>" + FLN_LV.map(function (l) { return "<button data-u='" + s.uuid + "' data-c='" + dm.code + "' data-l='" + l[0] + "' class='" + (cur === l[0] ? "on" : "") + "' title='" + esc(dm.levels[l[0]] || "") + "'>" + esc(l[1]) + (l[0] === "L" + dm.expected ? " ★" : "") + "</button>"; }).join("") + "</div></div>"; }).join("") + "</td></tr>"; }).join("");
        RD.$("flb").innerHTML = "<div class='x-scroll'><table class='x-tbl'><thead><tr><th>Student</th><th>Level today</th></tr></thead><tbody>" + rows + "</tbody></table></div>"; count();
      }
      function need() { var n = 0; shown.forEach(function (s) { doms(s).forEach(function (dm) { if (!V[s.uuid + "|" + dm.code]) n++; }); }); return n; }
      function count() { var n = need(); RD.$("flc").textContent = n ? n + " level(s) still to set" : "All set"; }
      RD.$("fl").innerHTML = "<p class='x-note'>" + (base ? "First check of the year (baseline). Tap “Everyone at the expected step”, then change only the exceptions." : "Monthly check: only children below grade level (or not yet assessed) are shown. Change a level only when the child has moved.") + " Each step's meaning shows when you hover or press and hold it; the expected step is written under each skill.</p>" +
        "<div class='x-bar no-print'>" + back() + (base ? "<button class='x-btn' id='flall'>Everyone at the expected step (all skills)</button>" : "<label><input type='checkbox' id='flsh'> Show all children</label>") + "</div>" +
        "<div class='x-card'><div id='flb'></div><div class='rd-sticky'><button class='x-btn primary' id='flsave'>Save assessment</button><span class='x-muted' id='flc'></span></div></div>" +
        RD.how("Each skill has five observable steps (the expected step is written out under each skill; hover or press and hold any step to read it). The expected step for the class is marked ★. 'Below grade level' = Reading or Arithmetic under the expected step. Each save adds a new dated record; earlier records are kept and a correction supersedes only the one it replaces.", "sg_competencies (FLN ladders), sg_results (append-only)");
      paint();
      RD.$("flb").onclick = function (e) { var b = e.target.closest && e.target.closest("button[data-u]"); if (!b) return; V[b.dataset.u + "|" + b.dataset.c] = b.dataset.l; paint(); };
      if (base) RD.$("flall").onclick = function () { d.students.forEach(function (s) { d.domains.forEach(function (dm) { V[s.uuid + "|" + dm.code] = "L" + dm.expected; }); }); paint(); };
      else RD.$("flsh").onchange = function () { showAll = this.checked; paint(); };
      RD.$("flsave").onclick = function () {
        if (base && need()) { RD.toast("Set a level for every child and skill (use the first button, then change the exceptions)", false); return; }
        var entries = []; shown.forEach(function (s) { doms(s).forEach(function (dm) { var l = V[s.uuid + "|" + dm.code]; if (l) entries.push({ uuid: s.uuid, code: dm.code, level: l }); }); });
        if (!entries.length) { RD.toast("Nothing to save", false); return; }
        RD.$("flsave").disabled = true;
        api("flnSave", [{ classCode: cls, kind: d.mode, entries: entries }]).then(function (r) { RD.toast("Saved " + r.saved + " new level(s)" + (r.unchanged ? ", " + r.unchanged + " unchanged" : "") + (r.skipped.length ? ", " + r.skipped.length + " skipped" : "")); fln(cls); }).catch(function (e) { RD.$("flsave").disabled = false; RD.toast(e.message, false); });
      };
    });
  }

  /* ---------- Spoken English monthly check ---------- */
  function se(cls) {
    ROOT.innerHTML = "<h2>Spoken English check — " + esc(RD.cls(cls)) + "</h2><div id='sc'></div>";
    var month = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
    RD.load(RD.$("sc"), api("seRoster", [cls, month]), function (d) {
      var V = {}; d.students.forEach(function (s) { if (s.current) V[s.uuid] = s.current; });
      function paint() {
        RD.$("sb").innerHTML = "<div class='x-scroll'><table class='x-tbl'><thead><tr><th>Student</th><th>Last month</th><th>This month</th></tr></thead><tbody>" + d.students.map(function (s) { return "<tr><td class='rd-names'><b>" + esc(s.name) + "</b></td><td>" + (s.previous ? esc(SE_LV.filter(function (l) { return l[0] === s.previous.level; })[0][1]) + " <span class='x-muted'>(" + esc(fmtMonth(s.previous.month)) + ")</span>" : "<span class='rd-na'>—</span>") + "</td><td><div class='rd-lv'>" + SE_LV.map(function (l) { return "<button data-u='" + s.uuid + "' data-l='" + l[0] + "' class='" + (V[s.uuid] === l[0] ? "on" : "") + "'>" + esc(l[1]) + "</button>"; }).join("") + "</div></td></tr>"; }).join("") + "</tbody></table></div>";
        var n = d.students.filter(function (s) { return !V[s.uuid]; }).length; RD.$("sn").textContent = n ? n + " child(ren) not checked yet" : "All checked";
      }
      RD.$("sc").innerHTML = "<p class='x-note'>" + esc(fmtMonth(d.month)) + ". Silent = no spoken English yet · Words · Sentences · Fluent. About 3 minutes for a class.</p><div class='x-bar no-print'>" + back() + "<button class='x-btn' id='ssame'>Same as last month</button></div><div class='x-card'><div id='sb'></div><div class='rd-sticky'><button class='x-btn primary' id='ssave'>Save check</button><span class='x-muted' id='sn'></span></div></div>" +
        RD.how("Participation is your judgement against a fixed four-level scale, recorded once a month. Children you leave blank show as 'not checked' — never as Silent.", "se_checks (append-only)");
      paint();
      RD.$("sb").onclick = function (e) { var b = e.target.closest && e.target.closest("button[data-u]"); if (!b) return; V[b.dataset.u] = b.dataset.l; paint(); };
      RD.$("ssame").onclick = function () { d.students.forEach(function (s) { if (!V[s.uuid] && s.previous) V[s.uuid] = s.previous.level; }); paint(); };
      RD.$("ssave").onclick = function () {
        var entries = d.students.filter(function (s) { return V[s.uuid]; }).map(function (s) { return { uuid: s.uuid, level: V[s.uuid] }; });
        if (!entries.length) { RD.toast("Choose a level for at least one child", false); return; } RD.$("ssave").disabled = true;
        api("seSave", [{ classCode: cls, month: d.month, entries: entries }]).then(function (r) { RD.toast("Saved " + r.saved + ", unchanged " + r.unchanged + (r.skipped.length ? ", skipped " + r.skipped.length : "")); se(cls); }).catch(function (e) { RD.$("ssave").disabled = false; RD.toast(e.message, false); });
      };
    });
  }

  /* ---------- Activity entry (PET) ---------- */
  function activity() {
    ROOT.innerHTML = "<h2>Activity entry</h2><p class='x-note'>Record a group once. Every selected child's profile updates. Entering the same group twice changes nothing.</p><div id='ac'></div>";
    RD.load(RD.$("ac"), Promise.all([api("actTypes"), api("stuWhoAmI")]), function (r) {
      var types = r[0], today = r[1].today, classes = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"], SEL = {}, roster = [];
      RD.$("ac").innerHTML = "<div class='x-card'><div class='x-bar'><label>Activity <select id='at'>" + types.map(function (t) { return "<option value='" + esc(t.code) + "'>" + esc(t.label) + "</option>"; }).join("") + "</select></label><label>Date <input type='date' id='ad' value='" + esc(today) + "' max='" + esc(today) + "'></label><label>Class <select id='ac2'><option value=''>Choose…</option>" + classes.map(function (c) { return "<option value='" + c + "'>" + esc(RD.cls(c)) + "</option>"; }).join("") + "</select></label></div>" +
        "<div class='x-bar'><label>Event (optional) <input id='ae' maxlength='80' placeholder='e.g. Sports day'></label><label>Result <select id='ar'><option>Participated</option><option>Finalist</option><option>1st</option><option>2nd</option><option>3rd</option><option>Winner</option></select></label></div>" +
        "<div class='x-bar'><button class='x-btn' id='aall'>Select whole class</button><button class='x-btn' id='anone'>Clear</button><span class='x-muted' id='acnt'></span></div><div id='achips' class='rd-names'></div>" +
        "<div class='rd-sticky'><button class='x-btn primary' id='asave'>Save for selected students</button></div></div><div id='aout'></div>" + RD.how("One save writes one record per selected child; selecting the whole class then un-ticking exceptions is the fastest way. Absent from the list = no record, not 'did not participate'.", "student_activities, student_activity_types");
      function chips() { RD.$("achips").innerHTML = roster.map(function (s) { return "<label class='rd-chip" + (SEL[s.uuid] ? " sel" : "") + "'><input type='checkbox' data-u='" + s.uuid + "'" + (SEL[s.uuid] ? " checked" : "") + "> " + esc(s.name) + "</label>"; }).join(""); cnt(); }
      function cnt() { RD.$("acnt").textContent = Object.keys(SEL).filter(function (k) { return SEL[k]; }).length + " selected"; }
      RD.$("ac2").onchange = function () { SEL = {}; roster = []; chips(); if (!this.value) return; api("actRoster", [this.value]).then(function (x) { roster = x.students; chips(); }).catch(function (e) { RD.toast(e.message, false); }); };
      RD.$("achips").onchange = function (e) { var i = e.target; if (i.dataset && i.dataset.u) { SEL[i.dataset.u] = i.checked; i.parentNode.classList.toggle("sel", i.checked); cnt(); } };
      RD.$("aall").onclick = function () { roster.forEach(function (s) { SEL[s.uuid] = true; }); chips(); };
      RD.$("anone").onclick = function () { SEL = {}; chips(); };
      RD.$("asave").onclick = function () {
        var ids = Object.keys(SEL).filter(function (k) { return SEL[k]; }); if (!RD.$("ac2").value) { RD.toast("Choose a class", false); return; } if (!ids.length) { RD.toast("Select at least one student", false); return; }
        var b = RD.$("asave"); b.disabled = true;
        api("actSave", [{ classCode: RD.$("ac2").value, activityCode: RD.$("at").value, date: RD.$("ad").value, eventName: RD.$("ae").value, result: RD.$("ar").value, studentUuids: ids }]).then(function (x) {
          b.disabled = false; RD.$("aout").innerHTML = "<div class='x-card'><h4>Saved</h4><p>" + esc(x.added) + " profile(s) updated" + (x.duplicatesSkipped ? "; " + esc(x.duplicatesSkipped) + " already had this record (nothing changed)" : "") + ".</p></div>"; RD.toast("Saved for " + x.added + " student(s)");
        }).catch(function (e) { b.disabled = false; RD.toast(e.message, false); });
      };
    });
  }

  function route() {
    var h = (location.hash || "#").slice(1), p = h.split("/");
    if (p[0] === "fln" && p[1]) return fln(decodeURIComponent(p[1]));
    if (p[0] === "se" && p[1]) return se(decodeURIComponent(p[1]));
    if (p[0] === "activity") return activity();
    home();
  }
  function boot() {
    var s = P.bootPage(location.hash === "#activity" ? "activity" : "mywork"); if (!s) return; ROOT = RD.$("root");
    window.addEventListener("hashchange", route); route();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
