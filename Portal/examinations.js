/* =========================================================================
   examinations.js — Examinations (ONE module, ONE file).
   Boots as Management ("Examinations Management") or Teacher
   ("Examinations Tracker") depending on session.role. Both experiences
   share the same marks-entry engine, exam pattern and backend (exams-api).

   Exam pattern (confirmed):
     FA-1 -> CT-1,CT-2,UT,HA   FA-2 -> CT-3,CT-4,UT,HA
     SA-1 -> Internal(20, avg of FA-1+FA-2) + SA exam(80)
     FA-3 -> CT-5,CT-6,UT,HA   FA-4 -> CT-7,CT-8,UT,HA
     SA-2 -> Internal(20, avg of FA-1..FA-4) + SA exam(80)
   Component *labels* (Class Test 1..8) are computed by the backend per
   bucket; this file just displays whatever label the API returns.

   Admin tabs:   Overview · Schedule · Marks Entry · Locks · Reports
   Teacher tabs: Schedule · Marks Entry
   ========================================================================= */
(function () {
  "use strict";
  var P = window.Portal;
  var esc = P.esc, $ = function (id) { return document.getElementById(id); };
  var Calc = window.ExamCalc || (typeof globalThis !== "undefined" ? globalThis.ExamCalc : null);

  var session0 = P.Session.get();
  if (!session0) { location.replace("login.html"); return; }
  var isAdmin = session0.role === "Management";
  var session = P.bootPage(isAdmin ? "exams" : "examstrack");
  if (!session) return;
  function cleanTeacherName(n) {
    return String(n || "")
      .replace(/^(?:MR\.|MRS\.|MS\.|DR\.|SIR|MADAM)\s+/i, "")
      .replace(/\s+(?:SIR|MADAM)$/i, "")
      .trim();
  }
  var me = cleanTeacherName(session.name) || session.name;

  var GRADES = ["Nursery", "LKG", "UKG", "Grade 1", "Grade 2", "Grade 3", "Grade 4", "Grade 5", "Grade 6", "Grade 7", "Grade 8", "Grade 9", "Grade 10"];
  var BUCKET_SEQ = ["FA-1", "FA-2", "SA-1", "FA-3", "FA-4", "SA-2"];
  /* Lock manager also covers the Mid Term examination (bucket "MT"); marks structure (BUCKET_SEQ) is unchanged. */
  var LOCK_BUCKETS = BUCKET_SEQ.concat(["MT"]);
  function lockBucketList(list) { var l = (list || BUCKET_SEQ).slice(); if (l.indexOf("MT") < 0) l.push("MT"); return l; }

  /* ---------------- inline toast / loading / empty ---------------- */
  function toast(msg, kind) {
    var t = $("exToast");
    if (!t) { t = document.createElement("div"); t.id = "exToast"; document.body.appendChild(t); }
    var icon = kind === "err" ? "error" : (kind === "ok" ? "check_circle" : "info");
    t.className = ""; if (kind) t.classList.add(kind);
    t.innerHTML = '<i class="material-icons">' + icon + '</i><span>' + esc(msg) + "</span>";
    void t.offsetWidth; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove("show"); }, 2600);
  }
  function loading(id, msg) { var el = $(id); if (el) el.innerHTML = '<div class="ex-loading"><i class="material-icons">sync</i><div style="margin-top:8px;">' + (msg || "Loading…") + "</div></div>"; }
  function empty(id, msg, icon) { var el = $(id); if (el) el.innerHTML = '<div class="ex-empty"><i class="material-icons">' + (icon || "grid_on") + "</i>" + msg + "</div>"; }
  function overFlag(el, max) { var over = el.value !== "" && Number(el.value) > Number(max); el.classList.toggle("over", over); var row = el.closest(".ex-entryrow"); if (row) row.classList.toggle("over", over); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function dayName(v) { if (!v) return ""; var p = v.split("-"); var d = new Date(+p[0], +p[1] - 1, +p[2]); return isNaN(d.getTime()) ? "" : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getDay()]; }
  /* Month chooser: arrows for the next/previous month, tap the name for a 12-month grid. The value lives in a hidden input. */
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function monthNavHtml(id) {
    return '<div class="ex-mnav" data-mnav="' + id + '"><input type="hidden" id="' + id + '">' +
      '<button type="button" class="ex-mbtn" data-mstep="-1" aria-label="Previous month"><i class="material-icons">chevron_left</i></button>' +
      '<button type="button" class="ex-mlabel" aria-haspopup="true" aria-expanded="false"><span></span><i class="material-icons">arrow_drop_down</i></button>' +
      '<button type="button" class="ex-mbtn" data-mstep="1" aria-label="Next month"><i class="material-icons">chevron_right</i></button>' +
      '<div class="ex-mpanel" hidden></div></div>';
  }
  function syncMonthNav(id) {
    var inp = $(id); if (!inp || !inp.value) return;
    var p = inp.value.split("-");
    inp.parentNode.querySelector(".ex-mlabel span").textContent = MONTHS[+p[1] - 1] + " " + p[0];
  }
  function wireMonthNav(id, onPick) {
    var inp = $(id), nav = inp.parentNode, panel = nav.querySelector(".ex-mpanel"), label = nav.querySelector(".ex-mlabel"), year = 0;
    function close() { panel.hidden = true; label.setAttribute("aria-expanded", "false"); }
    function pick(v) { close(); if (v === inp.value) return; inp.value = v; syncMonthNav(id); onPick(v); }
    function draw() {
      var now = P.thisMonth();
      panel.innerHTML = '<div class="ex-myear"><button type="button" class="ex-mbtn" data-y="-1" aria-label="Previous year"><i class="material-icons">chevron_left</i></button><b>' + year + '</b>' +
        '<button type="button" class="ex-mbtn" data-y="1" aria-label="Next year"><i class="material-icons">chevron_right</i></button></div><div class="ex-mgrid">' +
        MONTHS.map(function (m, i) { var v = year + "-" + String(i + 1).padStart(2, "0"); return '<button type="button" data-m="' + v + '" class="' + (v === inp.value ? "on" : "") + (v === now ? " now" : "") + '">' + m + "</button>"; }).join("") +
        '</div><button type="button" class="ex-mthis" data-m="' + now + '">This month</button>';
    }
    nav.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.hasAttribute("data-mstep")) { var p = inp.value.split("-"), d = new Date(+p[0], +p[1] - 1 + +b.getAttribute("data-mstep"), 1); pick(d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0")); }
      else if (b.hasAttribute("data-y")) { year += +b.getAttribute("data-y"); var dir = b.getAttribute("data-y"); draw(); panel.querySelector('[data-y="' + dir + '"]').focus(); }
      else if (b.hasAttribute("data-m")) pick(b.getAttribute("data-m"));
      else if (panel.hidden) { year = +inp.value.split("-")[0]; draw(); panel.hidden = false; label.setAttribute("aria-expanded", "true"); }
      else close();
    });
    document.addEventListener("click", function (e) { if (!e.composedPath().includes(nav)) close(); });
    nav.addEventListener("keydown", function (e) { if (e.key === "Escape") { close(); label.focus(); } });
    syncMonthNav(id);
  }

  function sylText(r) { return String((r && (r.lessonsRaw || r.syllabus)) || "").trim(); }
  function sylList(t) { return String(t || "").split(";").map(function (x) { return x.trim(); }).filter(Boolean); }

  function statusPill(s) {
    if (s === "SCHEDULED") return '<span class="ex-status sched">Scheduled</span>';
    if (s === "PENDING_DATE") return '<span class="ex-status pdate">Needs date</span>';
    if (s === "PENDING_SYLLABUS") return '<span class="ex-status psyl">No syllabus</span>';
    return '<span class="ex-status draft">Draft</span>';
  }
  function gradeNumFromClass(clsStr) {
    var m = String(clsStr || "").match(/(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  }
  function normSubject(s) {
    var t = String(s || "").trim();
    if (/^math/i.test(t)) return "Maths";
    if (/^social/i.test(t)) return "Social";
    if (/^(science|general\s*science)$/i.test(t)) return "Science";
    return t;
  }
  var BUCKET_LABELS = {
    "FA-1": "FA-1 (CT 1 & 2)",
    "FA-2": "FA-2 (CT 3 & 4)",
    "SA-1": "SA-1 (Term 1)",
    "FA-3": "FA-3 (CT 5 & 6)",
    "FA-4": "FA-4 (CT 7 & 8)",
    "SA-2": "SA-2 (Final)",
    "MT": "Mid Term"
  };
  function examBucketForName(en) {
    if (window.ExamScheduleImportParser && window.ExamScheduleImportParser.examNameToBucket) {
      var b = window.ExamScheduleImportParser.examNameToBucket(en);
      if (b) return b;
    }
    if (/(?:class\s*test|ct)[\s-]*[12]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*1\b/i.test(en)) return "FA-1";
    if (/(?:class\s*test|ct)[\s-]*[34]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*2\b/i.test(en)) return "FA-2";
    if (/(?:summative\s*assessment|sa)[\s-]*1\b/i.test(en)) return "SA-1";
    if (/(?:class\s*test|ct)[\s-]*[56]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*3\b/i.test(en)) return "FA-3";
    if (/(?:class\s*test|ct)[\s-]*[78]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*4\b/i.test(en)) return "FA-4";
    if (/(?:summative\s*assessment|sa)[\s-]*2\b/i.test(en)) return "SA-2";
    if (/^mid[\s.\-]*term/i.test(String(en || "").trim())) return "MT";
    return "";
  }

  function shortExamName(n) {
    var s = String(n || "").trim();
    var m;
    if ((m = s.match(/(?:class\s*test|ct)[\s-]*([0-9]+)/i))) return "CT-" + m[1];
    if ((m = s.match(/(?:formative\s*assessment|fa)[\s-]*([0-9]+)/i))) return "FA-" + m[1];
    if ((m = s.match(/(?:summative\s*assessment|sa)[\s-]*([0-9]+)/i))) return "SA-" + m[1];
    if ((m = s.match(/(?:unit\s*test|ut)[\s-]*([0-9]+)/i))) return "UT-" + m[1];
    return s;
  }

  function findExamsForLesson(lessonName, examList, currentExamId, grade, subject) {
    var target = String(lessonName || "").trim().toLowerCase();
    if (!target) return [];
    var gn = gradeNumFromClass(grade);
    var ns = normSubject(subject).toLowerCase();

    var found = [];
    (examList || []).forEach(function (e) {
      if (currentExamId && (e.rowId === currentExamId || e.id === currentExamId)) return;
      if (gn !== null && gradeNumFromClass(e.grade || e.class) !== gn) return;
      if (normSubject(e.subject).toLowerCase() !== ns) return;

      var lessons = e.lessons;
      if (!lessons && (e.syllabus || e.lessonsRaw)) {
        lessons = String(e.syllabus || e.lessonsRaw).split(";").map(function (s) { return s.trim(); }).filter(Boolean);
      }
      if (!lessons || !lessons.length) return;

      var hasMatch = lessons.some(function (x) {
        return String(x).trim().toLowerCase() === target;
      });
      if (hasMatch) {
        var sName = shortExamName(e.examName || e.exam_name);
        if (sName && found.indexOf(sName) === -1) {
          found.push(sName);
        }
      }
    });
    found.sort(function (a, b) {
      var score = function (x) {
        var m;
        if ((m = x.match(/^CT-(\d+)/))) return +m[1] * 10;
        if ((m = x.match(/^FA-(\d+)/))) return +m[1] * 20 + 5;
        if ((m = x.match(/^SA-(\d+)/))) return +m[1] * 40 + 8;
        return 999;
      };
      return score(a) - score(b);
    });
    return found;
  }

  /* =======================================================================
     SHARED MARKS-ENTRY ENGINE (used by both Admin "Marks Entry" and
     Teacher "Marks Entry" tabs)
     ======================================================================= */

  // single-subject entry list (teacher academic view)
  function renderSingle(g, hostId, isMgmt, entryUser, refresh) {
    var isMobileReadOnly = P.isMobileAdmin(session);
    var host = $(hostId), locked = g.locked || isMobileReadOnly, html = "";
    
    // Physics and Biology max for SA-1/SA-2 in split classes (Grades 8-10): Exam is 40, Int is 10
    var isSplit = false;
    if (window.ExamCalc && window.ExamCalc.isSplitScienceGrade) {
      isSplit = window.ExamCalc.isSplitScienceGrade(g.className);
    } else {
      var gn = gradeNumFromClass(g.className);
      isSplit = (gn !== null && gn >= 8 && gn <= 10);
    }
    if (isSplit && /^SA-[12]$/.test(g.bucket) && (g.subject === "Physics" || g.subject === "Biology")) {
      if (g.component === "EX" || g.component === "Exam" || g.component === "Summative Exam") {
        g.max = 40;
      } else if (g.component === "IN" || g.component === "Int" || g.component === "Internal Marks") {
        g.max = 10;
      }
    }

    if (locked) html += '<div class="ex-lock"><i class="material-icons">lock</i>' + (isMobileReadOnly ? "View Only — Mobile Admin Read Only Mode" : (isMgmt ? "Locked — unlock to edit." : "Locked by management. Contact management to change.")) + "</div>";
    html += '<div class="ex-note" style="margin-bottom:10px;"><b>' + esc(g.className) + " · " + esc(g.subject) + "</b> — " + esc(g.bucketLabel || g.bucket) + " · " + esc(g.componentLabel) + ' &middot; <span style="color:var(--text-muted);">max ' + esc(g.max) + "</span></div>";
    html += '<div class="ex-entrylist">';
    g.rows.forEach(function (r) {
      var over = (!r.absent && r.scored !== "" && r.scored != null && Number(r.scored) > Number(g.max));
      html += '<div class="ex-entryrow ' + (r.absent ? "absent" : "") + (over ? " over" : "") + '" data-id="' + esc(r.id) + '" data-name="' + esc(r.name) + '">' +
        '<div class="ex-einfo"><span class="ex-eroll">' + esc(r.roll) + '</span><span class="ex-ename">' + esc(r.name) + "</span></div>" +
        '<div class="ex-ectrl"><input class="ex-in mk-mark" type="number" inputmode="decimal" min="0" max="' + g.max + '" step="0.5" value="' + (r.absent ? "" : esc(r.scored)) + '" ' + (r.absent || locked ? "disabled" : "") + '><span class="ex-emax">/ ' + esc(g.max) + "</span>" +
        '<label class="ex-abs"><input type="checkbox" ' + (r.absent ? "checked" : "") + " " + (locked ? "disabled" : "") + "> Absent</label></div></div>";
    });
    html += "</div><div class='ex-actbar'>";
    if (!locked && (!isMobileReadOnly)) html += '<button class="btn btn-success mk-save" style="width:auto;padding:11px 18px;"><i class="material-icons" style="color:#fff;">save</i> Save Marks</button>';
    html += '<span class="ex-note">' + (isMobileReadOnly ? "Viewing student marks in read-only mode." : "Blank = not entered. Toggle Absent for absentees. Marks can\'t exceed max.") + '</span></div>';
    host.innerHTML = html;
    Array.prototype.forEach.call(host.querySelectorAll(".mk-mark"), function (inp) { inp.addEventListener("input", function () { overFlag(inp, g.max); }); });
    Array.prototype.forEach.call(host.querySelectorAll(".ex-abs input"), function (cb) {
      cb.addEventListener("change", function () {
        var row = cb.closest(".ex-entryrow"), inp = row.querySelector(".ex-in");
        if (cb.checked) { inp.value = ""; inp.disabled = true; inp.classList.remove("over"); row.classList.remove("over"); row.classList.add("absent"); }
        else { inp.disabled = false; row.classList.remove("absent"); }
      });
    });
    var sb = host.querySelector(".mk-save");
    if (sb) sb.addEventListener("click", function () {
      var entries = [], over = 0;
      Array.prototype.forEach.call(host.querySelectorAll(".ex-entryrow"), function (row) {
        var inp = row.querySelector(".ex-in"), abs = row.querySelector(".ex-abs input").checked;
        if (!abs && inp.value !== "" && Number(inp.value) > Number(g.max)) over++;
        entries.push({ id: row.getAttribute("data-id"), name: row.getAttribute("data-name"), bucket: g.bucket, component: g.component, subject: g.subject, scored: inp.value, absent: abs });
      });
      if (over > 0) { toast(over + " mark" + (over > 1 ? "s" : "") + " exceed the max (" + g.max + "). Fix the red ones.", "err"); return; }
      sb.disabled = true; sb.innerHTML = '<i class="material-icons" style="color:#fff;">sync</i> Saving…';
      P.api("marksSaveBulk", [{ className: g.className, entries: entries, enteredBy: entryUser, isManagement: !!isMgmt }]).then(function (res) {
        toast((res && res.message) || (res && res.success ? "Saved" : "Failed"), res && res.success ? "ok" : "err");
      }).catch(function (e) { toast("Error: " + (e.message || e), "err"); }).finally(function () { sb.disabled = false; sb.innerHTML = '<i class="material-icons" style="color:#fff;">save</i> Save Marks'; });
    });
  }

  // class grid (admin: all-subjects academic / holistic indicators)
  function renderClassGrid(g, hostId, user, onLockToggled) {
    var host = $(hostId), locked = g.locked, html = "", cols = [];
    if (g.mode === "academic") {
      var isSplit = false;
      if (window.ExamCalc && window.ExamCalc.isSplitScienceGrade) {
        isSplit = window.ExamCalc.isSplitScienceGrade(g.className);
      } else {
        var gn = gradeNumFromClass(g.className);
        isSplit = (gn !== null && gn >= 8 && gn <= 10);
      }
      cols = g.subjects.map(function (s) {
        var colMax = ((g.isPrimary || g.perSubjectMax) && g.subjectMaxes && g.subjectMaxes[s] != null) ? Number(g.subjectMaxes[s]) : g.max;
        if (!g.isPrimary && !g.perSubjectMax && isSplit && /^SA-[12]$/.test(g.bucket) && (s === "Physics" || s === "Biology")) {
          if (g.component === "EX" || g.component === "Exam" || g.component === "Summative Exam") {
            colMax = 40;
          } else if (g.component === "IN" || g.component === "Int" || g.component === "Internal Marks") {
            colMax = 10;
          }
        }
        return { key: s, label: (g.isPrimary || g.perSubjectMax) ? (s + " (" + colMax + ")") : s, max: colMax };
      });
    } else {
      cols = g.indicators.map(function (i) { return { key: i.key, label: i.label, max: i.max }; });
    }
    if (locked) html += '<div class="ex-lock"><i class="material-icons">lock</i>Locked — unlock to edit.</div>';
    html += '<div class="ex-note" style="margin-bottom:10px;"><b>' + esc(g.className) + "</b> — " + esc(g.bucketLabel || g.bucket) + " · " + esc(g.componentLabel || (g.mode === "holistic" ? "Holistic Indicators" : "")) + "</div>";
    html += '<div class="ex-tablewrap"><table class="ex-table"><thead><tr><th class="name">Roll · Student</th>';
    cols.forEach(function (c) { html += "<th>" + esc(c.label) + "</th>"; });
    html += "</tr></thead><tbody>";
    var dis = locked ? "disabled" : "";
    g.rows.forEach(function (r) {
      html += '<tr data-id="' + esc(r.id) + '" data-name="' + esc(r.name) + '"><td class="name">' + esc(r.roll) + " · " + esc(r.name) + "</td>";
      cols.forEach(function (c) {
        var cell = r.cells[c.key] || { scored: "" };
        if (g.mode === "academic") {
          html += '<td class="' + (cell.absent ? "abscell" : "") + '" data-col="' + esc(c.key) + '" data-max="' + c.max + '"><input class="ex-in" type="text" inputmode="decimal" value="' + (cell.absent ? "Ab" : esc(cell.scored)) + '" ' + (cell.absent ? 'data-abs="1"' : "") + " " + dis + "></td>";
        } else {
          var v = cell.scored; v = (v == null ? "" : v);
          html += '<td data-col="' + esc(c.key) + '"><input class="ex-in" type="number" min="0" ' + (c.max ? 'max="' + c.max + '"' : "") + ' step="0.5" value="' + esc(v) + '" ' + dis + "></td>";
        }
      });
      html += "</tr>";
    });
    html += "</tbody></table></div><div class='ex-actbar'>";
    html += '<button class="btn btn-success mk-saveall" style="width:auto;padding:11px 18px;" ' + (locked ? "disabled" : "") + '><i class="material-icons" style="color:#fff;">save</i> Save All</button>';
    html += '<button class="ex-abtn ' + (locked ? "accent" : "") + ' mk-togglelock"><i class="material-icons">' + (locked ? "lock_open" : "lock") + "</i>" + (locked ? " Unlock" : " Lock") + "</button>";
    if (g.mode === "academic") html += '<span class="ex-note">Type <b>Ab</b> in a cell for absent. Blank = not entered.</span>';
    html += "</div>";
    host.innerHTML = html;
    Array.prototype.forEach.call(host.querySelectorAll('td[data-abs="1"] .ex-in, .ex-in'), function (inp) {
      inp.addEventListener("focus", function () { var td = inp.closest("td"); if (td && td.getAttribute("data-abs") === "1") { inp.value = ""; td.removeAttribute("data-abs"); } });
    });
    var sb = host.querySelector(".mk-saveall");
    if (sb) sb.addEventListener("click", function () {
      var entries = [];
      Array.prototype.forEach.call(host.querySelectorAll("tbody tr"), function (tr) {
        var id = tr.getAttribute("data-id"), name = tr.getAttribute("data-name");
        Array.prototype.forEach.call(tr.querySelectorAll("td[data-col]"), function (td) {
          var col = td.getAttribute("data-col"), inp = td.querySelector(".ex-in"), raw = String(inp.value).trim();
          var absent = /^ab$/i.test(raw) || td.getAttribute("data-abs") === "1";
          var en = { id: id, name: name, bucket: g.bucket, component: "", subject: "", scored: "", absent: false };
          if (g.mode === "academic") { en.component = g.component; en.subject = col; en.max = td.getAttribute("data-max"); en.absent = absent; if (!absent) en.scored = raw; }
          else { en.component = col; en.scored = raw; }
          entries.push(en);
        });
      });
      sb.disabled = true; sb.innerHTML = '<i class="material-icons" style="color:#fff;">sync</i> Saving…';
      P.api("marksSaveBulk", [{ className: g.className, entries: entries, enteredBy: user, isManagement: true }]).then(function (res) {
        toast((res && res.message) || (res && res.success ? "Saved" : "Failed"), res && res.success ? "ok" : "err");
      }).catch(function (e) { toast("Error: " + (e.message || e), "err"); }).finally(function () { sb.disabled = false; sb.innerHTML = '<i class="material-icons" style="color:#fff;">save</i> Save All'; });
    });
    var lb = host.querySelector(".mk-togglelock");
    if (lb) lb.addEventListener("click", function () {
      var willLock = !g.locked;
      if (!confirm((willLock ? "Lock" : "Unlock") + " " + g.className + " · " + (g.bucketLabel || g.bucket) + (g.isPrimary ? " for all primary marks-entry teachers?" : (g.perSubjectMax ? " for all Mid Term marks-entry teachers?" : " for ALL teachers (academic + holistic)?")))) return;
      P.api("marksSetLock", [g.className, g.bucket, willLock, user]).then(function () { if (onLockToggled) onLockToggled(); }).catch(function (e) { toast("Error: " + (e.message || e), "err"); });
    });
  }

  // holistic single-parameter entry (teacher, or admin preview)
  function renderHolistic(g, hostId, user, isMgmt, refresh) {
    var host = $(hostId), auto = !!g.automatic, viewOnly = !!g.locked, html = "";
    html += '<div class="ex-note" style="margin-bottom:10px;"><b>' + esc(g.className) + "</b> · " + esc(g.bucket) + " · " + esc(g.parameter) + ' <span style="color:var(--text-muted);">max ' + esc(g.max) + "</span>";
    if (auto) html += ' <span class="ex-autobadge"><i class="material-icons">bolt</i>Auto from attendance</span>';
    html += "</div>";
    if (viewOnly) html += '<div class="ex-lock"><i class="material-icons">lock</i>Locked — view only. Contact management to change.</div>';
    else if (auto) html += '<div class="ex-lock"><i class="material-icons">info</i>Attendance &amp; Punctuality is calculated automatically. Review and Save.</div>';
    html += '<div class="ex-entrylist">';
    g.rows.forEach(function (r) {
      var over = (!auto && r.scored !== "" && r.scored != null && Number(r.scored) > Number(g.max));
      var dis = (auto || viewOnly) ? "disabled" : "";
      html += '<div class="ex-entryrow ' + (over ? "over" : "") + '" data-id="' + esc(r.id) + '" data-name="' + esc(r.name) + '" data-roll="' + esc(r.roll) + '">' +
        '<div class="ex-einfo"><span class="ex-eroll">' + esc(r.roll) + '</span><span class="ex-ename">' + esc(r.name) + "</span></div>" +
        '<div class="ex-ectrl"><input class="ex-in hol-mark" type="number" inputmode="decimal" min="0" max="' + g.max + '" step="0.5" value="' + esc(r.scored) + '" ' + dis + '><span class="ex-emax">/ ' + esc(g.max) + "</span></div></div>";
    });
    html += "</div><div class='ex-actbar'>";
    if (!viewOnly) html += '<button class="btn btn-success hol-save" style="width:auto;padding:11px 18px;"><i class="material-icons" style="color:#fff;">save</i> Save Marks</button>';
    html += '<span class="ex-note">' + (viewOnly ? "Locked — view only." : (auto ? "Auto-filled from attendance." : "Blank = not entered. Score out of " + esc(g.max) + ".")) + "</span></div>";
    host.innerHTML = html;
    Array.prototype.forEach.call(host.querySelectorAll(".hol-mark"), function (inp) { if (!auto && !viewOnly) inp.addEventListener("input", function () { overFlag(inp, g.max); }); });
    var sb = host.querySelector(".hol-save");
    if (sb) sb.addEventListener("click", function () {
      var entries = [], over = 0;
      Array.prototype.forEach.call(host.querySelectorAll(".ex-entryrow"), function (row) {
        var inp = row.querySelector(".hol-mark"), val = inp ? inp.value : "";
        if (!g.automatic && val !== "" && Number(val) > Number(g.max)) over++;
        entries.push({ id: row.getAttribute("data-id"), name: row.getAttribute("data-name"), roll: row.getAttribute("data-roll"), scored: val });
      });
      if (over > 0) { toast(over + " mark" + (over > 1 ? "s" : "") + " exceed the max (" + g.max + "). Fix the red ones.", "err"); return; }
      sb.disabled = true; sb.innerHTML = '<i class="material-icons" style="color:#fff;">sync</i> Saving…';
      P.api("saveHolisticMarks", [{ className: g.className, bucket: g.bucket, parameter: g.parameter, entries: entries, enteredBy: user, isManagement: !!isMgmt }]).then(function (res) {
        toast((res && res.message) || (res && res.success ? "Saved" : "Failed"), res && res.success ? "ok" : "err");
        if (res && res.success && refresh) refresh();
      }).catch(function (e) { toast("Error: " + (e.message || e), "err"); }).finally(function () { sb.disabled = false; sb.innerHTML = '<i class="material-icons" style="color:#fff;">save</i> Save Marks'; });
    });
  }

  /* ---- mount: TEACHER marks tab (academic <-> holistic toggle) ---- */
  function mountTeacherMarks(hostId, user) {
    var host = $(hostId);
    host.innerHTML =
      '<div class="ex-modeseg" id="mkModeSeg">' +
        '<button class="active" data-m="academic"><i class="material-icons">calculate</i> Academic</button>' +
        '<button data-m="holistic"><i class="material-icons">emoji_people</i> Holistic</button>' +
      '</div>' +
      '<div id="mkAcad">' +
        '<div class="ex-toolbar ex-teacher-mk-toolbar">' +
          '<div class="ex-field"><label>Class</label><select id="mkTClass"><option value="">Loading…</option></select></div>' +
          '<div class="ex-field"><label>Assessment</label><select id="mkTBucket" disabled><option value="">Pick class first…</option></select></div>' +
          '<div class="ex-field"><label>Subject</label><select id="mkTSubject" disabled><option value="">Pick assessment first…</option></select></div>' +
          '<div class="ex-field"><label>Component / Exam</label><select id="mkTComponent" disabled><option value="">Pick subject first…</option></select></div>' +
        '</div><div id="mkTHost"><div class="ex-empty"><i class="material-icons">fact_check</i>Pick a completed exam to enter marks.</div></div>' +
      '</div>' +
      '<div id="mkHol" style="display:none;">' +
        '<div class="ex-toolbar">' +
          '<div class="ex-field"><label>Class</label><select id="mkHClass"><option value="">Loading…</option></select></div>' +
          '<div class="ex-field"><label>Assessment</label><select id="mkHBucket" disabled><option value="">Pick a class first…</option></select></div>' +
          '<div class="ex-field"><label>Parameter</label><select id="mkHParam" disabled><option value="">Pick an assessment…</option></select></div>' +
        '</div><div id="mkHHost"><div class="ex-empty"><i class="material-icons">emoji_people</i>Pick a class, assessment and parameter.</div></div>' +
      '</div>';

    var st = { opts: null, holParams: [], holCur: null, holInit: false, holCls: "", holBucket: "" };
    Array.prototype.forEach.call(host.querySelectorAll("#mkModeSeg button"), function (b) {
      b.addEventListener("click", function () { switchMode(b.getAttribute("data-m")); });
    });
    function switchMode(m) {
      var isHol = m === "holistic";
      $("mkAcad").style.display = isHol ? "none" : "block";
      $("mkHol").style.display = isHol ? "block" : "none";
      Array.prototype.forEach.call(host.querySelectorAll("#mkModeSeg button"), function (b) { b.classList.toggle("active", b.getAttribute("data-m") === m); });
      if (isHol && !st.holInit) { st.holInit = true; holInit(); }
    }

    P.api("marksGetTeacherExamOptions", [user], { text: "Loading your exams…" }).then(function (res) {
      st.opts = res || { classes: [], options: {} };
      var sel = $("mkTClass"), cs = st.opts.classes || [];
      if (!cs.length) { sel.innerHTML = '<option value="">No completed exams yet</option>'; empty("mkTHost", "No completed exams awaiting marks entry. A subject appears here once its exam date has passed.", "task_alt"); return; }
      sel.innerHTML = '<option value="">Select class…</option>' + cs.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + "</option>"; }).join("");
    }).catch(function (e) { empty("mkTHost", esc(e.message || e), "error_outline"); });

    $("mkTClass").addEventListener("change", function () {
      var cls = this.value;
      var bSel = $("mkTBucket"), sSel = $("mkTSubject"), cSel = $("mkTComponent");
      empty("mkTHost", "Pick an assessment and subject to enter marks.", "fact_check");
      sSel.disabled = true; sSel.innerHTML = '<option value="">Pick assessment first…</option>';
      cSel.disabled = true; cSel.innerHTML = '<option value="">Pick subject first…</option>';
      if (!cls) {
        bSel.disabled = true; bSel.innerHTML = '<option value="">Pick class first…</option>';
        return;
      }
      var opts = (st.opts.options || {})[cls] || [];
      if (!opts.length) {
        bSel.disabled = true; bSel.innerHTML = '<option value="">No completed exams for this class</option>';
        return;
      }
      var buckets = [];
      opts.forEach(function (o) {
        var b = o.bucket;
        var existing = buckets.find(function (x) { return x.name === b; });
        if (!existing) {
          buckets.push({ name: b, label: o.bucketLabel || b, locked: !!o.locked, gated: !!o.gated });
        }
      });
      bSel.disabled = false;
      bSel.innerHTML = '<option value="">Select assessment…</option>' + buckets.map(function (b) {
        return '<option value="' + esc(b.name) + '">' + esc(b.label || b.name) + (b.locked ? " 🔒 (Locked)" : " 🔓 (Open)") + (b.gated ? " [gated]" : "") + "</option>";
      }).join("");
    });

    $("mkTBucket").addEventListener("change", function () {
      var cls = $("mkTClass").value, bucket = this.value;
      var sSel = $("mkTSubject"), cSel = $("mkTComponent");
      empty("mkTHost", "Pick a subject to enter marks.", "fact_check");
      cSel.disabled = true; cSel.innerHTML = '<option value="">Pick subject first…</option>';
      if (!cls || !bucket) {
        sSel.disabled = true; sSel.innerHTML = '<option value="">Pick assessment first…</option>';
        return;
      }
      var opts = ((st.opts.options || {})[cls] || []).filter(function (o) { return o.bucket === bucket; });
      var subjects = [];
      opts.forEach(function (o) {
        if (subjects.indexOf(o.subject) === -1) subjects.push(o.subject);
      });
      sSel.disabled = false;
      sSel.innerHTML = '<option value="">Select subject…</option>' + subjects.map(function (s) {
        return '<option value="' + esc(s) + '">' + esc(s) + "</option>";
      }).join("");
      if (subjects.length === 1) {
        sSel.value = subjects[0];
        sSel.dispatchEvent(new Event("change"));
      }
    });

    $("mkTSubject").addEventListener("change", function () {
      var cls = $("mkTClass").value, bucket = $("mkTBucket").value, subj = this.value;
      var cSel = $("mkTComponent");
      empty("mkTHost", "Pick a component to enter marks.", "fact_check");
      if (!cls || !bucket || !subj) {
        cSel.disabled = true; cSel.innerHTML = '<option value="">Pick subject first…</option>';
        return;
      }
      var opts = ((st.opts.options || {})[cls] || []).filter(function (o) {
        return o.bucket === bucket && o.subject === subj;
      });
      cSel.disabled = false;
      cSel.innerHTML = '<option value="">Select component…</option>' + opts.map(function (o) {
        var cleanComp = o.label.replace(/^.*?·\s*.*?·\s*/, "") || o.component;
        return '<option value="' + esc(o.component) + '">' + esc(cleanComp) + (o.locked ? " 🔒" : "") + "</option>";
      }).join("");
      if (opts.length === 1) {
        cSel.value = opts[0].component;
        cSel.dispatchEvent(new Event("change"));
      }
    });

    $("mkTComponent").addEventListener("change", function () {
      var cls = $("mkTClass").value, bucket = $("mkTBucket").value, subj = $("mkTSubject").value, comp = this.value;
      if (!cls || !bucket || !subj || !comp) return;
      var o = (((st.opts.options || {})[cls] || [])).find(function (x) {
        return x.bucket === bucket && x.subject === subj && x.component === comp;
      });
      if (!o) return;
      loading("mkTHost", "Loading students…");
      P.api("marksGetGrid", [o.className, o.subject, o.bucket, o.component]).then(function (g) {
        renderSingle(g, "mkTHost", false, user, refreshT);
      }).catch(function (e) {
        empty("mkTHost", esc(e.message || e), "error_outline");
      });
    });
    function refreshT() { $("mkTComponent").dispatchEvent(new Event("change")); }

    function holInit() {
      P.api("marksGetHighSchoolClasses", []).then(function (cs) {
        cs = cs || []; $("mkHClass").innerHTML = '<option value="">Select class…</option>' + cs.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + "</option>"; }).join("");
      }).catch(function () { $("mkHClass").innerHTML = '<option value="">Error</option>'; });
      $("mkHClass").addEventListener("change", holClassChanged);
      $("mkHBucket").addEventListener("change", holBucketChanged);
      $("mkHParam").addEventListener("change", holParamChanged);
    }
    function holClassChanged() {
      var cls = $("mkHClass").value, bSel = $("mkHBucket"), pSel = $("mkHParam");
      pSel.disabled = true; pSel.innerHTML = '<option value="">Pick an assessment…</option>';
      empty("mkHHost", "Pick an assessment and parameter.", "emoji_people");
      if (!cls) { bSel.disabled = true; bSel.innerHTML = '<option value="">Pick a class first…</option>'; return; }
      bSel.disabled = true; bSel.innerHTML = '<option value="">Loading…</option>';
      P.api("getHolisticBuckets", [cls]).then(function (res) {
        var bl = (res && res.buckets) || [];
        if (!bl.length) { bSel.innerHTML = '<option value="">No assessments open yet</option>'; return; }
        bSel.disabled = false;
        bSel.innerHTML = bl.map(function (b) { return '<option value="' + esc(b.bucket) + '">' + esc(b.bucket) + (b.locked ? " \uD83D\uDD12" : "") + "</option>"; }).join("");
        if (res.activeBucket) bSel.value = res.activeBucket;
        holBucketChanged();
      }).catch(function () { bSel.innerHTML = '<option value="">Error</option>'; });
    }
    function holBucketChanged() {
      var cls = $("mkHClass").value, bucket = $("mkHBucket").value, pSel = $("mkHParam");
      empty("mkHHost", "Pick a parameter.", "emoji_people");
      if (!cls || !bucket) { pSel.disabled = true; pSel.innerHTML = '<option value="">Pick an assessment…</option>'; return; }
      pSel.disabled = true; pSel.innerHTML = '<option value="">Loading…</option>';
      P.api("getHolisticAssignments", [user, cls, bucket]).then(function (res) {
        var params = (res && res.parameters) || [];
        st.holParams = params; st.holCls = cls; st.holBucket = bucket;
        if (!params.length) {
          var msg = "No holistic parameters assigned to you for " + bucket + ".";
          if (res && res.hasAnyAssignment) { var others = (res.teacherBuckets || []).map(function (tb) { return tb.bucket; }); msg = "Your parameters are under: " + others.join(", ") + "."; }
          pSel.innerHTML = '<option value="">None for ' + esc(bucket) + '</option>';
          empty("mkHHost", esc(msg), "info"); return;
        }
        pSel.disabled = false;
        pSel.innerHTML = '<option value="">Select parameter…</option>' + params.map(function (pp, i) { return '<option value="' + i + '">' + esc(pp.parameter) + (pp.automatic ? " (auto)" : "") + "</option>"; }).join("");
      }).catch(function (e) { pSel.innerHTML = '<option value="">Error</option>'; empty("mkHHost", esc(e.message || e), "error_outline"); });
    }
    function holParamChanged() {
      var idx = $("mkHParam").value; if (idx === "") return;
      var pp = (st.holParams || [])[+idx]; if (!pp) return;
      loading("mkHHost", "Loading students…");
      if (pp.parameter === "Height & Weight") {
        P.api("progressGetClassData", [st.holCls, st.holBucket], { overlay: false }).then(function (data) {
          var rows = ((data && data.students) || []).map(function (student, index) {
            var height = student.heightCm || student.height || "", weight = student.weightKg || student.weight || "";
            var bmi = height && weight ? (Number(weight) / Math.pow(Number(height) / 100, 2)).toFixed(1) : "&ndash;";
            return '<div class="hw-entryrow" data-id="' + esc(student.id || student.studentId || '') + '" data-name="' + esc(student.name || '') + '"><div class="hw-student"><b>' + esc(student.roll || index + 1) + '</b><span>' + esc(student.name || '') + '</span></div><div class="hw-inputs"><label>Height (cm)<input class="ex-in hw-height" type="number" inputmode="decimal" min="50" max="220" step="0.1" value="' + esc(height) + '"></label><label>Weight (kg)<input class="ex-in hw-weight" type="number" inputmode="decimal" min="10" max="200" step="0.1" value="' + esc(weight) + '"></label><label>BMI<span class="hw-bmi">' + bmi + '</span></label></div></div>';
          }).join('');
          $("mkHHost").innerHTML = '<div class="hw-entrylist">' + rows + '</div><div class="ex-actbar"><button class="btn btn-success" id="hwSave"><i class="material-icons" style="color:#fff">save</i> Save Height & Weight</button></div>';
          function calculate(row) { var h = Number(row.querySelector('.hw-height').value), w = Number(row.querySelector('.hw-weight').value); row.querySelector('.hw-bmi').textContent = h > 0 && w > 0 ? (w / Math.pow(h / 100, 2)).toFixed(1) : '–'; }
          Array.prototype.forEach.call($("mkHHost").querySelectorAll('.hw-entryrow'), function (row) { row.querySelector('.hw-height').addEventListener('input', function () { calculate(row); }); row.querySelector('.hw-weight').addEventListener('input', function () { calculate(row); }); });
          $("hwSave").addEventListener('click', function () {
            var entries = Array.prototype.map.call($("mkHHost").querySelectorAll('.hw-entryrow'), function (row) { return { id: row.getAttribute('data-id'), name: row.getAttribute('data-name'), heightCm: row.querySelector('.hw-height').value, weightKg: row.querySelector('.hw-weight').value, bmi: row.querySelector('.hw-bmi').textContent }; });
            P.api("saveHolisticHealthData", [{ className: st.holCls, bucket: st.holBucket, entries: entries, enteredBy: user }]).then(function (res) { toast((res && res.message) || "Height and weight saved.", res && res.success === false ? "err" : "ok"); }).catch(function (e) { toast("Error: " + (e.message || e), "err"); });
          });
        }).catch(function (e) { empty("mkHHost", esc(e.message || e), "error_outline"); });
        return;
      }
      P.api("getHolisticStudents", [st.holCls, st.holBucket, pp.parameter]).then(function (g) {
        renderHolistic(g, "mkHHost", user, false, function () { holParamChanged(); });
      }).catch(function (e) { empty("mkHHost", esc(e.message || e), "error_outline"); });
    }

    /* open the Academic entry grid straight on one class / assessment / subject (used by the "Marks" chips) */
    function jump(cls, bucket, subj, comp) {
      var tries = 0;
      (function go() {
        if (!st.opts) { if (tries++ < 50) setTimeout(go, 150); return; }
        switchMode("academic");
        var fire = function (id, v) { var el = $(id); if (!el) return false; el.value = v; el.dispatchEvent(new Event("change")); return el.value === v; };
        if (!fire("mkTClass", cls)) return;
        if (!fire("mkTBucket", bucket)) return;
        if (!fire("mkTSubject", subj)) return;
        if (comp) fire("mkTComponent", comp);
      })();
    }
    return { jump: jump };
  }

  /* ---- mount: ADMIN marks tab (class-wide grid, all subjects at once) ---- */
  function mountAdminMarks(hostId, user) {
    var host = $(hostId);
    host.innerHTML =
      '<div class="ex-toolbar">' +
        '<div class="ex-field"><label>Class</label><select id="mkAClass"><option value="">Loading…</option></select></div>' +
        '<div class="ex-field"><label>Exam / Assessment</label><select id="mkAExam" disabled><option value="">Pick a class first…</option></select></div>' +
      '</div>' +
      '<div id="mkAHolControls"></div>' +
      '<div id="mkAHost"><div class="ex-empty"><i class="material-icons">grid_on</i>Pick a class and exam to enter all subjects at once.</div></div>';

    P.api("marksGetAcademicClasses", []).then(function (cs) {
      cs = cs || []; $("mkAClass").innerHTML = '<option value="">Select class…</option>' + cs.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + "</option>"; }).join("");
    }).catch(function () { $("mkAClass").innerHTML = '<option value="">Error</option>'; });

    $("mkAClass").addEventListener("change", function () {
      var cls = this.value, ex = $("mkAExam");
      empty("mkAHost", "Pick an exam to load all subjects.", "grid_on");
      $("mkAHolControls").innerHTML = "";
      if (!cls) { ex.disabled = true; ex.innerHTML = '<option value="">Pick a class first…</option>'; return; }
      ex.disabled = true; ex.innerHTML = '<option value="">Loading…</option>';
      P.api("marksGetAdminExamOptions", [cls]).then(function (opts) {
        opts = opts || []; ex.disabled = false;
        ex.innerHTML = '<option value="">Select exam…</option>' + opts.map(function (o) { return '<option value="' + esc(o.bucket) + "|" + esc(o.component) + '">' + esc(o.label) + "</option>"; }).join("");
      });
    });
    $("mkAExam").addEventListener("change", function () {
      var cls = $("mkAClass").value, v = this.value; if (!cls || !v) return;
      var p = v.split("|"), bucket = p[0], comp = p[1];
      $("mkAHolControls").innerHTML = "";
      loading("mkAHost", "Loading marks…");
      P.api("marksGetClassGrid", [cls, bucket, comp]).then(function (g) {
        renderClassGrid(g, "mkAHost", user, function () { $("mkAExam").dispatchEvent(new Event("change")); });
        renderAdminHolControls(cls, bucket, comp, user, !!g.isPrimary, g.bucketLabel);
      }).catch(function (e) { empty("mkAHost", esc(e.message || e), "error_outline"); });
    });
  }

  function renderAdminHolControls(cls, bucket, comp, user, isPrimary, bucketLabel) {
    var visibleBucket = (isPrimary || bucket === "MT") ? (bucketLabel || bucket) : bucket;
    var isSABucket = String(bucket).indexOf("SA") === 0;
    var box = $("mkAHolControls");
    box.innerHTML =
      '<div class="ex-lock" style="justify-content:space-between;flex-wrap:wrap;gap:10px;">' +
      '<span><i class="material-icons" style="vertical-align:middle;color:var(--accent);">lock</i> Lock controls · <b>' + esc(cls) + " · " + esc(visibleBucket) + "</b> <span style=\"color:var(--text-muted);\">(" + (isPrimary ? "locks primary academic marks" : "locks academic + holistic together") + ")</span></span>" +
      '<span style="display:flex;gap:8px;flex-wrap:wrap;">' +
      (comp === "HOLISTIC" && !isSABucket ? '<button class="ex-abtn accent" id="mkHARun"><i class="material-icons">bolt</i> Auto-fill Attendance</button>' : "") +
      '<button class="ex-abtn" id="mkHALock"><i class="material-icons">lock</i> Lock</button>' +
      '<span id="mkHAStatus" class="ex-status draft" style="align-self:center;">…</span></span></div>';
    refreshLockState();
    var run = $("mkHARun"); if (run) run.addEventListener("click", function () {
      if (!confirm("Auto-fill Attendance & Punctuality for " + cls + " · " + bucket + " from attendance %?")) return;
      run.disabled = true; run.innerHTML = '<i class="material-icons">sync</i> Running…';
      P.api("runHolisticAutoAttendance", [cls, bucket, user]).then(function (res) {
        toast((res && res.message) || (res && res.success ? "Done" : "Failed"), res && res.success ? "ok" : "err");
        $("mkAExam").dispatchEvent(new Event("change"));
      }).catch(function (e) { run.disabled = false; run.innerHTML = '<i class="material-icons">bolt</i> Auto-fill Attendance'; toast("Error: " + (e.message || e), "err"); });
    });
    $("mkHALock").addEventListener("click", function () {
      var willLock = $("mkHALock").getAttribute("data-locked") !== "1";
      if (!confirm((willLock ? "Lock " : "Unlock ") + cls + " · " + visibleBucket + "?" + (willLock ? " This blocks teacher edits until unlocked." : ""))) return;
      P.api("marksSetLock", [cls, bucket, willLock, user]).then(function () { toast((willLock ? "Locked " : "Unlocked ") + visibleBucket, "ok"); refreshLockState(); }).catch(function (e) { toast("Error: " + (e.message || e), "err"); });
    });
    function refreshLockState() {
      P.api("getHolisticLockState", [cls, bucket], { overlay: false }).then(function (s) {
        var badge = $("mkHAStatus"), lockBtn = $("mkHALock"); if (!badge) return;
        var locked = !!(s && s.locked), manual = !!(s && s.manualLocked);
        badge.className = "ex-status " + (locked ? "psyl" : "sched"); badge.textContent = locked ? "Locked" : "Open";
        lockBtn.setAttribute("data-locked", manual ? "1" : "0");
        lockBtn.innerHTML = '<i class="material-icons">' + (manual ? "lock_open" : "lock") + "</i>" + (manual ? " Unlock" : " Lock");
      }).catch(function () {});
    }
  }

  /* =======================================================================
     ADMIN — Examinations Management
     ======================================================================= */
  function bootAdmin() {
    var st = { tab: "overview", editingRow: null, pickLessons: [], presets: [], marksMounted: false, locksLoaded: false, reportData: null, holisticMounted: false, lockMatrix: null, lastScheduleRows: [] };

    $("view").innerHTML = shell();
    bindTabs();
    loadKpis();
    initCalendar();

    // Track mobile state for responsive re-rendering of overview
    var _lastWasMobile = (window.innerWidth || document.documentElement.clientWidth || 0) <= 900;
    window.addEventListener("resize", function () {
      var mob = (window.innerWidth || document.documentElement.clientWidth || 0) <= 900;
      if (mob !== _lastWasMobile) {
        _lastWasMobile = mob;
        // Re-render the current calendar if on overview tab
        if (st.tab === "overview") {
          var m = $("exCalMonth");
          if (m && m.value) {
            var p = m.value.split("-"), yy = +p[0], mm = +p[1];
            P.api("getAdminExamCalendarPayload", [m.value], { overlay: false }).then(function (pl) {
              var events = (pl && pl.events) || {};
              renderCal(events, yy, mm);
              var mobGrid = $("exCalGridMob");
              if (mobGrid) renderCal(events, yy, mm, mobGrid);
            }).catch(function () {});
          }
        }
      }
    });

    function shell() {
      return '<div class="card wide-card">' +
        '<div class="mod-head"><div><span class="eyebrow">Management</span><h2 style="margin-bottom:4px;">Examinations Management</h2>' +
        '<p class="view-description" style="margin:0;">Schedule exams, add syllabus, enter marks, control locks and generate tabulation reports.</p></div>' +
        '<button class="btn btn-warning-action" id="exNewBtn" style="width:auto;padding:10px 16px;"><i class="material-icons" style="color:#fff;">add</i> New Exam</button></div>' +
        '<div class="ex-mob-mode-seg" id="exMobModeSeg">' +
          '<button type="button" class="ex-mob-mode-btn active" id="exMobUpcomingBtn" data-m="upcoming"><i class="material-icons">event_upcoming</i> Upcoming</button>' +
          '<button type="button" class="ex-mob-mode-btn" id="exMobProgressBtn" data-m="progress"><i class="material-icons">school</i> Progress Report</button>' +
          '<button type="button" class="ex-mob-mode-btn" id="exMobClassTestBtn" data-m="classtest"><i class="material-icons">quiz</i> Class Test</button>' +
        '</div>' +
        '<div class="ex-kpis" id="exKpis"></div>' +
        '<div class="ex-mob-tab-wrap">' +
          '<select id="exMobTabSelect" class="ex-mob-tab-select">' +
            '<option value="overview">📅 Overview & Upcoming</option>' +
            '<option value="schedule">📋 Exam Schedule</option>' +
            '<option value="marks">✍️ Marks Entry</option>' +
            '<option value="locks">🔒 Locks</option>' +
            '<option value="reports">📊 Reports</option>' +
            '<option value="holistic">🌟 Holistic</option>' +
            '<option value="halltickets">🎫 Hall Tickets</option>' +
          '</select>' +
        '</div>' +
        '<div class="ex-tabs" id="exTabs">' +
          '<button class="active" data-t="overview"><i class="material-icons">calendar_month</i> Overview</button>' +
          '<button data-t="schedule"><i class="material-icons">edit_calendar</i> Schedule</button>' +
          '<button data-t="marks"><i class="material-icons">edit_note</i> Marks Entry</button>' +
          '<button data-t="locks"><i class="material-icons">lock</i> Locks</button>' +
          '<button data-t="reports"><i class="material-icons">description</i> Reports</button><button data-t="holistic"><i class="material-icons">emoji_people</i> Holistic</button>' +
          '<button data-t="halltickets"><i class="material-icons">confirmation_number</i> Hall Tickets</button>' +
        '</div>' +
        '<div id="exPaneOverview">' + overviewPane() + '</div>' +
        '<div id="exPaneSchedule" style="display:none;"></div>' +
        '<div id="exPaneMarks" style="display:none;"></div>' +
        '<div id="exPaneLocks" style="display:none;"></div>' +
        '<div id="exPaneReports" style="display:none;"></div><div id="exPaneHolistic" style="display:none;"></div>' +
        '<div id="exPaneHalltickets" style="display:none;"></div>' +
        '</div>' + formModal() + sylModal() + dayModal() + pickModal() + lockManagerModal();
    }
    var rawUpcomingItems = [];
    var mobProgClasses = [], mobProgBuckets = [], mobProgClassData = null, mobProgSelectedStudent = null;
    var mobCTClasses = [], mobCTOptions = [], mobCTData = null, mobCTSelectedStudent = null;

    function overviewPane() {
      return '<div class="ex-desktop-overview">' +
        '<div class="ex-caltoolbar"><h3 id="exCalLabel">—</h3>' +
          monthNavHtml("exCalMonth") + '</div>' +
        '</div>' +
        '<div class="cal-head"><div>Sun</div><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div></div>' +
        '<div class="cal-grid" id="exCalGrid" style="gap:6px;"></div>' +
      '</div>' +
      '<div class="ex-mobile-overview">' +
        '<div id="exMobUpcomingWrap">' +
        '<div style="font-size:13.5px;font-weight:800;color:var(--maroon);margin:6px 0 10px;display:flex;align-items:center;gap:6px;">' +
          '<i class="material-icons" style="font-size:18px;">event_upcoming</i> Upcoming & Scheduled Examinations' +
        '</div>' +
        '<div class="ex-mob-filter-strip">' +
          '<div class="ex-mob-filter-box"><label>Exam Type</label><select id="exMobFilterExam" class="mob-select"><option value="">All Exams</option></select></div>' +
          '<div class="ex-mob-filter-box"><label>Class</label><select id="exMobFilterClass" class="mob-select"><option value="">All Classes</option></select></div>' +
        '</div>' +
        '<div id="exMobUpcomingList"><div class="ex-loading"><i class="material-icons">sync</i>Loading upcoming exams…</div></div>' +
      '</div>' +
      '<div id="exMobProgressWrap" style="display:none;">' +
        '<div class="ex-mob-prog-controls">' +
          '<div class="ex-mob-filter-strip">' +
            '<div class="ex-mob-filter-box"><label>Class</label><select id="exMobProgClass" class="mob-select"><option value="">Select class…</option></select></div>' +
            '<div class="ex-mob-filter-box"><label>Assessment</label><select id="exMobProgBucket" class="mob-select"><option value="">Select exam…</option></select></div>' +
          '</div>' +
          '<div style="position:relative;margin-bottom:10px;">' +
            '<i class="material-icons" style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:#94a3b8;font-size:18px;pointer-events:none;">search</i>' +
            '<input type="search" id="exMobProgStudentSearch" class="mob-search" style="width:100%!important;height:38px!important;padding:6px 10px 6px 34px!important;border:1px solid #cbd5e1!important;border-radius:10px!important;font-size:13px!important;background:#fff!important;box-sizing:border-box!important;" placeholder="Search student name or roll…">' +
          '</div>' +
        '</div>' +
        '<div id="exMobProgBody"><div class="ex-empty" style="padding:20px 14px;"><i class="material-icons">fact_check</i>Select a Class and Assessment above to view student marks &amp; progress reports.</div></div>' +
      '</div>' +
      '<div id="exMobClassTestWrap" style="display:none;">' +
        '<div class="ex-mob-prog-controls">' +
          '<div class="ex-mob-filter-strip">' +
            '<div class="ex-mob-filter-box"><label>Class</label><select id="exMobCTClass" class="mob-select"><option value="">Select class…</option></select></div>' +
            '<div class="ex-mob-filter-box"><label>Class Test</label><select id="exMobCTTest" class="mob-select"><option value="">Select test…</option></select></div>' +
          '</div>' +
          '<div style="position:relative;margin-bottom:10px;">' +
            '<i class="material-icons" style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:#94a3b8;font-size:18px;pointer-events:none;">search</i>' +
            '<input type="search" id="exMobCTSearch" class="mob-search" style="width:100%!important;height:38px!important;padding:6px 10px 6px 34px!important;border:1px solid #cbd5e1!important;border-radius:10px!important;font-size:13px!important;background:#fff!important;box-sizing:border-box!important;" placeholder="Search student name or roll…">' +
          '</div>' +
        '</div>' +
        '<div id="exMobCTBody"><div class="ex-empty" style="padding:20px 14px;"><i class="material-icons">quiz</i>Pick a Class and Class Test above to inspect student marks.</div></div>' +
      '</div>' +
      '<button type="button" class="ex-cal-toggle" id="exMobCalToggle">' +
        '<span><i class="material-icons" style="font-size:16px;vertical-align:middle;margin-right:6px;">calendar_month</i> View Monthly Calendar Grid</span>' +
        '<i class="material-icons" id="exMobCalArrow" style="font-size:18px;">expand_more</i>' +
      '</button>' +
      '<div id="exCalGridWrap" class="ex-cal-grid-wrap">' +
        '<div class="ex-caltoolbar"><h3 id="exCalLabelMob">—</h3>' +
          monthNavHtml("exCalMonthMob") + '</div>' +
        '<div class="cal-head"><div>Sun</div><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div></div>' +
        '<div class="cal-grid" id="exCalGridMob" style="gap:6px;"></div>' +
      '</div>' +
      '</div>';
    }

    /* ---------------- tabs ---------------- */
    function bindTabs() {
      Array.prototype.forEach.call($("exTabs").querySelectorAll("button"), function (b) { b.addEventListener("click", function () { switchTab(b.getAttribute("data-t")); }); });
      var mobSelect = $("exMobTabSelect");
      if (mobSelect) {
        mobSelect.addEventListener("change", function () {
          switchTab(this.value);
        });
      }

      var upBtn = $("exMobUpcomingBtn"), prBtn = $("exMobProgressBtn"), ctBtn = $("exMobClassTestBtn");
      function switchMobMode(mode) {
        if (upBtn) upBtn.classList.toggle("active", mode === "upcoming");
        if (prBtn) prBtn.classList.toggle("active", mode === "progress");
        if (ctBtn) ctBtn.classList.toggle("active", mode === "classtest");
        if ($("exMobUpcomingWrap")) $("exMobUpcomingWrap").style.display = mode === "upcoming" ? "block" : "none";
        if ($("exMobProgressWrap")) $("exMobProgressWrap").style.display = mode === "progress" ? "block" : "none";
        if ($("exMobClassTestWrap")) $("exMobClassTestWrap").style.display = mode === "classtest" ? "block" : "none";
        if (mode === "progress") initMobileProgressReport();
        if (mode === "classtest") initMobileClassTest();
      }
      if (upBtn) upBtn.addEventListener("click", function () { switchMobMode("upcoming"); });
      if (prBtn) prBtn.addEventListener("click", function () { switchMobMode("progress"); });
      if (ctBtn) ctBtn.addEventListener("click", function () { switchMobMode("classtest"); });

      $("exNewBtn").addEventListener("click", openCreate);
      Array.prototype.forEach.call(document.querySelectorAll("[data-close]"), function (b) { b.addEventListener("click", function () { P.closeModal(b.getAttribute("data-close")); }); });
      Array.prototype.forEach.call(document.querySelectorAll(".modal-overlay"), function (m) { m.addEventListener("click", function (e) { if (e.target === m) P.closeModal(m.id); }); });
    }
    function switchTab(t) {
      st.tab = t;
      ["overview", "schedule", "marks", "locks", "reports", "holistic", "halltickets"].forEach(function (x) { $("exPane" + cap(x)).style.display = (x === t) ? "block" : "none"; });
      Array.prototype.forEach.call($("exTabs").querySelectorAll("button"), function (b) { b.classList.toggle("active", b.getAttribute("data-t") === t); });
      var mobSelect = $("exMobTabSelect");
      if (mobSelect && mobSelect.value !== t) mobSelect.value = t;
      if (t === "schedule") initSchedule();
      else if (t === "marks" && !st.marksMounted) { st.marksMounted = true; $("exPaneMarks").innerHTML = ""; mountAdminMarks("exPaneMarks", me); }
      else if (t === "locks") initLocks();
      else if (t === "reports") {
        $("exPaneReports").innerHTML = "";
        initReports();
      }
      else if (t === "holistic" && !st.holisticMounted) { st.holisticMounted = true; initAdminHolistic(); }
      else if (t === "halltickets" && !st.hallTicketsMounted) { st.hallTicketsMounted = true; window.HallTickets.mount($("exPaneHalltickets"), { api: P.api, esc: esc, toast: toast }); }
    }

    /* ---------------- KPIs ---------------- */
    function loadKpis() {
      P.api("getAdminExamSummaryStats", [], { overlay: false }).then(function (s) {
        s = s || {};
        $("exKpis").innerHTML =
          kpi("today", "Today", s.todayCount) + kpi("sched", "Scheduled", s.scheduled) +
          kpi("pdate", "Needs date", s.pendingDate) + kpi("psyl", "No syllabus", s.pendingSyllabus) +
          kpi("done", "Completed", s.completed);
      }).catch(function () {});
    }
    function kpi(cls, label, v) { return '<div class="ex-kpi ' + cls + '"><div class="l">' + label + '</div><div class="v">' + (v || 0) + "</div></div>"; }

    /* ---------------- overview calendar ---------------- */
    function initCalendar() {
      $("exCalMonth").value = P.thisMonth();
      wireMonthNav("exCalMonth", loadCalendar);
      // Mobile calendar
      var mobCalMonth = $("exCalMonthMob");
      if (mobCalMonth) {
        mobCalMonth.value = P.thisMonth();
        wireMonthNav("exCalMonthMob", function (v) { $("exCalMonth").value = v; syncMonthNav("exCalMonth"); loadCalendar(); });
      }
      var toggleBtn = $("exMobCalToggle");
      if (toggleBtn) {
        toggleBtn.addEventListener("click", function () {
          var wrap = $("exCalGridWrap");
          if (wrap) {
            wrap.classList.toggle("open");
            var arrow = $("exMobCalArrow");
            if (arrow) arrow.textContent = wrap.classList.contains("open") ? "expand_less" : "expand_more";
          }
        });
      }
      loadCalendar();
    }
    function loadCalendar() {
      var m = $("exCalMonth").value; if (!m) return;
      var p = m.split("-"), yy = +p[0], mm = +p[1];
      $("exCalLabel").textContent = new Date(yy, mm - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
      // Also update mobile label if visible
      var mobLabel = $("exCalLabelMob");
      if (mobLabel) mobLabel.textContent = new Date(yy, mm - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
      // Keep mobile month picker in sync
      var mobMonth = $("exCalMonthMob");
      if (mobMonth && mobMonth.value !== m) { mobMonth.value = m; syncMonthNav("exCalMonthMob"); }
      $("exCalGrid").innerHTML = '<div class="ex-loading" style="grid-column:span 7;"><i class="material-icons">sync</i></div>';
      var mobGrid = $("exCalGridMob");
      if (mobGrid) mobGrid.innerHTML = '<div class="ex-loading" style="grid-column:span 7;"><i class="material-icons">sync</i></div>';
      P.api("getAdminExamCalendarPayload", [m], { overlay: false }).then(function (pl) {
        if ($("exCalMonth").value !== m) return; // another month was chosen meanwhile
        var events = (pl && pl.events) || {};
        renderCal(events, yy, mm);
        // Also render to mobile grid
        var mobGrid = $("exCalGridMob");
        if (mobGrid) renderCal(events, yy, mm, mobGrid);
      }).catch(function (e) {
        if ($("exCalMonth").value !== m) return;
        $("exCalGrid").innerHTML = '<div class="ex-empty" style="grid-column:span 7;"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>";
        var mobGrid = $("exCalGridMob");
        if (mobGrid) mobGrid.innerHTML = '<div class="ex-empty" style="grid-column:span 7;"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>";
      });
    }
    function renderCal(events, yy, mm, targetGrid) {
      targetGrid = targetGrid || $("exCalGrid");
      if (!targetGrid) return;
      var pad = new Date(yy, mm - 1, 1).getDay(), dim = new Date(yy, mm, 0).getDate(), today = P.todayIso(), html = "";
      for (var i = 0; i < pad; i++) html += '<div class="ex-calcell empty"></div>';
      var upcomingItems = [];
      for (var d = 1; d <= dim; d++) {
        var ds = yy + "-" + String(mm).padStart(2, "0") + "-" + String(d).padStart(2, "0");
        var list = events[ds] || [], isToday = ds === today, mini = "";
        if (list.length) {
          mini = '<span class="ex-calbadge">' + list.length + " exam" + (list.length > 1 ? "s" : "") + "</span>" +
            list.slice(0, 2).map(function (e) { return '<div class="ex-calmini">' + esc(e.gradeLabel || e.grade) + " · " + esc(e.subject) + "</div>"; }).join("") +
            (list.length > 2 ? '<div class="ex-calmini">+' + (list.length - 2) + " more…</div>" : "");
          if (ds >= today) {
            list.forEach(function (e) { upcomingItems.push({ date: ds, e: e }); });
          }
        }
        html += '<div class="ex-calcell ' + (isToday ? "today" : "") + '" data-day="' + ds + '"><div class="ex-calnum">' + d + "</div>" + mini + "</div>";
      }
      targetGrid.innerHTML = html;
      Array.prototype.forEach.call(targetGrid.querySelectorAll(".ex-calcell[data-day]"), function (c) { c.addEventListener("click", function () { openDay(c.getAttribute("data-day")); }); });

      if (targetGrid === $("exCalGrid")) {
        rawUpcomingItems = upcomingItems;
        var examSel = $("exMobFilterExam"), classSel = $("exMobFilterClass");
        if (examSel && classSel) {
          var examsMap = {}, classesMap = {};
          upcomingItems.forEach(function (it) {
            if (it.e.examName) examsMap[it.e.examName] = true;
            var cls = it.e.gradeLabel || it.e.grade;
            if (cls) classesMap[cls] = true;
          });
          var curExam = examSel.value, curClass = classSel.value;
          examSel.innerHTML = '<option value="">All Exams</option>' + Object.keys(examsMap).sort().map(function (n) {
            return '<option value="' + esc(n) + '"' + (n === curExam ? ' selected' : '') + '>' + esc(n) + '</option>';
          }).join("");
          classSel.innerHTML = '<option value="">All Classes</option>' + Object.keys(classesMap).sort().map(function (c) {
            return '<option value="' + esc(c) + '"' + (c === curClass ? ' selected' : '') + '>' + esc(c) + '</option>';
          }).join("");

          examSel.onchange = renderFilteredUpcoming;
          classSel.onchange = renderFilteredUpcoming;
        }
        renderFilteredUpcoming();
      }
    }

    function renderFilteredUpcoming() {
      var upHost = $("exMobUpcomingList");
      if (!upHost) return;
      var selExam = ($("exMobFilterExam") ? $("exMobFilterExam").value : "").trim().toLowerCase();
      var selClass = ($("exMobFilterClass") ? $("exMobFilterClass").value : "").trim().toLowerCase();

      var list = rawUpcomingItems.filter(function (item) {
        var e = item.e;
        if (selExam && String(e.examName || "").trim().toLowerCase() !== selExam) return false;
        if (selClass) {
          var cls = String(e.gradeLabel || e.grade || "").trim().toLowerCase();
          if (cls !== selClass && cls.indexOf(selClass) < 0) return false;
        }
        return true;
      });

      if (!list.length) {
        upHost.innerHTML = '<div class="ex-empty" style="padding:16px;"><i class="material-icons">event_available</i>No examinations found for this selection.</div>';
        return;
      }

      upHost.innerHTML = list.map(function (item) {
        var e = item.e, ds = item.date;
        return '<div class="ex-mob-sch-card">' +
          '<div class="ex-mob-sch-top">' +
            '<div>' +
              '<div class="ex-mob-sch-title">' + esc(e.gradeLabel || e.grade) + ' · ' + esc(e.subject) + '</div>' +
              '<div class="ex-mob-sch-meta">' +
                '<span><i class="material-icons" style="font-size:14px;vertical-align:middle;">event</i> ' + P.prettyDate(ds) + '</span>' +
                '<span><b>' + esc(e.examName) + '</b></span>' +
                (e.marks ? ('<span>Max ' + esc(e.marks) + '</span>') : '') +
              '</div>' +
            '</div>' +
            '<span class="ex-status sched">Scheduled</span>' +
          '</div>' +
          (e.syllabus ? ('<div class="ex-mob-sch-syl"><b>Portions:</b> ' + esc(e.syllabus) + '</div>') : '') +
        '</div>';
      }).join("");
    }

    /* ---------------- MOBILE STUDENT PROGRESS REPORT ---------------- */
    var SUBJECTS_6_7 = ["Telugu", "Hindi", "English", "Maths", "Science", "Social"];
    var SUBJECTS_8_10 = ["Telugu", "Hindi", "English", "Maths", "Physics", "Biology", "Social"];
    function gradeNumFromClass(clsStr) {
      var m = String(clsStr || "").match(/(\d+)/);
      return m ? parseInt(m[1], 10) : null;
    }
    function allowedSubjectsFor(clsStr) {
      var n = gradeNumFromClass(clsStr);
      if (n === 6 || n === 7) return SUBJECTS_6_7;
      if (n >= 8 && n <= 10) return SUBJECTS_8_10;
      return null;
    }
    function filterSubjects(d) {
      var allow = allowedSubjectsFor(d.class);
      if (!allow) return d.subjects || [];
      var have = d.subjects || [];
      return allow.filter(function (s) { return have.indexOf(s) >= 0; });
    }
    function bucketTitleWords(bucket) {
      var p = String(bucket || "").split("-"), kind = p[0], n = p[1] || "";
      var word = kind === "SA" ? "SUMMATIVE ASSESSMENT" : "FORMATIVE ASSESSMENT";
      return word + " - " + n;
    }
    // GPA and Letter grade systems have been removed per requirements. Reporting is marks & percentage based.
    function studentIdText(s) {
      return s.studentId || s.studentID || s.idNumber || s.admissionNo || s.admissionNumber || s.admNo || s.id || "—";
    }
    function isAbsentCell(cell) {
      if (!cell) return false;
      if (cell.absent === true || cell.isAbsent === true || cell.status === "A" || cell.status === "ABSENT") return true;
      var raw = String(cell.value == null ? (cell.scored == null ? "" : cell.scored) : cell.value).trim().toLowerCase();
      return raw === "ab" || raw === "abs" || raw === "absent" || raw === "a";
    }
    function intelligentImpression(s, subjects, maxPerSubject) {
      var d = (st && st.reportData) || mobProgClassData || {};
      var evalRes = Calc.calculateStudent(s, d.bucket, d.class);
      if (!evalRes.isComplete) {
        return "The assessment is incomplete. Marks are still required for " + evalRes.missingSubjects.join(", ") + ". The overall result should be reviewed after all subject marks are entered.";
      }
      if (evalRes.status === "NOT PASSED") {
        return "The student has not met the minimum pass mark in " + evalRes.failedSubjects.join(", ") + ". Focused teaching, revision and correction of mistakes are needed in these areas.";
      }
      var scored = [];
      Object.keys(evalRes.subjects).forEach(function (k) {
        var rep = evalRes.subjects[k];
        if (rep.isComplete && rep.scored != null) {
          scored.push({ subject: rep.displayName, value: rep.scored, max: rep.max, pct: (rep.scored / rep.max) * 100 });
        }
      });
      if (!scored.length) return "Assessment marks are incomplete or pending.";
      scored.sort(function (a, b) { return b.pct - a.pct; });
      var strongest = scored[0], focus = scored[scored.length - 1];
      var pct = evalRes.percent;
      var opening = pct >= 80 ? "A very good effort overall." : pct >= 60 ? "A good effort overall." : pct >= 40 ? "A satisfactory effort with scope for improvement." : "More consistent effort and regular support are required.";
      var strength = "The work in " + strongest.subject + " is encouraging.";
      var next = focus.subject === strongest.subject ? "Continue the same regular practice." : "Please give extra attention to " + focus.subject + " through daily revision.";
      return [opening, strength, next].join(" ");
    }

    function initMobileProgressReport() {
      var clsSel = $("exMobProgClass"), bkSel = $("exMobProgBucket");
      if (!clsSel || !bkSel) return;

      if (!mobProgClasses.length) {
        P.api("progressGetClasses", [], { overlay: false }).then(function (cs) {
          mobProgClasses = cs || [];
          clsSel.innerHTML = '<option value="">Select class…</option>' + mobProgClasses.map(function (c) {
            return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
          }).join("");
        });
      }
      bkSel.disabled = true;
      bkSel.innerHTML = '<option value="">Select class first…</option>';

      clsSel.onchange = function () {
        mobProgSelectedStudent = null;
        loadMobileProgressBucketOptions(this.value);
        loadMobProgressClassData();
      };
      bkSel.onchange = function () {
        mobProgSelectedStudent = null;
        loadMobProgressClassData();
      };
      var sInput = $("exMobProgStudentSearch");
      if (sInput) {
        sInput.oninput = function () {
          renderMobProgressView();
        };
      }
    }

    function loadMobileProgressBucketOptions(className) {
      var select = $("exMobProgBucket");
      mobProgBuckets = [];
      if (!select) return;
      select.disabled = true;
      select.innerHTML = '<option value="">' + (className ? "Loading assessments…" : "Select class first…") + '</option>';
      if (!className) return;
      P.api("progressGetBucketList", [className], { overlay: false }).then(function (bs) {
        mobProgBuckets = (bs || []).filter(function (b) { return b && b.bucket; }).map(function (b) {
          return { value: b.bucket, label: b.label || b.bucket };
        });
        select.innerHTML = '<option value="">Select assessment…</option>' + mobProgBuckets.map(function (b) {
          return '<option value="' + esc(b.value) + '">' + esc(b.label) + '</option>';
        }).join("");
        select.disabled = mobProgBuckets.length === 0;
      }).catch(function (e) {
        select.innerHTML = '<option value="">Unable to load assessments</option>';
        toast("Unable to load assessments: " + (e.message || e), "err");
      });
    }

    function loadMobProgressClassData() {
      var cls = $("exMobProgClass") ? $("exMobProgClass").value : "";
      var bk = $("exMobProgBucket") ? $("exMobProgBucket").value : "";
      var host = $("exMobProgBody");
      if (!host) return;

      if (!cls || !bk) {
        host.innerHTML = '<div class="ex-empty" style="padding:20px 14px;"><i class="material-icons">fact_check</i>Pick both a Class and an Assessment above to view progress reports.</div>';
        return;
      }

      host.innerHTML = '<div class="inline-loader"><i class="material-icons">sync</i>Loading class marks…</div>';
      P.api("progressGetClassData", [cls, bk], { overlay: false }).then(function (data) {
        mobProgClassData = data || { students: [] };
        renderMobProgressView();
      }).catch(function (e) {
        host.innerHTML = '<div class="ex-empty" style="padding:16px;"><i class="material-icons">error_outline</i>Error: ' + esc(e.message || e) + '</div>';
      });
    }

    function renderMobProgressView() {
      var host = $("exMobProgBody");
      if (!host || !mobProgClassData) return;
      var d = mobProgClassData;
      var students = d.students || [];

      if (!students.length) {
        host.innerHTML = '<div class="ex-empty" style="padding:20px 14px;"><i class="material-icons">person_off</i>No students found in ' + esc(d.class || "") + '.</div>';
        return;
      }

      if (mobProgSelectedStudent) {
        renderMobSingleStudentReport(host, d, mobProgSelectedStudent);
        return;
      }

      var q = ($("exMobProgStudentSearch") ? $("exMobProgStudentSearch").value : "").trim().toLowerCase();
      var visStudents = students;
      if (q) {
        visStudents = students.filter(function (s) {
          var name = String(s.name || "").toLowerCase();
          var roll = String(s.roll || "").toLowerCase();
          var id = String(studentIdText(s) || "").toLowerCase();
          return name.indexOf(q) >= 0 || roll.indexOf(q) >= 0 || id.indexOf(q) >= 0;
        });
      }

      if (!visStudents.length) {
        host.innerHTML = '<div class="ex-empty" style="padding:16px;"><i class="material-icons">search_off</i>No students matching “' + esc(q) + '”.</div>';
        return;
      }

      var subjects = filterSubjects(d);
      var isSABucket = !!d.isSA;
      var overallMax = d.isPrimary
        ? subjects.reduce(function (sum, subject) { return sum + Number((d.subjectMaxes || {})[subject] || 0); }, 0)
        : subjects.length * (isSABucket ? 100 : 50);

      var html = '<div class="ex-mob-student-list">';
      html += '<div style="font-size:12px;color:#64748b;font-weight:700;margin-bottom:8px;">Showing ' + visStudents.length + ' students in Class ' + esc(d.class) + ' · ' + esc(d.bucketLabel || bucketTitleWords(d.bucket)) + '</div>';

      visStudents.forEach(function (s, idx) {
        var evalRes = Calc.calculateStudent(s, d.bucket, d.class);
        var scorePill = "";
        if (evalRes.isComplete) {
          var pct = evalRes.percent;
          var pcol = pct >= 80 ? "#15803d" : (pct >= 50 ? "#0284c7" : "#b45309");
          scorePill = '<span class="pill" style="background:#f0fdf4;color:' + pcol + ';font-weight:800;font-size:11px;">' + evalRes.totalScored + '/' + evalRes.totalMax + ' (' + Math.round(Number(pct)) + '%) · ' + esc(evalRes.status) + '</span>';
        } else {
          scorePill = '<span class="pill" style="background:#fffbeb;color:#b45309;font-weight:700;font-size:11px;"><i class="material-icons" style="font-size:12px;vertical-align:middle;">warning</i> Marks Pending</span>';
        }

        html += '<div class="ex-mob-student-card" data-idx="' + idx + '">' +
          '<div class="ex-mob-sc-head">' +
            '<div>' +
              '<span class="ex-mob-sc-roll">#' + esc(s.roll || idx + 1) + '</span> ' +
              '<span class="ex-mob-sc-name">' + esc(s.name) + '</span>' +
            '</div>' +
            scorePill +
          '</div>' +
          '<div class="ex-mob-sc-sub">' +
            '<span>ID: ' + esc(studentIdText(s)) + '</span>' +
            '<span class="ex-mob-sc-action">View Report <i class="material-icons" style="font-size:14px;vertical-align:middle;">arrow_forward</i></span>' +
          '</div>' +
        '</div>';
      });

      html += '</div>';
      host.innerHTML = html;

      Array.prototype.forEach.call(host.querySelectorAll(".ex-mob-student-card[data-idx]"), function (card) {
        card.addEventListener("click", function () {
          var idx = +card.getAttribute("data-idx");
          mobProgSelectedStudent = visStudents[idx];
          renderMobProgressView();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      });
    }

    function renderMobSingleStudentReport(host, d, s) {
      var evalRes = Calc.calculateStudent(s, d.bucket, d.class);
      var isSABucket = !!d.isSA;
      var maxPerSubject = isSABucket ? 100 : 50;
      var impression = intelligentImpression(s, Object.keys(evalRes.subjects), maxPerSubject);
      if (d.isPrimary && evalRes.isComplete) impression = "All scheduled subject marks have been entered for this assessment.";

      var subRowsHtml = Object.keys(evalRes.subjects).map(function (subjKey) {
        var rep = evalRes.subjects[subjKey];
        if (rep.isSplit) {
          var phyHtml = rep.physics.isComplete
            ? '<b style="color:#0f172a;">' + rep.physics.scored + '</b> <span style="font-size:11px;color:#94a3b8;">/ ' + rep.physics.max + '</span>'
            : (rep.physics.isAbsent ? '<span style="color:#b91c1c;font-weight:700;">Ab (Absent)</span>' : '<span style="color:#d97706;font-style:italic;font-size:11.5px;"><i class="material-icons" style="font-size:12px;vertical-align:middle;">pending</i> Marks not yet entered</span>');
          var bioHtml = rep.biology.isComplete
            ? '<b style="color:#0f172a;">' + rep.biology.scored + '</b> <span style="font-size:11px;color:#94a3b8;">/ ' + rep.biology.max + '</span>'
            : (rep.biology.isAbsent ? '<span style="color:#b91c1c;font-weight:700;">Ab (Absent)</span>' : '<span style="color:#d97706;font-style:italic;font-size:11.5px;"><i class="material-icons" style="font-size:12px;vertical-align:middle;">pending</i> Marks not yet entered</span>');
          var combHtml = rep.isComplete
            ? '<b style="color:' + (rep.scored >= rep.max * 0.35 ? '#15803d' : '#b45309') + ';font-size:14px;">' + rep.scored + '</b> <span style="font-size:11px;color:#94a3b8;">/ ' + rep.max + '</span>'
            : '<span style="color:#d97706;font-style:italic;font-size:12px;">Incomplete</span>';

          return '<div class="ex-mob-subj-row" style="background:#f8fafc;border-left:3.5px solid var(--brand-primary,#800000);padding:8px 10px;margin-bottom:6px;border-radius:6px;">' +
            '<div style="width:100%;">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
                '<div class="ex-mob-sr-name" style="font-weight:800;color:#0f172a;">Science (Combined)</div>' +
                '<div class="ex-mob-sr-score">' + combHtml + '</div>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;font-size:12px;color:#475569;padding:4px 0 3px 8px;border-top:1px dashed #cbd5e1;">' +
                '<span>↳ Physics:</span><span>' + phyHtml + '</span>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;font-size:12px;color:#475569;padding:3px 0 2px 8px;">' +
                '<span>↳ Biology:</span><span>' + bioHtml + '</span>' +
              '</div>' +
            '</div>' +
          '</div>';
        }

        var scoredText = "";
        if (rep.isAbsent) {
          scoredText = '<span style="color:#b91c1c;font-weight:800;">Ab (Absent)</span> <span style="font-size:11px;color:#94a3b8;">/ ' + rep.max + '</span>';
        } else if (rep.isComplete) {
          var val = rep.scored;
          var subPct = (val / rep.max) * 100;
          var subCol = subPct >= 80 ? "#15803d" : (subPct >= 35 ? "#0284c7" : "#b45309");
          scoredText = '<b style="color:' + subCol + ';">' + val + '</b> <span style="font-size:11px;color:#94a3b8;">/ ' + rep.max + '</span>';
        } else {
          scoredText = '<span style="color:#d97706;font-style:italic;"><i class="material-icons" style="font-size:13px;vertical-align:middle;">pending</i> Marks not yet entered</span>';
        }

        return '<div class="ex-mob-subj-row">' +
          '<div class="ex-mob-sr-name">' + esc(rep.displayName) + '</div>' +
          '<div class="ex-mob-sr-score">' + scoredText + '</div>' +
        '</div>';
      }).join("");

      var alertHtml = !evalRes.isComplete
        ? '<div class="ex-mob-rep-alert" style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin-bottom:12px;display:flex;gap:8px;align-items:flex-start;">' +
            '<i class="material-icons" style="color:#d97706;font-size:20px;flex-shrink:0;">warning_amber</i>' +
            '<div style="font-size:12px;color:#92400e;line-height:1.4;"><b>Assessment Incomplete</b><br>Marks are not yet entered for: <b>' + esc(evalRes.missingSubjects.join(', ')) + '</b>. Overall totals and percentages will be calculated once all marks are entered.</div>' +
          '</div>'
        : '';

      host.innerHTML =
        '<div class="ex-mob-report-view">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">' +
            '<button type="button" class="btn btn-secondary" id="exMobRepBackBtn" style="padding:6px 12px;font-size:12.5px;font-weight:700;display:inline-flex;align-items:center;gap:4px;">' +
              '<i class="material-icons" style="font-size:16px;">arrow_back</i> Back to List' +
            '</button>' +
            '<span style="font-size:12px;font-weight:800;color:var(--brand-primary,#800000);">Class ' + esc(d.class) + '</span>' +
          '</div>' +
          alertHtml +
          '<div class="ex-mob-rep-card">' +
            '<div class="ex-mob-rep-header">' +
              '<div class="ex-mob-rep-title">' + esc(s.name) + '</div>' +
              '<div class="ex-mob-rep-sub">Roll #' + esc(s.roll || "—") + ' · ID: ' + esc(studentIdText(s)) + ' · ' + esc(d.bucketLabel || bucketTitleWords(d.bucket)) + '</div>' +
            '</div>' +
            '<div class="ex-mob-rep-kpis">' +
              '<div class="ex-mob-rep-kpi"><div class="ex-mob-rep-kpi-val">' + (evalRes.isComplete ? (evalRes.totalScored + '/' + evalRes.totalMax) : '—') + '</div><div class="ex-mob-rep-kpi-lbl">Total Marks</div></div>' +
              '<div class="ex-mob-rep-kpi"><div class="ex-mob-rep-kpi-val" style="color:#0284c7;">' + (evalRes.isComplete ? (Math.round(Number(evalRes.percent)) + '%') : '—') + '</div><div class="ex-mob-rep-kpi-lbl">Percentage</div></div>' +
              '<div class="ex-mob-rep-kpi"><div class="ex-mob-rep-kpi-val" style="color:' + (evalRes.status === 'PASSED' || evalRes.status === 'COMPLETE' ? '#15803d' : (evalRes.status === 'NOT PASSED' ? '#b91c1c' : '#d97706')) + ';">' + esc(evalRes.status) + '</div><div class="ex-mob-rep-kpi-lbl">Overall Result</div></div>' +
              '<div class="ex-mob-rep-kpi"><div class="ex-mob-rep-kpi-val" style="color:#64748b;">' + (evalRes.isComplete ? (s.rank || '—') : '—') + '</div><div class="ex-mob-rep-kpi-lbl">Class Rank</div></div>' +
            '</div>' +
            '<div class="ex-mob-rep-subjs-box">' +
              '<div class="ex-mob-rep-sec-title"><i class="material-icons">menu_book</i> Subject Breakdown</div>' +
              subRowsHtml +
            '</div>' +
            '<div class="ex-mob-rep-remark-box">' +
              '<div class="ex-mob-rep-sec-title"><i class="material-icons">rate_review</i> Teacher Remarks</div>' +
              '<div class="ex-mob-rep-remark-text">“' + esc(impression) + '”</div>' +
            '</div>' +
          '</div>' +
        '</div>';

      var backBtn = $("exMobRepBackBtn");
      if (backBtn) {
        backBtn.addEventListener("click", function () {
          mobProgSelectedStudent = null;
          renderMobProgressView();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      }
    }

    /* =======================================================================
       MOBILE ADMIN: VIEW INDIVIDUAL CLASS TEST MARKS (Strictly View-Only)
       ======================================================================= */
    function initMobileClassTest() {
      var clsSel = $("exMobCTClass"), testSel = $("exMobCTTest");
      if (!clsSel || !testSel) return;

      if (!mobCTClasses.length) {
        P.api("progressGetClasses", [], { overlay: false }).then(function (cs) {
          mobCTClasses = cs || [];
          clsSel.innerHTML = '<option value="">Select class…</option>' + mobCTClasses.map(function (c) {
            return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
          }).join("");
        });
      }

      clsSel.onchange = function () {
        mobCTSelectedStudent = null;
        mobCTData = null;
        var cls = clsSel.value;
        testSel.innerHTML = '<option value="">Loading tests…</option>';
        if (!cls) {
          testSel.innerHTML = '<option value="">Select test…</option>';
          $("exMobCTBody").innerHTML = '<div class="ex-empty" style="padding:20px 14px;"><i class="material-icons">quiz</i>Pick a Class and Class Test above to inspect student marks.</div>';
          return;
        }
        P.api("marksGetAdminExamOptions", [cls], { overlay: false }).then(function (opts) {
          mobCTOptions = opts || [];
          testSel.innerHTML = '<option value="">Select test…</option>' + mobCTOptions.map(function (o, i) {
            return '<option value="' + i + '">' + esc(o.label || (o.bucket + " · " + o.component)) + '</option>';
          }).join("");
        }).catch(function () {
          testSel.innerHTML = '<option value="">Error loading tests</option>';
        });
      };

      testSel.onchange = function () {
        mobCTSelectedStudent = null;
        loadMobClassTestData();
      };

      var sInput = $("exMobCTSearch");
      if (sInput) {
        sInput.oninput = function () {
          renderMobClassTestView();
        };
      }
    }

    function loadMobClassTestData() {
      var cls = $("exMobCTClass") ? $("exMobCTClass").value : "";
      var optIdx = $("exMobCTTest") ? $("exMobCTTest").value : "";
      var host = $("exMobCTBody");
      if (!host) return;

      if (!cls || optIdx === "") {
        host.innerHTML = '<div class="ex-empty" style="padding:20px 14px;"><i class="material-icons">quiz</i>Pick both a Class and a Class Test above to view marks.</div>';
        return;
      }

      var opt = mobCTOptions[+optIdx];
      if (!opt) return;

      host.innerHTML = '<div class="inline-loader"><i class="material-icons">sync</i>Loading test marks…</div>';
      P.api("marksGetClassGrid", [cls, opt.bucket, opt.component], { overlay: false }).then(function (res) {
        mobCTData = (res && res.data) || res || {};
        mobCTData.testLabel = opt.label || (opt.bucket + " · " + opt.component);
        mobCTData.bucket = opt.bucket;
        mobCTData.component = opt.component;
        renderMobClassTestView();
      }).catch(function (e) {
        host.innerHTML = '<div class="ex-empty" style="padding:16px;"><i class="material-icons">error_outline</i>Error: ' + esc(e.message || e) + '</div>';
      });
    }

    function renderMobClassTestView() {
      var host = $("exMobCTBody");
      if (!host || !mobCTData) return;
      var d = mobCTData;
      var rows = d.rows || [];
      var subjects = d.subjects || [];
      var maxPerSub = Number(d.max) || 20;

      if (!rows.length) {
        host.innerHTML = '<div class="ex-empty" style="padding:20px 14px;"><i class="material-icons">person_off</i>No students found in ' + esc(d.className || "") + '.</div>';
        return;
      }

      if (mobCTSelectedStudent) {
        renderMobSingleClassTestReport(host, d, mobCTSelectedStudent);
        return;
      }

      var q = ($("exMobCTSearch") ? $("exMobCTSearch").value : "").trim().toLowerCase();
      var visRows = rows;
      if (q) {
        visRows = rows.filter(function (r) {
          var name = String(r.name || "").toLowerCase();
          var roll = String(r.roll || "").toLowerCase();
          var id = String(r.id || "").toLowerCase();
          return name.indexOf(q) >= 0 || roll.indexOf(q) >= 0 || id.indexOf(q) >= 0;
        });
      }

      if (!visRows.length) {
        host.innerHTML = '<div class="ex-empty" style="padding:16px;"><i class="material-icons">search_off</i>No students matching “' + esc(q) + '”.</div>';
        return;
      }

      var html = '<div class="ex-mob-student-list">';
      html += '<div style="font-size:12px;color:#64748b;font-weight:700;margin-bottom:8px;">Showing ' + visRows.length + ' students in Class ' + esc(d.className) + ' · ' + esc(d.testLabel) + ' (Max ' + maxPerSub + ' per subject)</div>';

      visRows.forEach(function (r, idx) {
        var totalScored = 0, enteredCount = 0, isComplete = true;
        subjects.forEach(function (subj) {
          var c = (r.cells || {})[subj] || {};
          if (c.absent) {
            enteredCount++;
          } else if (c.scored !== "" && c.scored != null && !isNaN(Number(c.scored))) {
            totalScored += Number(c.scored);
            enteredCount++;
          } else {
            isComplete = false;
          }
        });

        var totalMax = subjects.length * maxPerSub;
        var pill = "";
        if (isComplete && enteredCount > 0) {
          var pct = Math.round((totalScored / totalMax) * 1000) / 10;
          var pcol = pct >= 80 ? "#15803d" : (pct >= 50 ? "#0284c7" : "#b45309");
          pill = '<span class="pill" style="background:#f0fdf4;color:' + pcol + ';font-weight:800;font-size:11px;">' + totalScored + '/' + totalMax + ' (' + pct + '%)</span>';
        } else {
          pill = '<span class="pill" style="background:#fffbeb;color:#b45309;font-weight:700;font-size:11px;">' + (enteredCount ? enteredCount + '/' + subjects.length + ' entered' : 'Marks Pending') + '</span>';
        }

        html += '<div class="ex-mob-ct-card" data-idx="' + idx + '">' +
          '<div class="ex-mob-ct-head">' +
            '<div>' +
              '<span class="ex-mob-ct-roll">#' + esc(r.roll || idx + 1) + '</span> ' +
              '<span class="ex-mob-ct-name">' + esc(r.name) + '</span>' +
            '</div>' +
            pill +
          '</div>' +
          '<div class="ex-mob-ct-sub">' +
            '<span>ID: ' + esc(r.id || "—") + '</span>' +
            '<span style="color:var(--brand-primary,#800000);font-weight:700;">Inspect Marks <i class="material-icons" style="font-size:13px;vertical-align:middle;">arrow_forward</i></span>' +
          '</div>' +
        '</div>';
      });

      html += '</div>';
      host.innerHTML = html;

      Array.prototype.forEach.call(host.querySelectorAll(".ex-mob-ct-card[data-idx]"), function (card) {
        card.addEventListener("click", function () {
          var idx = +card.getAttribute("data-idx");
          mobCTSelectedStudent = visRows[idx];
          renderMobClassTestView();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      });
    }

    function renderMobSingleClassTestReport(host, d, r) {
      var subjects = d.subjects || [];
      var maxPerSub = Number(d.max) || 20;
      var totalScored = 0, enteredCount = 0, isComplete = true, missingSubjects = [];

      var subRowsHtml = subjects.map(function (subj) {
        var c = (r.cells || {})[subj] || {};
        var valHtml = "";
        if (c.absent) {
          valHtml = '<span style="color:#b91c1c;font-weight:800;">Ab (Absent)</span>';
          enteredCount++;
        } else if (c.scored !== "" && c.scored != null && !isNaN(Number(c.scored))) {
          var sVal = Number(c.scored);
          totalScored += sVal;
          enteredCount++;
          var subPct = (sVal / maxPerSub) * 100;
          var subCol = subPct >= 80 ? "#15803d" : (subPct >= 35 ? "#0284c7" : "#b45309");
          valHtml = '<b style="color:' + subCol + ';font-size:15px;">' + sVal + '</b> <span style="font-size:12px;color:#64748b;">/ ' + maxPerSub + '</span>';
        } else {
          isComplete = false;
          missingSubjects.push(subj);
          valHtml = '<span style="color:#d97706;font-style:italic;font-size:12px;"><i class="material-icons" style="font-size:13px;vertical-align:middle;">pending</i> Marks not yet entered</span>';
        }

        return '<div class="ex-mob-ct-row">' +
          '<div class="sub-name">' + esc(subj) + '</div>' +
          '<div class="sub-mark">' + valHtml + '</div>' +
        '</div>';
      }).join("");

      var totalMax = subjects.length * maxPerSub;
      var pct = isComplete && enteredCount > 0 ? (Math.round((totalScored / totalMax) * 1000) / 10) : null;

      var alertHtml = !isComplete
        ? '<div class="ex-mob-rep-alert" style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin-bottom:12px;display:flex;gap:8px;align-items:flex-start;">' +
            '<i class="material-icons" style="color:#d97706;font-size:20px;flex-shrink:0;">warning_amber</i>' +
            '<div style="font-size:12px;color:#92400e;line-height:1.4;"><b>Marks Pending</b><br>Marks have not yet been entered for: <b>' + esc(missingSubjects.join(", ")) + '</b>. Total and percentage will show once all subjects are entered.</div>' +
          '</div>'
        : '';

      host.innerHTML =
        '<div class="ex-mob-report-view">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">' +
            '<button type="button" class="btn btn-secondary" id="exMobCTBackBtn" style="padding:6px 12px;font-size:12.5px;font-weight:700;display:inline-flex;align-items:center;gap:4px;">' +
              '<i class="material-icons" style="font-size:16px;">arrow_back</i> Back to List' +
            '</button>' +
            '<span style="font-size:11.5px;font-weight:700;color:#64748b;background:#f1f5f9;padding:4px 8px;border-radius:6px;"><i class="material-icons" style="font-size:13px;vertical-align:middle;">lock</i> View Only</span>' +
          '</div>' +
          alertHtml +
          '<div class="ex-mob-rep-card">' +
            '<div class="ex-mob-rep-header">' +
              '<div class="ex-mob-rep-title">' + esc(r.name) + '</div>' +
              '<div class="ex-mob-rep-sub">Roll #' + esc(r.roll || "—") + ' · ID: ' + esc(r.id || "—") + ' · Class ' + esc(d.className) + '</div>' +
              '<div style="font-size:12px;font-weight:700;color:var(--brand-primary,#800000);margin-top:4px;">' + esc(d.testLabel) + ' (Max ' + maxPerSub + ' per subject)</div>' +
            '</div>' +
            '<div class="ex-mob-rep-kpis">' +
              '<div class="ex-mob-rep-kpi"><div class="ex-mob-rep-kpi-val">' + (isComplete ? (totalScored + '/' + totalMax) : '—') + '</div><div class="ex-mob-rep-kpi-lbl">Total Marks</div></div>' +
              '<div class="ex-mob-rep-kpi"><div class="ex-mob-rep-kpi-val" style="color:#0284c7;">' + (isComplete ? (pct + '%') : '—') + '</div><div class="ex-mob-rep-kpi-lbl">Percentage</div></div>' +
              '<div class="ex-mob-rep-kpi"><div class="ex-mob-rep-kpi-val" style="color:' + (isComplete ? '#15803d' : '#d97706') + ';">' + (isComplete ? 'Complete' : 'Incomplete') + '</div><div class="ex-mob-rep-kpi-lbl">Test Status</div></div>' +
              '<div class="ex-mob-rep-kpi"><div class="ex-mob-rep-kpi-val" style="color:#64748b;">' + enteredCount + '/' + subjects.length + '</div><div class="ex-mob-rep-kpi-lbl">Subjects Entered</div></div>' +
            '</div>' +
            '<div class="ex-mob-rep-subjs-box">' +
              '<div class="ex-mob-rep-sec-title"><i class="material-icons">menu_book</i> Subject-wise Marks</div>' +
              '<div class="ex-mob-ct-grid">' + subRowsHtml + '</div>' +
            '</div>' +
          '</div>' +
        '</div>';

      var backBtn = $("exMobCTBackBtn");
      if (backBtn) {
        backBtn.addEventListener("click", function () {
          mobCTSelectedStudent = null;
          renderMobClassTestView();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      }
    }
    function openDay(ds) {
      $("exDayTitle").textContent = "Exams on " + P.prettyDate(ds);
      $("exDayBody").innerHTML = '<div class="ex-loading"><i class="material-icons">sync</i></div>';
      P.openModal("exDayModal");
      P.api("getAdminExamsForDate", [ds], { overlay: false }).then(function (list) {
        if (!list || !list.length) { $("exDayBody").innerHTML = '<div class="ex-empty"><i class="material-icons">event_busy</i>No exams on this date.</div>'; return; }
        $("exDayBody").innerHTML = list.map(function (e) {
          return '<div class="ex-card sched" style="grid-template-columns:1fr auto;"><div><div class="t">' + esc(e.gradeLabel || e.grade) + " · " + esc(e.subject) + "</div>" +
            '<div class="meta"><span>' + esc(e.examName) + "</span>" + (e.marks ? "<span>· " + esc(e.marks) + " marks</span>" : "") + "</div></div>" +
            '<div class="ex-cardacts"><button class="ex-abtn primary" data-edit="' + e.rowId + '"><i class="material-icons">edit</i> Edit</button></div></div>';
        }).join("");
        Array.prototype.forEach.call($("exDayBody").querySelectorAll("[data-edit]"), function (b) { b.addEventListener("click", function () { P.closeModal("exDayModal"); openEdit(+b.getAttribute("data-edit")); }); });
      }).catch(function (e) { $("exDayBody").innerHTML = '<div class="ex-empty"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>"; });
    }

    /* ---------------- schedule editor ---------------- */
    function initSchedule() {
      if ($("exPaneSchedule").innerHTML) return;
      $("exPaneSchedule").innerHTML =
        '<div class="ex-toolbar">' +
          '<div class="ex-field"><label>Exam name</label><select id="exSchExam"><option value="">All exam names</option></select></div>' +
          '<div class="ex-field"><label>Class</label><select id="exSchClass"><option value="">All classes</option></select></div>' +
          '<button class="ex-abtn" id="exSchClear"><i class="material-icons">refresh</i> Clear</button>' +
          '<button class="ex-abtn" id="exSchLockMgrBtn" title="Manage syllabus mapping & marks locks"><i class="material-icons">admin_panel_settings</i> Lock Manager</button>' +
          '<button class="ex-abtn" id="exSchPrintBtn" title="Print Examination Schedule for notice boards and classroom display"><i class="material-icons">print</i> Print Schedule</button>' +
          (isAdmin ? '<button class="ex-abtn primary" id="exSchImportBtn" style="margin-left:auto;"><i class="material-icons">upload_file</i> Import Excel Schedule</button>' : '') +
        '</div>' +
        '<div id="exSchLockBanner" style="margin-bottom:12px;display:none;"></div>' +
        '<div id="exSchReadiness" style="margin-bottom:12px;display:none;"></div>' +
        '<div id="exSchBody"><div class="ex-empty"><i class="material-icons">edit_calendar</i>Loading…</div></div>';
      $("exSchExam").addEventListener("change", loadSchedule);
      $("exSchClass").addEventListener("change", loadSchedule);
      $("exSchClear").addEventListener("click", function () { $("exSchExam").value = ""; $("exSchClass").value = ""; loadSchedule(); });
      if ($("exSchPrintBtn")) {
        $("exSchPrintBtn").addEventListener("click", function () {
          if (window.ExamSchedulePrint && typeof window.ExamSchedulePrint.open === "function") {
            window.ExamSchedulePrint.open({
              rows: st.lastScheduleRows,
              currentExam: $("exSchExam") ? $("exSchExam").value : "",
              currentClass: $("exSchClass") ? $("exSchClass").value : ""
            });
          } else {
            toast("Print Schedule module is loading...", "info");
          }
        });
      }
      if ($("exSchLockMgrBtn")) {
        $("exSchLockMgrBtn").addEventListener("click", function () {
          var curExam = $("exSchExam").value;
          var curBucket = curExam ? examBucketForName(curExam) : "";
          openSmartLockModal(curBucket);
        });
      }
      if ($("exSchLockModalBucketSel")) {
        $("exSchLockModalBucketSel").addEventListener("change", function () {
          renderSmartLockModalMatrix();
        });
      }
      if ($("exSchLockModalUnlockAllBtn")) {
        $("exSchLockModalUnlockAllBtn").addEventListener("click", function () {
          var bkt = $("exSchLockModalBucketSel").value;
          var rows = (st.lockMatrix && st.lockMatrix.rows) || [];
          var classes = rows.map(function (r) { return r.class; });
          if (!classes.length) classes = ["6", "7", "8", "9", "10"];
          setBatchLock(classes, bkt, false, $("exSchLockModalUnlockAllBtn"));
        });
      }
      if ($("exSchLockModalLockAllBtn")) {
        $("exSchLockModalLockAllBtn").addEventListener("click", function () {
          var bkt = $("exSchLockModalBucketSel").value;
          var rows = (st.lockMatrix && st.lockMatrix.rows) || [];
          var classes = rows.map(function (r) { return r.class; });
          if (!classes.length) classes = ["6", "7", "8", "9", "10"];
          setBatchLock(classes, bkt, true, $("exSchLockModalLockAllBtn"));
        });
      }
      if ($("exSchImportBtn")) {
        $("exSchImportBtn").addEventListener("click", function () {
          if (window.ExamScheduleImportUI) {
            window.ExamScheduleImportUI.open(function (res) {
              toast(res.message, "ok");
              P.api("examGetScheduleFilters", [], { overlay: false }).then(function (f) {
                f = f || { examNames: [], classes: [] };
                $("exSchExam").innerHTML = '<option value="">All exam names</option>' + (f.examNames || []).map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + "</option>"; }).join("");
                $("exSchClass").innerHTML = '<option value="">All classes</option>' + (f.classes || []).map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + "</option>"; }).join("");
                loadSchedule();
              }).catch(function () { loadSchedule(); });
              loadKpis();
            });
          }
        });
      }
      P.api("examGetScheduleFilters", [], { overlay: false }).then(function (f) {
        f = f || { examNames: [], classes: [] };
        $("exSchExam").innerHTML = '<option value="">All exam names</option>' + (f.examNames || []).map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + "</option>"; }).join("");
        $("exSchClass").innerHTML = '<option value="">All classes</option>' + (f.classes || []).map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + "</option>"; }).join("");
        loadSchedule();
      }).catch(function () { loadSchedule(); });
    }
    function loadSchedule() {
      var en = $("exSchExam").value, cls = $("exSchClass").value;
      $("exSchBody").innerHTML = '<div class="ex-loading"><i class="material-icons">sync</i></div>';
      Promise.all([
        P.api("examGetScheduleTable", [en, cls], { overlay: false }),
        (st.lockMatrix ? Promise.resolve(st.lockMatrix) : P.api("locksGetMatrix", [], { overlay: false }).catch(function () { return null; }))
      ]).then(function (results) {
        var rows = results[0] || [];
        if (results[1]) st.lockMatrix = results[1];
        st.lastScheduleRows = rows;
        renderSchedule(rows, en, cls);
      }).catch(function (e) {
        $("exSchBody").innerHTML = '<div class="ex-empty"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>";
      });
    }

    function setBatchLock(classes, bucket, willLock, triggerBtn) {
      var origHtml = triggerBtn ? triggerBtn.innerHTML : "";
      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.innerHTML = '<i class="material-icons" style="animation:spin 1s linear infinite;font-size:16px;display:inline-block;vertical-align:middle;margin-right:4px;">sync</i> Updating…';
      }
      // Optimistic local update so UI reflects INSTANTLY without waiting for network or refresh
      if (st.lockMatrix && st.lockMatrix.rows) {
        st.lockMatrix.rows.forEach(function (r) {
          if (!classes || !classes.length || classes.indexOf(r.class) !== -1 || classes.indexOf(String(r.class)) !== -1) {
            r.locks = r.locks || {};
            r.locks[bucket] = willLock;
          }
        });
      }
      renderSmartLockModalMatrix();
      renderLockBanner(st.lastScheduleRows || [], $("exSchExam").value, $("exSchClass").value);

      var calls = classes.map(function (c) {
        return P.api("locksSetBucket", [c, bucket, willLock, me]);
      });
      Promise.all(calls).then(function () {
        toast((willLock ? "Locked " : "Unlocked ") + (classes.length > 1 ? "all classes" : classes[0]) + " · " + bucket, "ok");
        return P.api("locksGetMatrix", [], { overlay: false });
      }).then(function (m) {
        if (m) st.lockMatrix = m;
        renderLockBanner(st.lastScheduleRows || [], $("exSchExam").value, $("exSchClass").value);
        renderSmartLockModalMatrix();
      }).catch(function (e) {
        toast("Error: " + (e.message || e), "err");
        /* some classes may have been saved: show what the server really holds */
        return P.api("locksGetMatrix", [], { overlay: false }).then(function (m) {
          st.lockMatrix = m;
          renderLockBanner(st.lastScheduleRows || [], $("exSchExam").value, $("exSchClass").value);
          renderSmartLockModalMatrix();
        }).catch(function () {});
      }).finally(function () {
        if (triggerBtn) {
          triggerBtn.disabled = false;
          if (origHtml) triggerBtn.innerHTML = origHtml;
        }
      });
    }

    function renderLockBanner(rows, examName, className) {
      var banner = $("exSchLockBanner");
      if (!banner) return;
      if (!st.lockMatrix || !st.lockMatrix.rows || !st.lockMatrix.rows.length) {
        banner.style.display = "none";
        return;
      }

      var matrixRows = st.lockMatrix.rows;
      var targetClasses = [];
      if (className) {
        var gn = gradeNumFromClass(className);
        var matched = matrixRows.find(function (r) { return gradeNumFromClass(r.class) === gn; });
        if (matched) targetClasses.push(matched.class);
        else targetClasses.push(className);
      } else {
        targetClasses = matrixRows.map(function (r) { return r.class; });
      }

      var bucket = examName ? examBucketForName(examName) : "";
      if (!bucket && rows && rows.length > 0) {
        var firstBucket = examBucketForName(rows[0].examName);
        if (firstBucket) {
          var allSame = rows.every(function (r) { return examBucketForName(r.examName) === firstBucket; });
          if (allSame) bucket = firstBucket;
        }
      }

      banner.style.display = "block";

      if (bucket) {
        var lockedCount = 0;
        targetClasses.forEach(function (c) {
          var gn = gradeNumFromClass(c);
          var row = matrixRows.find(function (r) { return gradeNumFromClass(r.class) === gn; });
          if (row && row.locks && row.locks[bucket]) lockedCount++;
        });

        var allLocked = lockedCount === targetClasses.length;
        var allOpen = lockedCount === 0;
        var bucketLabel = BUCKET_LABELS[bucket] || bucket;
        var classLabel = className ? ("Class " + className) : "Classes 6–10";

        var bg = allLocked ? "#fff8f8" : (allOpen ? "#f0fdf4" : "#fffdf5");
        var border = allLocked ? "#fecaca" : (allOpen ? "#bbf7d0" : "#fef08a");
        var statusBadge = allLocked
          ? '<span class="ex-status psyl" style="display:inline-flex;align-items:center;gap:4px;"><i class="material-icons" style="font-size:13px;">lock</i> Locked for Teachers</span>'
          : (allOpen
            ? '<span class="ex-status sched" style="display:inline-flex;align-items:center;gap:4px;"><i class="material-icons" style="font-size:13px;">lock_open</i> Open for Teachers</span>'
            : '<span class="ex-status pdate" style="display:inline-flex;align-items:center;gap:4px;"><i class="material-icons" style="font-size:13px;">tune</i> Partially Locked (' + lockedCount + '/' + targetClasses.length + ')</span>');

        var buttonsHtml = "";
        if (allLocked) {
          buttonsHtml = '<button type="button" class="btn btn-success ex-banner-unlock" style="width:auto;padding:6px 14px;font-size:12px;font-weight:700;"><i class="material-icons" style="font-size:15px;color:#fff;">lock_open</i> Unlock for Teachers</button>' +
            '<button type="button" class="ex-abtn ex-banner-matrix" style="padding:6px 10px;font-size:12px;"><i class="material-icons" style="font-size:14px;">tune</i> Matrix</button>';
        } else if (allOpen) {
          buttonsHtml = '<button type="button" class="ex-abtn danger ex-banner-lock" style="padding:6px 14px;font-size:12px;font-weight:700;"><i class="material-icons" style="font-size:15px;">lock</i> Lock Window</button>' +
            '<button type="button" class="ex-abtn ex-banner-matrix" style="padding:6px 10px;font-size:12px;"><i class="material-icons" style="font-size:14px;">tune</i> Matrix</button>';
        } else {
          buttonsHtml = '<button type="button" class="btn btn-success ex-banner-unlock" style="width:auto;padding:6px 12px;font-size:12px;font-weight:700;"><i class="material-icons" style="font-size:15px;color:#fff;">lock_open</i> Unlock All</button>' +
            '<button type="button" class="ex-abtn danger ex-banner-lock" style="padding:6px 12px;font-size:12px;font-weight:700;"><i class="material-icons" style="font-size:15px;">lock</i> Lock All</button>' +
            '<button type="button" class="ex-abtn ex-banner-matrix" style="padding:6px 10px;font-size:12px;"><i class="material-icons" style="font-size:14px;">tune</i> Matrix</button>';
        }

        banner.innerHTML =
          '<div style="background:' + bg + ';border:1px solid ' + border + ';border-radius:10px;padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;box-shadow:var(--shadow-sm);">' +
            '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
              '<div style="display:flex;align-items:center;gap:6px;">' +
                '<i class="material-icons" style="color:var(--maroon);font-size:20px;">security</i>' +
                '<span style="font-size:13px;font-weight:800;color:var(--text-main);">Syllabus &amp; Marks Window:</span>' +
              '</div>' +
              '<div>' + statusBadge + '</div>' +
              '<div style="font-size:12.5px;color:var(--text-muted);">' +
                '<span>' + esc(bucketLabel) + (examName ? ' · ' + esc(examName) : '') + ' (' + classLabel + ')</span>' +
              '</div>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:8px;margin-left:auto;">' +
              buttonsHtml +
            '</div>' +
          '</div>';

        var unBtn = banner.querySelector(".ex-banner-unlock");
        if (unBtn) {
          unBtn.addEventListener("click", function () {
            setBatchLock(targetClasses, bucket, false, unBtn);
          });
        }
        var lkBtn = banner.querySelector(".ex-banner-lock");
        if (lkBtn) {
          lkBtn.addEventListener("click", function () {
            setBatchLock(targetClasses, bucket, true, lkBtn);
          });
        }
        var mxBtn = banner.querySelector(".ex-banner-matrix");
        if (mxBtn) {
          mxBtn.addEventListener("click", function () {
            openSmartLockModal(bucket);
          });
        }
      } else {
        var pills = LOCK_BUCKETS.map(function (b) {
          var lockedCountB = 0;
          matrixRows.forEach(function (r) { if (r.locks && r.locks[b]) lockedCountB++; });
          var bAllLocked = lockedCountB === matrixRows.length;
          var bAllOpen = lockedCountB === 0;
          var pillClass = bAllLocked ? "psyl" : (bAllOpen ? "sched" : "pdate");
          var icon = bAllLocked ? "lock" : (bAllOpen ? "lock_open" : "tune");
          var label = b;
          return '<span class="ex-status ' + pillClass + '" style="cursor:pointer;display:inline-flex;align-items:center;gap:3px;font-size:11px;padding:3px 8px;" data-open-bucket="' + b + '" title="' + (bAllLocked ? 'Locked for all classes' : (bAllOpen ? 'Open for all classes' : 'Partially locked')) + '"><i class="material-icons" style="font-size:12px;">' + icon + '</i>' + label + '</span>';
        }).join(" ");

        banner.innerHTML =
          '<div style="background:#f8fafc;border:1px solid var(--border);border-radius:10px;padding:8px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;box-shadow:var(--shadow-sm);">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
              '<div style="display:flex;align-items:center;gap:5px;font-size:12.5px;font-weight:700;color:var(--text-main);">' +
                '<i class="material-icons" style="font-size:17px;color:var(--maroon);">admin_panel_settings</i> Lock Status:' +
              '</div>' +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' + pills + '</div>' +
            '</div>' +
            '<button type="button" class="ex-abtn ex-banner-matrix" style="padding:4px 10px;font-size:12px;margin-left:auto;"><i class="material-icons" style="font-size:14px;">admin_panel_settings</i> Lock Manager</button>' +
          '</div>';

        Array.prototype.forEach.call(banner.querySelectorAll("[data-open-bucket]"), function (p) {
          p.addEventListener("click", function () {
            openSmartLockModal(p.getAttribute("data-open-bucket"));
          });
        });
        var mxBtnAll = banner.querySelector(".ex-banner-matrix");
        if (mxBtnAll) {
          mxBtnAll.addEventListener("click", function () {
            openSmartLockModal("");
          });
        }
      }
    }

    function openSmartLockModal(initialBucket) {
      if (initialBucket && $("exSchLockModalBucketSel")) {
        $("exSchLockModalBucketSel").value = initialBucket;
      }
      renderSmartLockModalMatrix();
      P.openModal("exSchLockModal");
    }

    function renderSmartLockModalMatrix() {
      var body = $("exSchLockModalBody");
      if (!body) return;
      if (!st.lockMatrix) {
        body.innerHTML = '<div class="ex-loading"><i class="material-icons">sync</i>Loading lock matrix…</div>';
        P.api("locksGetMatrix", [], { overlay: false }).then(function (m) {
          st.lockMatrix = m;
          renderSmartLockModalMatrix();
        }).catch(function (e) {
          body.innerHTML = '<div class="ex-empty"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>";
        });
        return;
      }

      var buckets = lockBucketList(st.lockMatrix.buckets);
      var rows = st.lockMatrix.rows || [];
      if (!rows.length) {
        body.innerHTML = '<div class="ex-empty"><i class="material-icons">groups</i>No high-school classes found.</div>';
        return;
      }

      var activeBucket = $("exSchLockModalBucketSel") ? $("exSchLockModalBucketSel").value : "";
      var html = '<div class="ex-tablewrap" style="margin:0;"><table class="ex-table" style="font-size:12.5px;"><thead><tr><th class="name" style="width:110px;">Class</th>';
      buckets.forEach(function (b) {
        var sub = b === "FA-1" ? "CT 1-2" : (b === "FA-2" ? "CT 3-4" : (b === "SA-1" ? "Term 1" : (b === "FA-3" ? "CT 5-6" : (b === "FA-4" ? "CT 7-8" : (b === "MT" ? "Mid Term" : "Final")))));
        var isColActive = b === activeBucket;
        var colStyle = isColActive ? 'background:rgba(243,112,33,0.08);border-left:2px solid var(--accent);border-right:2px solid var(--accent);' : '';
        html += '<th style="text-align:center;' + colStyle + '">' + esc(b) + '<br><span style="font-size:10px;font-weight:normal;color:var(--text-muted);">' + esc(sub) + '</span></th>';
      });
      html += '</tr></thead><tbody>';

      rows.forEach(function (row) {
        html += '<tr><td class="name"><b>Class ' + esc(row.class) + '</b></td>';
        buckets.forEach(function (b) {
          var locked = !!(row.locks && row.locks[b]);
          var isColActive = b === activeBucket;
          var tdStyle = isColActive ? 'background:rgba(243,112,33,0.05);border-left:2px solid rgba(243,112,33,0.3);border-right:2px solid rgba(243,112,33,0.3);' : '';
          var btnClass = locked ? "danger" : "";
          var style = locked ? "" : "border-color:#16a34a;color:#16a34a;background:#fff;";
          var icon = locked ? "lock" : "lock_open";
          var txt = locked ? "Locked" : "Open";
          html += '<td style="text-align:center;' + tdStyle + '"><button type="button" class="ex-abtn ' + btnClass + ' smlock-cell" data-class="' + esc(row.class) + '" data-bucket="' + esc(b) + '" data-locked="' + (locked ? "1" : "0") + '" style="' + style + 'padding:4px 8px;font-size:11.5px;"><i class="material-icons" style="font-size:13px;">' + icon + '</i> ' + txt + '</button></td>';
        });
        html += '</tr>';
      });
      html += '</tbody></table></div>';
      body.innerHTML = html;

      Array.prototype.forEach.call(body.querySelectorAll(".smlock-cell"), function (btn) {
        btn.addEventListener("click", function () {
          var cls = btn.getAttribute("data-class");
          var bucket = btn.getAttribute("data-bucket");
          var willLock = btn.getAttribute("data-locked") !== "1";
          btn.disabled = true;
          btn.innerHTML = '<i class="material-icons" style="animation:spin 1s linear infinite;font-size:13px;display:inline-block;vertical-align:middle;">sync</i>';

          // Optimistic local update
          var r = (st.lockMatrix.rows || []).find(function (x) { return x.class === cls; });
          if (r) {
            r.locks = r.locks || {};
            r.locks[bucket] = willLock;
          }

          P.api("locksSetBucket", [cls, bucket, willLock, me]).then(function () {
            toast((willLock ? "Locked " : "Unlocked ") + "Class " + cls + " · " + bucket, "ok");
            renderSmartLockModalMatrix();
            renderLockBanner(st.lastScheduleRows || [], $("exSchExam").value, $("exSchClass").value);
          }).catch(function (e) {
            toast("Error: " + (e.message || e), "err");
            if (r) r.locks[bucket] = !willLock;
            renderSmartLockModalMatrix();
          });
        });
      });
    }

    function renderReadiness(rows, examName) {
      var readinessHost = $("exSchReadiness");

      // Update Examination Readiness Summary
      if (readinessHost) {
        if (rows && rows.length > 0) {
          var totalRows = rows.length;
          var submittedCount = 0;
          var pendingCount = 0;
          rows.forEach(function (r) {
            var hasSyl = !!sylText(r);
            if (hasSyl) submittedCount++;
            else pendingCount++;
          });
          var pct = Math.round((submittedCount / totalRows) * 100);
          var badgeClass = pct === 100 ? "sched" : (submittedCount > 0 ? "pdate" : "psyl");
          var badgeLabel = pct === 100 ? "Ready (100%)" : (submittedCount > 0 ? ("Partially Ready (" + pct + "% · " + submittedCount + "/" + totalRows + " mapped)") : "Pending Syllabus Mapping (0/" + totalRows + ")");
          readinessHost.style.display = "block";
          readinessHost.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;background:#f8fafc;border:1px solid var(--border);border-radius:8px;padding:8px 14px;font-size:13px;">' +
            '<div><b>Examination Readiness:</b> <span class="ex-status ' + badgeClass + '" style="margin-left:8px;">' + badgeLabel + '</span>' +
            (pendingCount > 0 ? (' <span style="color:var(--text-muted);font-size:12px;margin-left:8px;">(' + pendingCount + ' portion' + (pendingCount > 1 ? 's' : '') + ' pending teacher mapping)</span>') : '') +
            '</div>' +
            (examName ? ('<span class="ex-note" style="margin:0;"><b>' + esc(examName) + '</b></span>') : '') +
          '</div>';
        } else {
          readinessHost.style.display = "none";
        }
      }
    }
    function renderSchedule(rows, examName, className) {
      var body = $("exSchBody");

      // Render Smart Lock Banner for Schedule
      renderLockBanner(rows, examName, className);
      renderReadiness(rows, examName);

      if (!rows.length) { body.innerHTML = '<div class="ex-empty"><i class="material-icons">event_busy</i>No exams match this filter. Create exams with “New Exam”, then schedule them here.</div>'; return; }

      var isMob = (window.innerWidth || document.documentElement.clientWidth || 0) <= 900;
      if (isMob) {
        var byDate = {};
        rows.forEach(function (r) {
          var d = r.date || "Unscheduled";
          byDate[d] = byDate[d] || [];
          byDate[d].push(r);
        });
        var dates = Object.keys(byDate).sort();
        var htmlMob = '<div class="ex-mob-sch-container">';
        dates.forEach(function (d) {
          var dRows = byDate[d];
          var dateHeading = d === "Unscheduled" ? "⚠️ Needs Date / Unscheduled" : ("📅 " + P.prettyDate(d) + " (" + dayName(d) + ")");
          htmlMob += '<div class="ex-mob-sch-group">';
          htmlMob += '<div class="ex-mob-sch-datehead">' + dateHeading + ' (' + dRows.length + ')</div>';
          dRows.forEach(function (r) {
            htmlMob +=
              '<div class="ex-mob-sch-card">' +
                '<div class="ex-mob-sch-top">' +
                  '<div>' +
                    '<div class="ex-mob-sch-title">' + esc(r.gradeLabel || r.grade) + ' · ' + esc(r.subject || "-") + '</div>' +
                    '<div class="ex-mob-sch-meta">' +
                      '<span><b>' + esc(r.examName) + '</b></span>' +
                      (r.marks ? ('<span>Max: ' + esc(r.marks) + '</span>') : '') +
                    '</div>' +
                  '</div>' +
                  statusPill(r.status) +
                '</div>' +
                (sylText(r) ? ('<div class="ex-mob-sch-syl"><b>Portions:</b> ' + esc(sylText(r)) + '</div>') : '') +
                (!P.isMobileAdmin(session) ? ('<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px;"><button type="button" class="ex-abtn" data-syl-row="' + r.rowId + '"><i class="material-icons">library_books</i> Syllabus</button><button type="button" class="ex-abtn" data-edit-sch="' + r.rowId + '"><i class="material-icons">edit</i> Edit</button></div>') : '') +
              '</div>';
          });
          htmlMob += '</div>';
        });
        htmlMob += '</div>';
        body.innerHTML = htmlMob;
        Array.prototype.forEach.call(body.querySelectorAll("[data-edit-sch]"), function (b) {
          b.addEventListener("click", function () {
            openEdit(+b.getAttribute("data-edit-sch"));
          });
        });
        wireSylButtons(body);
        return;
      }

      /* Desktop View */
      var showClass = !className;
      var html = '<div class="ex-toolbar" style="align-items:flex-end;">' +
        '<div class="ex-field"><label>Set ALL dates to</label><input type="date" id="exBulkDate"></div>' +
        '<button class="ex-abtn" id="exBulkDateBtn"><i class="material-icons">event</i> Apply</button>' +
        '<div class="ex-field"><label>Set ALL max to</label><input class="ex-in max" type="number" min="0" id="exBulkMax"></div>' +
        '<button class="ex-abtn" id="exBulkMaxBtn"><i class="material-icons">grade</i> Apply</button>' +
        '<span class="ex-note">' + rows.length + " row" + (rows.length > 1 ? "s" : "") + (examName ? " · " + esc(examName) : "") + (className ? " · " + esc(className) : "") + "</span></div>";
      html += '<div class="ex-tablewrap"><table class="ex-table"><thead><tr>' +
        (showClass ? '<th class="name">Class</th>' : "") + '<th class="name">Subject</th>' + (examName ? "" : "<th>Exam</th>") +
        "<th>Date</th><th>Day</th><th>Max</th><th class='sylh'>Syllabus</th><th>Status</th></tr></thead><tbody>";
      rows.forEach(function (r) {
        html += '<tr data-row="' + r.rowId + '" data-odate="' + esc(r.date || "") + '" data-omax="' + esc(r.marks || "") + '">' +
          (showClass ? '<td class="name">' + esc(r.gradeLabel || r.grade) + "</td>" : "") +
          '<td class="name">' + esc(r.subject || "-") + "</td>" + (examName ? "" : "<td class='sch-exam'>" + esc(r.examName) + "</td>") +
          '<td><input class="ex-in date sch-date" type="date" value="' + esc(r.date || "") + '"></td>' +
          '<td class="sch-day" style="font-size:12px;color:var(--text-muted);">' + dayName(r.date) + "</td>" +
          '<td><input class="ex-in max sch-max" type="number" min="0" value="' + esc(r.marks || "") + '"></td>' +
          '<td class="sch-syl">' + sylCell(r) + "</td>" +
          '<td class="sch-status">' + statusPill(r.status) + "</td></tr>";
      });
      html += "</tbody></table></div><div class='ex-actbar'><button class='btn btn-success' id='exSchSave' style='width:auto;padding:11px 18px;'><i class='material-icons' style='color:#fff;'>save</i> Save All</button><span class='ex-note'>Only changed rows are written. Blank date = unschedule.</span></div>";
      body.innerHTML = html;
      Array.prototype.forEach.call(body.querySelectorAll(".sch-date"), function (inp) { inp.addEventListener("change", function () { var tr = inp.closest("tr"); tr.querySelector(".sch-day").textContent = dayName(inp.value); }); });
      $("exBulkDateBtn").addEventListener("click", function () { var v = $("exBulkDate").value || ""; Array.prototype.forEach.call(body.querySelectorAll(".sch-date"), function (inp) { inp.value = v; inp.closest("tr").querySelector(".sch-day").textContent = dayName(v); }); });
      $("exBulkMaxBtn").addEventListener("click", function () { var v = $("exBulkMax").value || ""; Array.prototype.forEach.call(body.querySelectorAll(".sch-max"), function (inp) { inp.value = v; }); });
      $("exSchSave").addEventListener("click", saveSchedule);
      wireSylButtons(body);
    }

    /* ---------------- syllabus from the schedule list ---------------- */
    function sylCell(r) {
      var t = sylText(r);
      return '<button type="button" class="ex-sylcell' + (t ? "" : " none") + '" data-syl-row="' + r.rowId + '" title="' + esc(t || "Add syllabus") + '"><span>' + (t ? esc(t) : "Add syllabus") + '</span><i class="material-icons">' + (t ? "edit" : "add") + "</i></button>";
    }
    function wireSylButtons(host) {
      Array.prototype.forEach.call(host.querySelectorAll("[data-syl-row]"), function (b) { b.addEventListener("click", function () { openSyllabus(b.getAttribute("data-syl-row")); }); });
    }
    function openSyllabus(rowId) {
      var r = (st.lastScheduleRows || []).find(function (x) { return String(x.rowId) === String(rowId); }); if (!r) return;
      st.sylRow = r;
      $("exSylTitle").textContent = "Syllabus \u00B7 " + (r.gradeLabel || r.grade) + " " + r.subject;
      $("exSylInfo").textContent = r.examName + (r.date ? " \u00B7 " + P.prettyDate(r.date) : " \u00B7 No date yet");
      $("exSylText").value = sylText(r);
      P.openModal("exSylModal");
    }
    /* Saves the syllabus of one exam only. The row is updated in place, so unsaved dates and marks in the table stay as typed. */
    function saveSyllabus() {
      var r = st.sylRow, t = $("exSylText").value.trim(); if (!r) return;
      if (t === sylText(r)) { P.closeModal("exSylModal"); toast("No changes to save.", "ok"); return; }
      if (!t && !confirm("Remove the syllabus of this exam?")) return;
      var b = $("exSylSave"); b.disabled = true;
      P.api("examBulkSaveSchedule", [[{ rowId: r.rowId, syllabus: t }]]).then(function (res) {
        if (!res || !res.success || !res.saved) throw new Error((res && res.error) || "the syllabus was not saved");
        r.syllabus = t; r.lessonsRaw = "";
        if (r.date && r.date >= P.todayIso()) r.status = t ? "SCHEDULED" : "PENDING_SYLLABUS";
        P.closeModal("exSylModal"); toast("Syllabus saved.", "ok"); loadKpis();
        var tr = $("exSchBody").querySelector('tr[data-row="' + r.rowId + '"]');
        if (tr) {
          tr.querySelector(".sch-syl").innerHTML = sylCell(r); tr.querySelector(".sch-status").innerHTML = statusPill(r.status); wireSylButtons(tr);
          renderReadiness(st.lastScheduleRows, $("exSchExam").value);
        } else loadSchedule();
      }).catch(function (e) { toast("Error: " + (e.message || e), "err"); }).finally(function () { b.disabled = false; });
    }
    function saveSchedule() {
      var updates = [];
      Array.prototype.forEach.call($("exSchBody").querySelectorAll("tbody tr"), function (tr) {
        var od = tr.getAttribute("data-odate") || "", om = tr.getAttribute("data-omax") || "";
        var nd = tr.querySelector(".sch-date").value || "", nm = tr.querySelector(".sch-max").value || "";
        if (nd !== od || nm !== om) updates.push({ rowId: tr.getAttribute("data-row"), date: nd, marks: nm });
      });
      if (!updates.length) { toast("No changes to save.", "err"); return; }
      var b = $("exSchSave"); b.disabled = true; b.innerHTML = '<i class="material-icons" style="color:#fff;">sync</i> Saving…';
      P.api("examBulkSaveSchedule", [updates]).then(function (res) {
        toast(res && res.success ? ("Saved " + res.saved + " row(s).") : ("Failed: " + ((res && res.error) || "unknown")), res && res.success ? "ok" : "err");
        loadSchedule(); loadKpis();
      }).catch(function (e) { toast("Error: " + (e.message || e), "err"); }).finally(function () { b.disabled = false; b.innerHTML = '<i class="material-icons" style="color:#fff;">save</i> Save All'; });
    }

    /* ---------------- new / edit exam ---------------- */
    function openCreate() {
      st.editingRow = null; st.pickLessons = [];
      $("exFormTitle").textContent = "New Exam";
      $("exFormSubmit").innerHTML = '<i class="material-icons" style="color:#fff;">save</i> Create Exam';
      $("exFormDelete").style.display = "none";
      clearForm(); loadPresets(); fillGrades(); P.openModal("exFormModal");
    }
    function openEdit(rowId) {
      st.editingRow = rowId; st.pickLessons = [];
      $("exFormTitle").textContent = "Edit Exam";
      $("exFormSubmit").innerHTML = '<i class="material-icons" style="color:#fff;">save</i> Save Changes';
      $("exFormDelete").style.display = "inline-flex";
      clearForm(); fillGrades(); P.openModal("exFormModal");
      loadPresets(function () {
        P.api("getAdminExamById", [rowId], { overlay: false }).then(function (e) {
          if (!e) { toast("Could not load exam.", "err"); P.closeModal("exFormModal"); return; }
          setGradeFuzzy(e.grade);
          gradeChanged(function () {
            setSubjectFuzzy(e.subject);
            st.pickLessons = (e.lessons || []).slice();
            $("exfSyl").value = e.lessonsRaw || ""; updatePickLabel();
          });
          var known = (st.presets || []).some(function (p) { return p.name === e.examName; });
          if (known) { $("exfNameSel").value = e.examName; toggleNewName(false); nameSelChanged(); } else { toggleNewName(true); $("exfNewName").value = e.examName; }
          $("exfDate").value = e.date || ""; $("exfMarks").value = e.marks || "";
        });
      });
    }
    function clearForm() {
      ["exfNewName", "exfDate", "exfMarks", "exfSyl"].forEach(function (id) { var el = $(id); if (el) el.value = ""; });
      $("exfNameSel").value = ""; toggleNewName(false); st.pickLessons = []; updatePickLabel();
    }
    function fillGrades() {
      $("exfGrade").innerHTML = '<option value="">Select class…</option>' + GRADES.map(function (g) { return '<option value="' + g + '">' + g + "</option>"; }).join("");
      $("exfSubject").innerHTML = '<option value="">Select subject…</option>';
    }
    function loadPresets(cb) {
      if (st.presets.length) { renderPresets(); if (cb) cb(); return; }
      $("exfNameSel").innerHTML = '<option value="">Loading exam names…</option>';
      P.api("getExamNamePresets", [], { overlay: false }).then(function (list) { st.presets = list || []; renderPresets(); if (cb) cb(); }).catch(function () { st.presets = []; renderPresets(); if (cb) cb(); });
    }
    function renderPresets() {
      var list = st.presets || [];
      if (!list.length) { $("exfNameSel").innerHTML = '<option value="">— none yet, tap “New type” —</option>'; toggleNewName(true); return; }
      $("exfNameSel").innerHTML = '<option value="">Select an exam type…</option>' + list.map(function (p) { return '<option value="' + esc(p.name) + '">' + esc(p.name) + (p.defaultMarks ? " (" + esc(p.defaultMarks) + " marks)" : "") + "</option>"; }).join("");
    }
    function nameSelChanged() {
      var name = $("exfNameSel").value; if (!name) return;
      var preset = (st.presets || []).find(function (p) { return p.name === name; });
      if (preset && preset.defaultMarks && !$("exfMarks").value) $("exfMarks").value = preset.defaultMarks;
    }
    function toggleNewName(on) {
      st.newName = !!on;
      $("exfNameSel").style.display = on ? "none" : "";
      $("exfNewWrap").style.display = on ? "block" : "none";
      $("exfNewToggle").innerHTML = on ? '<i class="material-icons" style="font-size:16px;">list</i> Use existing' : '<i class="material-icons" style="font-size:16px;">add</i> New type';
    }
    function gradeChanged(after) {
      var g = $("exfGrade").value, sel = $("exfSubject");
      sel.innerHTML = '<option value="">Loading…</option>';
      if (!g) { sel.innerHTML = '<option value="">Select subject…</option>'; return; }
      P.api("getAdminSubjectsForGrade", [g], { overlay: false }).then(function (subs) {
        var list = (subs && subs.length) ? subs : ["General"];
        sel.innerHTML = '<option value="">Select subject…</option>' + list.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + "</option>"; }).join("");
        if (after) after();
      });
    }
    /* The lesson picker serves the exam form and the syllabus window; each has its own text box. */
    function openPicker(e, row) {
      st.pickFor = row || null;
      var g = row ? row.grade : $("exfGrade").value, subj = row ? row.subject : $("exfSubject").value, curRow = row ? row.rowId : st.editingRow;
      if (!g || !subj) { toast("Choose class and subject first.", "err"); return; }
      $("exPickBody").innerHTML = '<div class="ex-loading"><i class="material-icons">sync</i></div>';
      P.openModal("exPickModal");

      var isMaths = /^(math|maths|mathematics|maths-1|maths-2)$/i.test(String(subj).trim());
      var gn = gradeNumFromClass(g);
      var isHighSchool = (gn !== null && gn >= 8 && gn <= 10);

      var fetchPromise;
      if (isMaths && isHighSchool) {
        fetchPromise = Promise.all([
          P.api("getSyllabusMasterLessons", [g, "Maths"], { overlay: false }).catch(function () { return []; }),
          P.api("getSyllabusMasterLessons", [g, "Maths-2"], { overlay: false }).catch(function () { return []; })
        ]).then(function (results) {
          var m1 = (results[0] || []).map(function (l) { l._strand = "Maths-1"; return l; });
          var m2 = (results[1] || []).map(function (l) { l._strand = "Maths-2"; return l; });
          if (!m1.length) {
            return P.api("getSyllabusMasterLessons", [g, "Maths-1"], { overlay: false }).catch(function () { return []; }).then(function (m1alt) {
              m1 = (m1alt || []).map(function (l) { l._strand = "Maths-1"; return l; });
              return m1.concat(m2);
            });
          }
          return m1.concat(m2);
        });
      } else {
        fetchPromise = P.api("getSyllabusMasterLessons", [g, subj], { overlay: false });
      }

      fetchPromise.then(function (list) {
        if (!list || !list.length) { $("exPickBody").innerHTML = '<div class="ex-empty"><i class="material-icons">inbox</i>No lessons in Syllabus Master for this class/subject.</div>'; return; }
        var sel = {}; sylList($(row ? "exSylText" : "exfSyl").value).forEach(function (x) { sel[x.toLowerCase()] = true; });
        var existingExams = st.lastScheduleRows || [];
        $("exPickBody").innerHTML = list.map(function (l, i) {
          var on = sel[l.name.toLowerCase()];
          var strand = l._strand ? ('<span class="ex-strand-badge ' + (l._strand === "Maths-1" ? "maths-1" : "maths-2") + '" style="margin-left:6px;font-size:11px;font-weight:700;padding:2px 6px;border-radius:4px;' + (l._strand === "Maths-1" ? "background:#dbeafe;color:#1e40af;" : "background:#fce7f3;color:#9d174d;") + '">' + esc(l._strand) + '</span>') : "";
          var mappedExams = findExamsForLesson(l.name, existingExams, curRow, g, subj);
          var mappedTag = mappedExams.length ? ('<span class="ex-mapped-tag" title="Already mapped in: ' + esc(mappedExams.join(', ')) + '"><i class="material-icons">history_edu</i>' + esc(mappedExams.join(', ')) + '</span>') : '';
          return '<label class="ex-pickitem ' + (on ? "on" : "") + '" data-name="' + esc(l.name) + '"><input type="checkbox" ' + (on ? "checked" : "") + '><span class="no">' + esc(l.lessonNo || (i + 1)) + '</span><span class="nm">' + esc(l.name) + strand + mappedTag + '</span><span class="mo">' + esc(l.targetMonth || "") + "</span></label>";
        }).join("");
        Array.prototype.forEach.call($("exPickBody").querySelectorAll(".ex-pickitem input"), function (c) { c.addEventListener("change", function () { c.closest(".ex-pickitem").classList.toggle("on", c.checked); }); });
      }).catch(function (e) {
        $("exPickBody").innerHTML = '<div class="ex-empty"><i class="material-icons">error_outline</i>' + esc(e.message || e) + '</div>';
      });
    }
    function commitPicker() {
      var picked = [];
      Array.prototype.forEach.call($("exPickBody").querySelectorAll(".ex-pickitem"), function (l) { var c = l.querySelector("input"); if (c && c.checked) picked.push(l.getAttribute("data-name")); });
      if (!picked.length) { toast("Select at least one lesson.", "err"); return; }
      var box = $(st.pickFor ? "exSylText" : "exfSyl"), listed = {}, on = {}, have = {};
      Array.prototype.forEach.call($("exPickBody").querySelectorAll(".ex-pickitem"), function (l) { listed[l.getAttribute("data-name").trim().toLowerCase()] = true; });
      picked.forEach(function (n) { on[n.trim().toLowerCase()] = true; });
      /* page numbers and other typed notes are not in the lesson list: keep them, only the ticked lessons change */
      var out = sylList(box.value).filter(function (x) { var k = x.toLowerCase(); return !listed[k] || on[k]; }), at = 0;
      out.forEach(function (x, i) { var k = x.toLowerCase(); have[k] = true; if (listed[k]) at = i + 1; });
      var add = picked.filter(function (n) { return !have[n.trim().toLowerCase()]; });
      out.splice.apply(out, [at, 0].concat(add));
      box.value = out.join("; ");
      if (!st.pickFor) { st.pickLessons = out; updatePickLabel(); }
      P.closeModal("exPickModal");
    }
    function updatePickLabel() { var n = st.pickLessons.length; $("exfPickLbl").textContent = n > 0 ? (n + " lesson" + (n > 1 ? "s" : "") + " picked") : "Pick lessons"; }
    function submitForm() {
      var examName = st.newName ? ($("exfNewName").value || "").trim() : ($("exfNameSel").value || "").trim();
      var freeText = String($("exfSyl").value || "").trim();
      var useLessons = st.pickLessons.length > 0 && freeText === st.pickLessons.join("; ");
      var payload = { examName: examName, grade: $("exfGrade").value, subject: $("exfSubject").value, date: $("exfDate").value, marks: $("exfMarks").value.trim(), lessons: useLessons ? st.pickLessons.slice() : [], syllabusText: useLessons ? "" : freeText };
      if (!payload.examName || !payload.grade || !payload.subject) { toast("Exam name, class and subject are required.", "err"); return; }
      var done = function (res) { if (res && res.success) { P.closeModal("exFormModal"); refreshCurrent(); loadKpis(); toast("Saved.", "ok"); } else toast("Save failed: " + ((res && res.error) || "unknown"), "err"); };
      if (st.editingRow) P.api("updateAdminExam", [st.editingRow, payload]).then(done).catch(function (e) { toast("Error: " + (e.message || e), "err"); });
      else P.api("createAdminExam", [payload]).then(done).catch(function (e) { toast("Error: " + (e.message || e), "err"); });
    }
    function deleteExam() {
      if (!st.editingRow) return;
      if (!confirm("Delete this exam permanently?")) return;
      P.api("deleteAdminExam", [st.editingRow]).then(function (res) { if (res && res.success) { P.closeModal("exFormModal"); refreshCurrent(); loadKpis(); toast("Deleted.", "ok"); } else toast("Delete failed.", "err"); }).catch(function (e) { toast("Error: " + (e.message || e), "err"); });
    }
    function refreshCurrent() { if (st.tab === "overview") loadCalendar(); else if (st.tab === "schedule") loadSchedule(); }

    /* ---------------- LOCKS tab (NEW) ---------------- */
    function initLocks() {
      $("exPaneLocks").innerHTML =
        '<p class="view-description" style="margin-top:0;">Lock a class + assessment to stop teachers entering or editing marks (academic and holistic together). Management can still edit while locked.</p>' +
        '<div id="exLocksBody"><div class="ex-loading"><i class="material-icons">sync</i></div></div>';
      loadLocks();
    }
    function loadLocks() {
      P.api("locksGetMatrix", [], { overlay: false }).then(function (m) { renderLocks(m || { buckets: BUCKET_SEQ, rows: [] }); }).catch(function (e) { $("exLocksBody").innerHTML = '<div class="ex-empty"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>"; });
    }
    function renderLocks(m) {
      var buckets = lockBucketList(m.buckets), rows = m.rows || [];
      if (!rows.length) { $("exLocksBody").innerHTML = '<div class="ex-empty"><i class="material-icons">groups</i>No high-school classes found yet.</div>'; return; }
      var html = '<div class="ex-tablewrap"><table class="ex-table"><thead><tr><th class="name">Class</th>';
      buckets.forEach(function (b) { html += "<th>" + esc(b === "MT" ? "Mid Term" : b) + "</th>"; });
      html += "</tr></thead><tbody>";
      rows.forEach(function (row) {
        html += '<tr><td class="name">' + esc(row.class) + "</td>";
        buckets.forEach(function (b) {
          var locked = !!row.locks[b];
          html += '<td><button class="ex-abtn ' + (locked ? "danger" : "") + ' lockcell" data-class="' + esc(row.class) + '" data-bucket="' + esc(b) + '" data-locked="' + (locked ? "1" : "0") + '"><i class="material-icons">' + (locked ? "lock" : "lock_open") + "</i> " + (locked ? "Locked" : "Open") + "</button></td>";
        });
        html += "</tr>";
      });
      html += "</tbody></table></div>";
      $("exLocksBody").innerHTML = html;
      Array.prototype.forEach.call($("exLocksBody").querySelectorAll(".lockcell"), function (b) {
        b.addEventListener("click", function () {
          var cls = b.getAttribute("data-class"), bucket = b.getAttribute("data-bucket"), willLock = b.getAttribute("data-locked") !== "1";
          var paint = function (locked) {
            b.classList.toggle("danger", locked); b.setAttribute("data-locked", locked ? "1" : "0");
            b.innerHTML = '<i class="material-icons">' + (locked ? "lock" : "lock_open") + "</i> " + (locked ? "Locked" : "Open");
          };
          b.disabled = true; paint(willLock); /* shown at once; put back if the server refuses */
          P.api("locksSetBucket", [cls, bucket, willLock, me], { overlay: false }).then(function () { toast((willLock ? "Locked " : "Unlocked ") + cls + " · " + bucket, "ok"); })
            .catch(function (e) { paint(!willLock); toast("Error: " + (e.message || e), "err"); }).finally(function () { b.disabled = false; });
        });
      });
    }

    /* ---------------- HOLISTIC tab (management responsible entry) ---------------- */
    function initAdminHolistic() {
      var host = $("exPaneHolistic");
      host.innerHTML = '<p class="view-description" style="margin-top:0;">Assign the responsible teacher for each holistic parameter across Classes 6–10.</p>' +
        '<div class="ex-toolbar"><div class="ex-field"><label>Assessment</label><select id="haBucket">' +
          BUCKET_SEQ.map(function (bucket) { return '<option value="' + bucket + '">' + bucket + '</option>'; }).join('') +
        '</select></div></div>' +
        '<div id="haBody"><div class="ex-loading"><i class="material-icons">sync</i><div>Loading responsibility matrix…</div></div></div>';
      var classes = ["6", "7", "8", "9", "10"], teachers = [];
      function normalizeClasses(list) {
        var found = (list || []).filter(function (c) { var n = gradeNumFromClass(c); return n >= 6 && n <= 10; });
        return found.length ? found : classes;
      }
      function teacherName(t) { return typeof t === "string" ? t : (t.name || t.teacher || t.fullName || t.email || ""); }
      function normalizeTeachers(list) {
        var rows = Array.isArray(list) ? list : ((list && (list.teachers || list.staff || list.users || list.rows)) || []);
        return rows.filter(function (t) {
          var role = String(typeof t === "string" ? "" : (t.role || t.designation || t.type || t.department || "")).toLowerCase();
          return !role || /teacher|faculty|pet|physical/.test(role);
        }).map(teacherName).filter(Boolean).filter(function (name, index, arr) { return arr.indexOf(name) === index; });
      }
      function getTeacherList() {
        var calls = ["getTeachers", "getStaff", "getUsers"];
        function next(i) {
          if (i >= calls.length) return Promise.resolve([]);
          return P.api(calls[i], [], { overlay: false }).then(function (res) { var list = normalizeTeachers(res); return list.length ? list : next(i + 1); }).catch(function () { return next(i + 1); });
        }
        return next(0);
      }
      Promise.all([
        P.api("marksGetHighSchoolClasses", [], { overlay: false }).catch(function () { return []; }),
        getTeacherList()
      ]).then(function (result) {
        classes = normalizeClasses(result[0]); teachers = result[1] || [];
        renderMatrix();
      });
      $("haBucket").addEventListener("change", renderMatrix);
      function renderMatrix() {
        var bucket = $("haBucket").value;
        loading("haBody", "Loading " + bucket + " responsibilities…");
        Promise.all(classes.map(function (cls) {
          return P.api("progressGetClassData", [cls, bucket], { overlay: false }).then(function (data) {
            return P.api("getHolisticResponsibilityMatrix", [cls, bucket], { overlay: false }).catch(function () { return { assignments: [] }; }).then(function (matrix) {
              var assignments = (matrix && matrix.assignments) || [];
              return Promise.all(teachers.map(function (teacher) {
                return P.api("getHolisticAssignments", [teacher, cls, bucket], { overlay: false }).then(function (res) {
                  return ((res && res.parameters) || []).map(function (p) { return { parameter: p.parameter, teacher: teacher }; });
                }).catch(function () { return []; });
              })).then(function (visible) {
                var merged = {}, all = assignments.concat([].concat.apply([], visible));
                all.forEach(function (a) { var teacher = a.teacher || a.teacherName || a.assignedTo || ""; if (a.parameter && teacher) merged[a.parameter] = { parameter: a.parameter, teacher: teacher }; });
                return { cls: cls, params: (data && data.holisticParams) || [], assignments: Object.keys(merged).map(function (key) { return merged[key]; }) };
              });
            });
          }).catch(function () { return { cls: cls, params: [], assignments: [] }; });
        })).then(function (sets) {
          var parameterNames = [];
          sets.forEach(function (set) { set.params.forEach(function (p) { if (parameterNames.indexOf(p.parameter) < 0) parameterNames.push(p.parameter); }); });
          if (bucket === "SA-1" && parameterNames.indexOf("Height & Weight") < 0) {
            parameterNames.push("Height & Weight");
            sets.forEach(function (set) { if (!set.params.some(function (p) { return p.parameter === "Height & Weight"; })) set.params.push({ parameter: "Height & Weight" }); });
          }
          if (!parameterNames.length) { empty("haBody", "No holistic parameters found for " + bucket + ".", "assignment_ind"); return; }
          sets.forEach(function (set) {
            (set.assignments || []).forEach(function (a) {
              var existing = a.teacher || a.teacherName || a.assignedTo || "";
              if (existing && teachers.indexOf(existing) < 0) teachers.push(existing);
            });
          });
          teachers.sort(function (a, b) { return String(a).localeCompare(String(b)); });
          var options = '<option value="">Unassigned</option>' + teachers.map(function (name) { return '<option value="' + esc(name) + '">' + esc(name) + '</option>'; }).join('');
          var head = '<tr><th class="name">Class</th>' + parameterNames.map(function (parameter) { return '<th>' + esc(parameter) + '</th>'; }).join('') + '</tr>';
          var body = sets.map(function (set) {
            var current = {}; set.assignments.forEach(function (a) { current[a.parameter] = a.teacher || a.teacherName || a.assignedTo || ""; });
            var available = set.params.map(function (p) { return p.parameter; });
            return '<tr data-class="' + esc(set.cls) + '"><td class="name">' + esc(set.cls) + '</td>' + parameterNames.map(function (parameter) {
              if (available.indexOf(parameter) < 0) return '<td class="ha-na">—</td>';
              return '<td data-parameter="' + esc(parameter) + '"><select class="ha-teacher">' + options + '</select></td>';
            }).join('') + '</tr>';
          }).join('');
          $("haBody").innerHTML = '<div class="ha-assign"><div class="ex-tablewrap ha-matrix-wrap"><table class="ex-table ha-matrix"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div><div class="ex-actbar"><button class="btn btn-success" id="haSave" style="width:auto"><i class="material-icons" style="color:#fff">save</i> Save Responsibilities</button></div></div>';
          sets.forEach(function (set) {
            var current = {}; set.assignments.forEach(function (a) { current[a.parameter] = a.teacher || a.teacherName || a.assignedTo || ""; });
            var tr = Array.prototype.filter.call($("haBody").querySelectorAll('tbody tr'), function (row) { return row.getAttribute('data-class') === String(set.cls); })[0];
            if (tr) Array.prototype.forEach.call(tr.querySelectorAll('td[data-parameter]'), function (td) { td.querySelector('select').value = current[td.getAttribute('data-parameter')] || ""; });
          });
          $("haSave").addEventListener('click', function () {
            var jobs = Array.prototype.map.call($("haBody").querySelectorAll('tbody tr'), function (tr) {
              var assignments = Array.prototype.map.call(tr.querySelectorAll('td[data-parameter]'), function (td) { return { parameter: td.getAttribute('data-parameter'), teacher: td.querySelector('select').value }; });
              return P.api("saveHolisticResponsibilityMatrix", [{ className: tr.getAttribute('data-class'), bucket: bucket, assignments: assignments, updatedBy: me }]);
            });
            Promise.all(jobs).then(function () { toast('Holistic responsibilities saved.', 'ok'); }).catch(function (e) { toast('Error: ' + (e.message || e), 'err'); });
          });
        });
      }
    }

    /* =====================================================================
       REPORTS tab (tabulation + progress reports)
       ===================================================================== */

    /* ---- subject allowlist (front-end only correction):
       6th/7th -> Telugu, Hindi, English, Maths, Science, Social
       8th-10th -> Telugu, Hindi, English, Maths, Physics, Biology, Social
       Anything else the backend happens to surface (e.g. stray "Chemistry")
       is dropped from BOTH the tabulation and the progress reports. ---- */
    var SUBJECTS_6_7 = ["Telugu", "Hindi", "English", "Maths", "Science", "Social"];
    var SUBJECTS_8_10 = ["Telugu", "Hindi", "English", "Maths", "Physics", "Biology", "Social"];
    function gradeNumFromClass(clsStr) {
      var m = String(clsStr || "").match(/(\d+)/);
      return m ? parseInt(m[1], 10) : null;
    }
    function allowedSubjectsFor(clsStr) {
      var n = gradeNumFromClass(clsStr);
      if (n === 6 || n === 7) return SUBJECTS_6_7;
      if (n >= 8 && n <= 10) return SUBJECTS_8_10;
      return null; // unknown grade band — don't filter, show whatever backend returned
    }
    function filterSubjects(d) {
      var allow = allowedSubjectsFor(d.class);
      if (!allow) return d.subjects || [];
      var have = d.subjects || [];
      return allow.filter(function (s) { return have.indexOf(s) >= 0; });
    }

    /* ---- academic year string, e.g. "2026-27" (India: June-May cycle) ---- */
    function academicYearStr() {
      var d = new Date(), y = d.getFullYear(), m = d.getMonth() + 1; // 1-12
      var startY = (m >= 6) ? y : (y - 1);
      return startY + "-" + String((startY + 1) % 100).padStart(2, "0");
    }

    /* ---- bucket -> human title, e.g. "FORMATIVE ASSESSMENT - 3" ---- */
    function bucketTitleWords(bucket) {
      var p = String(bucket || "").split("-"), kind = p[0], n = p[1] || "";
      var word = kind === "SA" ? "SUMMATIVE ASSESSMENT" : "FORMATIVE ASSESSMENT";
      return word + " - " + n;
    }

    /* ---- grade letter -> 10-point GPA (standard CBSE-style scale). Used
       for the Progress Report's GPA column, computed from the SAME
       percent/grade already shown in the tabulation for that student. ---- */
    function gradeToGPA(grade) {
      var map = { A1: 10, A2: 9, B1: 8, B2: 7, C1: 6, C2: 5, D: 4, E: 0 };
      return (grade in map) ? map[grade] : 0;
    }

    /* ---- simple, single-bucket "Overall Impression" remark ---- */
    function overallImpression(pct) {
      if (pct >= 91) return "Excellent performance! Keep up the outstanding work.";
      if (pct >= 81) return "Very good performance. Continue working hard to reach the top.";
      if (pct >= 71) return "Good performance. Focus on the weaker subjects to improve further.";
      if (pct >= 61) return "Satisfactory performance. Consistent effort will improve the results.";
      if (pct >= 51) return "Average performance. Needs focused effort on weak areas.";
      if (pct >= 41) return "Below average. Needs significant improvement and support.";
      if (pct >= 33) return "Needs improvement. Please seek extra academic support.";
      return "Requires immediate attention and support to improve performance.";
    }
    function studentIdText(s) {
      return s.studentId || s.studentID || s.idNumber || s.admissionNo || s.admissionNumber || s.admNo || s.id || "—";
    }
    function subjectTotalValue(s, subject) {
      var c = (s.subjects || {})[subject] || {}, t = c.Tot;
      if (!t || !t.has || t.value === "" || t.value == null || isNaN(Number(t.value))) return null;
      return Number(t.value);
    }
    function intelligentImpression(s, subjects, maxPerSubject, attendancePct, hadAssessmentAbsence) {
      var scored = subjects.map(function (subject) { return { subject: subject, value: subjectTotalValue(s, subject) }; })
        .filter(function (x) { return x.value != null; });
      var pct = s.hasAny ? Number(s.percent) : 0;
      var text;
      if (!scored.length) text = "Assessment marks are incomplete. Please work regularly and seek support where needed.";
      else {
        scored.sort(function (a, b) { return b.value - a.value; });
        var strongest = scored[0], focus = scored[scored.length - 1];
        var opening = pct >= 80 ? "A very good effort overall." : pct >= 60 ? "A good effort overall." : pct >= 40 ? "A satisfactory effort with scope for improvement." : "More consistent effort and support are required.";
        var strength = "The work in " + strongest.subject + " is encouraging.";
        var next = focus.subject === strongest.subject ? "Continue the same regular effort." : "Please give extra attention to " + focus.subject + " through daily revision and correction of mistakes.";
        var closing = pct >= 60 ? "Keep up the effort." : "Regular practice will help improve the next result.";
        text = [opening, strength, next, closing].join(" ");
      }
      if (hadAssessmentAbsence) text += " Regular attendance during assessments is important and should be improved.";
      else if (attendancePct != null && Number(attendancePct) < 90) text += " Attendance is below 90%; more regular attendance will support better progress.";
      return text;
    }
    function isAbsentCell(cell) {
      if (!cell) return false;
      if (cell.absent === true || cell.isAbsent === true || cell.status === "A" || cell.status === "ABSENT") return true;
      var raw = String(cell.value == null ? (cell.scored == null ? "" : cell.scored) : cell.value).trim().toLowerCase();
      return raw === "ab" || raw === "abs" || raw === "absent" || raw === "a";
    }
    function progressCellText(cell, value) {
      if (isAbsentCell(cell)) return "Ab";
      return value == null ? "&ndash;" : esc(roundHalfValue(value));
    }
    function studentHasAssessmentAbsence(student, subjects, keys) {
      return subjects.some(function (subject) {
        var cells = (student.subjects || {})[subject] || {};
        return keys.some(function (key) { return isAbsentCell(cells[key]); });
      });
    }

    function attendanceMonthsForBucket(bucket) {
      var periods = {
        "FA-1": [6, 7],
        "FA-2": [8, 9],
        "SA-1": [6, 7, 8, 9, 10],
        "FA-3": [11, 12],
        "FA-4": [1, 2],
        "SA-2": [6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4]
      };
      var startYear = parseInt(academicYearStr().split("-")[0], 10);
      return (periods[bucket] || []).map(function (month) {
        var year = month >= 6 ? startYear : startYear + 1;
        return year + "-" + String(month).padStart(2, "0");
      });
    }
    function attendanceMonthName(iso) {
      var month = parseInt(String(iso || "").split("-")[1], 10);
      return ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][month - 1] || iso;
    }
    function loadAssessmentAttendance(className, bucket) {
      var months = attendanceMonthsForBucket(bucket);
      return Promise.all(months.map(function (month) {
        return P.api("attMonthlyReport", [className, month], { overlay: false })
          .then(function (data) { return { month: month, data: data || null }; })
          .catch(function () { return { month: month, data: null }; });
      }));
    }
    function findAttendanceStudent(report, student) {
      if (!report || !report.students) return null;
      var sid = String(studentIdText(student));
      var roll = String(student.roll == null ? "" : student.roll);
      var name = String(student.name || "").trim().toLowerCase();
      return report.students.filter(function (row) {
        if (row.id != null && String(row.id) === sid) return true;
        if (row.rollNo != null && String(row.rollNo) === roll) return true;
        return String(row.name || "").trim().toLowerCase() === name;
      })[0] || null;
    }
    function attendanceRowsForStudent(d, student) {
      var reports = d.attendanceReports || [], rows = [], lastStudent = null, lastReport = null;
      reports.forEach(function (entry) {
        var report = entry.data, row = findAttendanceStudent(report, student);
        if (row && report) { lastStudent = row; lastReport = report; }
        rows.push({
          month: attendanceMonthName(entry.month),
          present: row && row.current != null ? row.current : null,
          working: report && report.working && report.working.current != null ? report.working.current : null,
          percentage: row && row.pctMonth != null ? row.pctMonth : null
        });
      });
      return {
        rows: rows,
        cumulativePresent: lastStudent && lastStudent.total != null ? lastStudent.total : null,
        cumulativeWorking: lastReport && lastReport.working && lastReport.working.total != null ? lastReport.working.total : null,
        overallPercentage: lastStudent && lastStudent.pctYear != null ? lastStudent.pctYear : null
      };
    }
    function classRankMap(students) {
      var rows = students.map(function (student, index) { return { index: index, score: student.hasAny ? Number(student.totalScored) : null }; })
        .filter(function (r) { return r.score != null && !isNaN(r.score); }).sort(function (a, b) { return b.score - a.score; });
      var out = {}, previous = null, rank = 0;
      rows.forEach(function (r, position) { if (previous === null || Math.abs(r.score - previous) > 0.000001) rank = position + 1; out[r.index] = rank; previous = r.score; });
      return out;
    }
    /* -----------------------------------------------------------------
       SA RESULT RULES
       - SA-1 / SA-2 are passed subject-by-subject, never by aggregate %.
       - Grades 6-8 use the school's 35% per-subject benchmark.
       - Grade 9 uses the Telangana SCERT 35% subject threshold.
       - Grade 10 uses the 2026 SSC overall subject thresholds: 35% for
         regular subjects and 20% for the school's Second Language (Hindi).
       - The separate 28/80 (or 16/80 for Second Language) external minimum
         is a PUBLIC SSC examination rule. It is intentionally not applied
         to school-conducted SA-1 / SA-2 papers.
       - In Grades 9-10, Physical Science + Biological Science form the
         single Science subject for pass/fail evaluation. The report still
         displays the two school subject components separately.
       - A missing subject total is INCOMPLETE, not PASSED.
       ----------------------------------------------------------------- */
    function assessmentResult(student, subjects, bucket, className, maxPerSubject) {
      if (window.ExamCalc) {
        var res = window.ExamCalc.calculateStudent(student, bucket, className);
        return {
          status: res.status,
          failed: res.failedSubjects || [],
          missing: res.missingSubjects || [],
          totalScored: res.totalScored,
          totalMax: res.totalMax,
          percent: res.percent,
          isComplete: res.isComplete
        };
      }
      var isSummative = bucket === "SA-1" || bucket === "SA-2";
      var pct = student && student.hasAny ? Number(student.percent) : 0;
      if (!isSummative) {
        var faStatus = pct >= 35 ? "PASSED" : "NOT PASSED";
        return { status: faStatus, failed: [], missing: [] };
      }

      if (!student || !student.hasAny) return { status: "INCOMPLETE", failed: [], missing: (subjects || []).slice() };

      var grade = gradeNumFromClass(className);
      var maximum = Number(maxPerSubject) > 0 ? Number(maxPerSubject) : 100;
      var regularMinimum = maximum * 0.35;
      var failed = [], missing = [], checked = {};
      var cells = student.subjects || {};

      // The Telangana SSC structure treats Physical Science and Biological
      // Science as the two parts of one Science subject in Classes VIII-X.
      if (grade >= 8 && grade <= 10) {
        var hasPhysics = subjects.indexOf("Physics") >= 0;
        var hasBiology = subjects.indexOf("Biology") >= 0;
        if (hasPhysics && hasBiology) {
          var physics = subjectTotalValue(student, "Physics");
          var biology = subjectTotalValue(student, "Biology");
          var physicsAbsent = isAbsentCell((cells.Physics || {}).Exam);
          var biologyAbsent = isAbsentCell((cells.Biology || {}).Exam);
          checked.Physics = true;
          checked.Biology = true;
          if (physics == null || biology == null) {
            missing.push("Science (Physics + Biology)");
          } else if (physicsAbsent || biologyAbsent || ((physics + biology) / 2) + 0.000001 < regularMinimum) {
            failed.push("Science");
          }
        }
      }

      (subjects || []).forEach(function (subject) {
        if (checked[subject]) return;
        var value = subjectTotalValue(student, subject);
        if (value == null) {
          missing.push(subject);
          return;
        }
        if (isAbsentCell((cells[subject] || {}).Exam)) {
          failed.push(subject);
          return;
        }

        // In this English-medium school's subject map, Hindi is the
        // Second Language for Grade 10. Other grades retain 35%.
        var minimum = (grade === 10 && String(subject).trim().toLowerCase() === "hindi")
          ? maximum * 0.20
          : regularMinimum;
        if (value + 0.000001 < minimum) failed.push(subject);
      });

      if (failed.length) return { status: "NOT PASSED", failed: failed, missing: missing };
      if (missing.length) return { status: "INCOMPLETE", failed: [], missing: missing };
      return { status: "PASSED", failed: [], missing: [] };
    }
    function passFailWord(student, subjects, bucket, className, maxPerSubject) {
      return assessmentResult(student, subjects, bucket, className, maxPerSubject).status;
    }
    function passFailCode(student, subjects, bucket, className, maxPerSubject) {
      var status = passFailWord(student, subjects, bucket, className, maxPerSubject);
      return status === "PASSED" ? "P" : (status === "NOT PASSED" ? "F" : "I");
    }

    function initReports() {
      $("exPaneReports").innerHTML =
        '<p class="view-description" style="margin-top:0;">Pick a class and assessment, load the tabulation to review totals, %, grade and spot missing marks. Print, export, or print individual progress reports.</p>' +
        '<div class="ex-toolbar">' +
          '<div class="ex-field"><label>Class</label><select id="repClass"><option value="">Loading…</option></select></div>' +
          '<div class="ex-field"><label>Assessment</label><select id="repBucket"><option value="">Loading…</option></select></div>' +
          '<button class="ex-abtn primary" id="repLoad"><i class="material-icons">table_view</i> Load Tabulation</button>' +
        '</div>' +
        '<div class="ex-actbar" style="margin-top:0;"><button class="ex-abtn" id="repPrint" disabled><i class="material-icons">print</i> Print</button>' +
        '<button class="ex-abtn" id="repCsv" disabled><i class="material-icons">download</i> Export CSV</button></div>' +
        '<div id="repHint" class="ex-note" style="margin-top:10px;">Choose a class + assessment, then Load Tabulation.</div>' +
        '<div id="repTab" style="display:none;">' +
          '<div id="repTabScaler">' +
            '<div class="rep-print-head">' +
              '<img src="logo-full.jpg" alt="' + esc((P.CONFIG.SCHOOL || {}).name || "School") + '" onerror="this.src=\'header-logo.png\'">' +
            '</div>' +
            '<div class="rep-doc-title" id="repDocTitle"></div>' +
            '<div class="rep-doc-legend" id="repDocLegend"></div>' +
            '<div class="ex-legend"><span><span class="sw" style="background:#fdecec;"></span>Missing marks</span></div>' +
            '<div class="rep-tablewrap" id="repTabWrap"><table class="rep-table" id="repTable"></table></div>' +
            '<div class="rep-print-gen" id="repPrintGen"></div>' +
          '</div>' +
        '</div>' +
        '<div id="prPanel"></div>' +
        '<div id="progRepPrintArea"></div>';
      P.api("progressGetClasses", [], { overlay: false }).then(function (cs) { $("repClass").innerHTML = '<option value="">Select class…</option>' + (cs || []).map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + "</option>"; }).join(""); });
      $("repBucket").disabled = true;
      $("repClass").addEventListener("change", function () {
        clearReport();
        loadReportBucketOptions(this.value);
      });
      $("repBucket").addEventListener("change", clearReport);
      $("repLoad").addEventListener("click", loadTab);
      $("repPrint").addEventListener("click", function () { printContainer("repTab", "landscape"); });
      $("repCsv").addEventListener("click", exportCsv);
    }
    function loadReportBucketOptions(className) {
      var select = $("repBucket");
      select.disabled = true;
      select.innerHTML = '<option value="">' + (className ? "Loading assessments…" : "Select class first…") + '</option>';
      if (!className) return;
      P.api("progressGetBucketList", [className], { overlay: false }).then(function (bs) {
        var items = (bs || []).filter(function (b) { return b && b.bucket; });
        select.innerHTML = '<option value="">Select assessment…</option>' + items.map(function (b) {
          return '<option value="' + esc(b.bucket) + '">' + esc(b.label || b.bucket) + '</option>';
        }).join("");
        select.disabled = items.length === 0;
      }).catch(function (e) {
        select.innerHTML = '<option value="">Unable to load assessments</option>';
        toast("Unable to load assessments: " + (e.message || e), "err");
      });
    }

    function clearReport() {
      st.reportData = null; $("repTab").style.display = "none"; $("repHint").style.display = "block";
      $("repHint").textContent = "Choose a class + assessment, then Load Tabulation.";
      $("repPrint").disabled = true; $("repCsv").disabled = true;
      $("prPanel").innerHTML = "";
    }
    function loadTab() {
      var cls = $("repClass").value, bk = $("repBucket").value;
      if (!cls || !bk) { toast("Choose a class and an assessment.", "err"); return; }
      $("repHint").style.display = "block"; $("repHint").textContent = "Loading tabulation…";
      P.api("progressGetClassData", [cls, bk], { overlay: false }).then(function (data) {
        st.reportData = data || { students: [] };
        return loadAssessmentAttendance(cls, bk);
      }).then(function (reports) {
        st.reportData.attendanceReports = reports || [];
        renderTab(); renderProgressPanel();
      }).catch(function (e) { $("repHint").textContent = "Error: " + (e.message || e); });
    }
    function roundHalfValue(v) {
      if (v === "" || v == null || isNaN(Number(v))) return v;
      var n = Math.round((Number(v) + Number.EPSILON) * 2) / 2;
      return Number.isInteger(n) ? String(n) : n.toFixed(1);
    }
    function roundHalf(v) {
      if (v === "" || v == null || isNaN(Number(v))) return null;
      return Math.round((Number(v) + Number.EPSILON) * 2) / 2;
    }
    function cell(c) {
      if (!c) return '<td class="miss">&ndash;</td>';
      var show = (c.value === "" || c.value == null) ? "&ndash;" : roundHalfValue(c.value);
      return '<td class="' + (c.has ? "" : "miss") + '">' + show + "</td>";
    }
    /* Short column-header abbreviations (CT1/CT2/UT/HA/Tot or Exam/Int/Tot).
       Where the backend's full label carries the bucket-specific Class
       Test number (e.g. "Class Test 5 (20)" for FA-3), we keep that number
       so admins still see the right running count, just compacted. */
    function shortColLabel(key, fullLabel) {
      var full = String(fullLabel || "");
      if (key === "CT1" || key === "CT2") { var m = full.match(/Test\s*(\d+)/i); return m ? "CT" + m[1] : (key === "CT1" ? "CT1" : "CT2"); }
      if (key === "UT") return "UT";
      if (key === "HA") return "HA";
      if (key === "Tot") return "Tot";
      if (key === "Exam") return "Exam";
      if (key === "Int") return "Int";
      return key;
    }
    function maxFromLabel(fullLabel) { var m = String(fullLabel || "").match(/\((\d+(?:\.\d+)?)\)/); return m ? m[1] : ""; }
    function reportCell(c, extraClass) {
      if (!c) return '<td class="miss ' + (extraClass || "") + '">&ndash;</td>';
      var show = (c.value === "" || c.value == null) ? "&ndash;" : roundHalfValue(c.value);
      return '<td class="' + (c.has ? "" : "miss ") + (extraClass || "") + '">' + show + '</td>';
    }
    function detectClassSANeedsHalving(students, bucket, className) {
      if (!students || !students.length) return false;
      var isSA = window.ExamCalc ? window.ExamCalc.isSABucket(bucket) : /^SA-[12]$/i.test(String(bucket || "").trim());
      if (!isSA) return false;
      var isSplit = window.ExamCalc ? window.ExamCalc.isSplitScienceGrade(className) : (function () {
        var gn = gradeNumFromClass(className);
        return gn !== null && gn >= 8 && gn <= 10;
      })();
      if (!isSplit) return false;

      return students.some(function (st) {
        if (!st) return false;
        var checkSub = function (sub) {
          if (!sub) return false;
          var name = sub.subject || sub.name;
          if (name !== "Physics" && name !== "Biology") return false;
          var cells = (sub.cells && (sub.cells.CT1 || sub.cells.EX || sub.cells.Exam || sub.cells.Tot || sub.cells.ct1)) ? sub.cells : sub;
          var exCell = cells.EX || cells.Exam || cells.exam || cells["1"] || {};
          var inCell = cells.IN || cells.Int || cells.internal || cells.int || cells["2"] || {};
          var totCell = cells.Tot || cells.tot || cells.total || cells["T"] || {};

          var exVal = exCell.value != null ? exCell.value : (typeof exCell === "number" ? exCell : sub.exam);
          var inVal = inCell.value != null ? inCell.value : (typeof inCell === "number" ? inCell : sub.int);
          var totVal = totCell.value != null ? totCell.value : (typeof totCell === "number" ? totCell : sub.total);

          return Number(exVal) > 40 || Number(inVal) > 10 || Number(totVal) > 50;
        };

        if (Array.isArray(st.subjects)) {
          for (var i = 0; i < st.subjects.length; i++) {
            if (checkSub(st.subjects[i])) return true;
          }
        } else if (st.subjects && typeof st.subjects === "object") {
          for (var k in st.subjects) {
            if (Object.prototype.hasOwnProperty.call(st.subjects, k)) {
              var s = st.subjects[k] || {};
              s.subject = s.subject || k;
              if (checkSub(s)) return true;
            }
          }
        }
        if (st.Physics && checkSub(Object.assign({ subject: "Physics" }, st.Physics))) return true;
        if (st.Biology && checkSub(Object.assign({ subject: "Biology" }, st.Biology))) return true;
        return false;
      });
    }

    function primaryGradeFromPercent(percent) {
      var p = Number(percent);
      if (!isFinite(p)) return "-";
      if (p >= 91) return "A1";
      if (p >= 81) return "A2";
      if (p >= 71) return "B1";
      if (p >= 61) return "B2";
      if (p >= 51) return "C1";
      if (p >= 41) return "C2";
      if (p >= 35) return "D";
      return "E";
    }
    function primaryPercentText(percent) {
      return percent == null || !isFinite(Number(percent)) ? "–" : String(Math.round(Number(percent))) + "%";
    }
    function renderPrimaryTabulation(d) {
      var subjects = d.subjects || [];
      var maxes = d.subjectMaxes || {};
      var evals = (d.students || []).map(function (student, index) {
        return { index: index, result: Calc.calculateStudent(student, d.bucket, d.class) };
      });
      var ranked = evals.filter(function (x) { return x.result.isComplete; })
        .sort(function (a, b) { return b.result.totalScored - a.result.totalScored; });
      var rankMap = {}, lastScore = null, rank = 0;
      ranked.forEach(function (x, pos) {
        if (lastScore === null || Math.abs(x.result.totalScored - lastScore) > 0.000001) rank = pos + 1;
        rankMap[x.index] = rank; lastScore = x.result.totalScored;
      });
      $("repDocTitle").textContent = String(d.bucketLabel || bucketTitleWords(d.bucket)).toUpperCase() + " MARKS SHEET (" + academicYearStr() + ")";
      // Match the high-school print sheet: no explanatory legend or direct-marks footer.
      $("repDocLegend").textContent = "";
      var totalMax = d.students[0] ? Calc.calculateStudent(d.students[0], d.bucket, d.class).totalMax : subjects.reduce(function (a, sub) { return a + Number(maxes[sub] || 0); }, 0);
      // Give subject columns more room so longer labels (e.g. Problem Solving)
      // remain readable while preserving a practical student-name column.
      var markWidth = (100 - 4 - 19 - 8 - 9 - 8 - 7 - 6) / Math.max(subjects.length, 1);
      var colHtml = '<colgroup><col class="c-sl" style="width:4%"><col class="c-name" style="width:19%">';
      subjects.forEach(function () { colHtml += '<col class="c-mark" style="width:' + markWidth.toFixed(2) + '%">'; });
      colHtml += '<col class="c-total" style="width:8%"><col class="c-percent" style="width:9%"><col class="c-pf" style="width:8%"><col class="c-grade" style="width:7%"><col class="c-rank" style="width:6%"></colgroup>';
      var head = '<thead><tr class="top"><th>Sl No.</th><th>Student Name</th>';
      subjects.forEach(function (subject) { head += '<th>' + esc(subject) + '<span class="mx">(' + esc(maxes[subject]) + ')</span></th>'; });
      head += '<th class="total-head">Total<span class="mx">(' + esc(totalMax) + ')</span></th><th class="total-head">Percentage</th><th class="total-head">Result</th><th class="total-head">Grade</th><th class="total-head">Rank</th></tr></thead>';
      var body = '<tbody>';
      d.students.forEach(function (student, index) {
        var result = evals[index].result;
        var complete = result.isComplete;
        // ExamCalc reports primary records as COMPLETE/INCOMPLETE because it
        // does not apply a high-school subject-wise pass rule to primary grades.
        // For the primary tabulation, show the overall 35% school benchmark.
        var status = complete
          ? (Number(result.percent) + 0.000001 >= 35 ? "Passed" : "Failed")
          : "–";
        body += '<tr><td>' + (index + 1) + '</td><td class="student-name">' + esc(student.name) + '</td>';
        subjects.forEach(function (subject) {
          var rep = result.subjects[subject], content = '&ndash;', cls = '';
          if (rep && rep.isAbsent) { content = 'Ab'; cls = 'pr-absent'; }
          else if (rep && rep.isComplete) content = esc(roundHalfValue(rep.scored));
          body += '<td class="' + cls + '">' + content + '</td>';
        });
        body += '<td class="grand-total">' + (complete ? esc(roundHalfValue(result.totalScored)) : '&ndash;') + '</td>';
        body += '<td class="grand-total">' + (complete ? primaryPercentText(result.percent) : '&ndash;') + '</td>';
        body += '<td class="grand-total">' + (complete ? esc(status) : '&ndash;') + '</td>';
        body += '<td class="grand-total">' + (complete ? esc(primaryGradeFromPercent(result.percent)) : '&ndash;') + '</td>';
        body += '<td class="grand-total">' + (rankMap[index] || '&ndash;') + '</td></tr>';
      });
      body += '</tbody>';
      $("repTable").innerHTML = colHtml + head + body;
      $("repTable").classList.add("rep-primary-table");
      $("repPrintGen").textContent = "";
      $("repHint").style.display = "none"; $("repTab").style.display = "block";
      $("repPrint").disabled = false; $("repCsv").disabled = false;
    }

    function renderTab() {
      var d = st.reportData;
      if (!d || !d.students || !d.students.length) { $("repHint").textContent = "No students found for this class."; $("repTab").style.display = "none"; return; }
      if (d.isPrimary) { renderPrimaryTabulation(d); return; }
      $("repTable").classList.remove("rep-primary-table");

      var subjects = filterSubjects(d);
      var isSABucket = !!d.isSA;
      var hol = (d.holisticParams || []).slice(0, 3);
      var subjectKeys = isSABucket ? ["Exam", "Int", "Tot"] : ["CT1", "CT2", "HA", "UT", "Tot"];
      var subjectLabels = isSABucket ? ["1", "2", "T"] : ["1", "2", "3", "4", "T"];
      var subjectMax = isSABucket ? ["80", "20", "100"] : ["20", "20", "5", "25", "50"];
      var perSub = subjectKeys.length;
      var overallMax = isSABucket ? 600 : 300;
      var isSplitScience = (function () {
        if (window.ExamCalc && window.ExamCalc.isSplitScienceGrade) {
          return window.ExamCalc.isSplitScienceGrade(d.class);
        }
        var gn = gradeNumFromClass(d.class);
        return gn !== null && gn >= 8 && gn <= 10;
      })();

      var saNeedsHalve = detectClassSANeedsHalving(d.students, d.bucket, d.class);
      var calcOpts = { saNeedsHalving: saNeedsHalve };

      $("repDocTitle").textContent = bucketTitleWords(d.bucket) + " MARKS SHEET (" + academicYearStr() + ")";
      $("repDocLegend").innerHTML = buildLegendHtml(d, isSABucket);

      /* Exact old-sheet proportions: narrow numbered component columns,
         wider student-name column, four holistic columns, then only
         Total / % / P-F. */
      var colHtml = '<colgroup><col class="c-sl"><col class="c-name">';
      subjects.forEach(function () {
        for (var i = 0; i < perSub; i++) colHtml += '<col class="c-mark">';
      });
      for (var h = 0; h < 4; h++) colHtml += '<col class="c-hol">';
      colHtml += '<col class="c-total"><col class="c-percent"><col class="c-pf"><col class="c-rank"></colgroup>';

      var h1 = '<tr class="top"><th rowspan="2">Sl<br>No</th><th rowspan="2">Student Name</th>';
      var h2 = '<tr class="sub">';
      subjects.forEach(function (subj) {
        var isPhyBio = isSplitScience && (subj === "Physics" || subj === "Biology");
        var curMax = isPhyBio
          ? (isSABucket ? ["40", "10", "50"] : subjectMax)
          : subjectMax;
        h1 += '<th class="grp" colspan="' + perSub + '">' + esc(subj) + '</th>';
        subjectLabels.forEach(function (label, i) {
          h2 += '<th class="' + (i === 0 ? 'grp ' : '') + (i === subjectLabels.length - 1 ? 'sumhead' : '') + '">' + label + '<span class="mx">(' + curMax[i] + ')</span></th>';
        });
      });
      h1 += '<th class="grp" colspan="4">Holistic Indicators</th>';
      h2 += '<th class="grp">1<span class="mx">(10)</span></th><th>2<span class="mx">(10)</span></th><th>3<span class="mx">(10)</span></th><th class="sumhead">T<span class="mx">(30)</span></th>';
      h1 += '<th class="grp total-head" colspan="4">TOTAL</th></tr>';
      h2 += '<th class="grp total-head">' + esc(d.bucket) + '<span class="mx">(' + overallMax + ')</span></th><th class="total-head">%</th><th class="total-head">Result</th><th class="total-head">Rank</th></tr>';

      var rankRows = d.students.map(function (student, index) {
        var evalRes = window.ExamCalc ? window.ExamCalc.calculateStudent(student, d.bucket, d.class, calcOpts) : null;
        var score = (evalRes && evalRes.isComplete) ? evalRes.totalScored : null;
        return { index: index, score: score };
      }).filter(function (r) { return r.score != null && !isNaN(r.score); })
        .sort(function (a, b) { return b.score - a.score; });
      var rankByIndex = {}, lastScore = null, lastRank = 0;
      rankRows.forEach(function (r, position) {
        if (lastScore === null || Math.abs(r.score - lastScore) > 0.000001) lastRank = position + 1;
        rankByIndex[r.index] = lastRank;
        lastScore = r.score;
      });

      var body = "";
      d.students.forEach(function (s, idx) {
        var evalRes = window.ExamCalc ? window.ExamCalc.calculateStudent(s, d.bucket, d.class, calcOpts) : null;
        var cells = "";
        subjects.forEach(function (subj) {
          var isPhyBio = isSplitScience && (subj === "Physics" || subj === "Biology");
          var subRep = (window.ExamCalc && window.ExamCalc.calculateSubjectReport)
            ? window.ExamCalc.calculateSubjectReport(s, subj, d.bucket, d.class, calcOpts)
            : null;
          var comps = subRep && subRep.components ? subRep.components : {};
          var directSub = (s.subjects || {})[subj] || {};
          var directCells = (directSub.cells && (directSub.cells.CT1 || directSub.cells.EX || directSub.cells.Exam)) ? directSub.cells : directSub;

          subjectKeys.forEach(function (key, ci) {
            var comp = comps[key];
            var dirCell = directCells[key];
            var has = (comp && comp.has) || (dirCell && dirCell.has);
            var isAb = (comp && comp.absent) || isAbsentCell(dirCell);
            var val = null;
            if (isAb) {
              val = "Ab";
            } else if (isPhyBio && !isSABucket) {
              val = (dirCell && dirCell.value != null && dirCell.value !== "") ? dirCell.value : (comp && comp.has ? comp.scored : null);
            } else if (comp && comp.has && comp.scored != null) {
              val = comp.scored;
            } else if (dirCell && dirCell.has && dirCell.value !== "" && dirCell.value != null) {
              var rawNum = Number(dirCell.value);
              val = (!isNaN(rawNum) && isPhyBio && isSABucket && saNeedsHalve) ? (rawNum * 0.5) : dirCell.value;
            }
            var cObj = { has: !!has, value: val };
            cells += reportCell(cObj, (ci === 0 ? "grp " : "") + (ci === subjectKeys.length - 1 ? "sub-total" : ""));
          });
        });

        var holTotal = 0, holHas = false;
        for (var hi = 0; hi < 3; hi++) {
          var p = hol[hi], hv = p && s.holistic ? s.holistic[p.parameter] : null;
          if (hv && hv.has && hv.value !== "" && hv.value != null) { holTotal += Number(hv.value); holHas = true; }
          cells += reportCell(hv, hi === 0 ? "grp" : "");
        }
        cells += '<td class="sub-total">' + (holHas ? roundHalfValue(holTotal) : '&ndash;') + '</td>';

        var isComplete = evalRes ? evalRes.isComplete : false;
        var totalScoredStr = (evalRes && evalRes.isComplete) ? roundHalfValue(evalRes.totalScored) : '&ndash;';
        var pctStr = (evalRes && evalRes.isComplete) ? (Math.round(Number(evalRes.percent)) + "%") : '&ndash;';
        var pfCode = evalRes ? (evalRes.status === "PASSED" ? "Passed" : (evalRes.status === "NOT PASSED" ? "Failed" : "–")) : (passFailCode(s, subjects, d.bucket, d.class, d.maxPerSubject) === "P" ? "Passed" : "Failed");
        var rankStr = (evalRes && evalRes.isComplete && rankByIndex[idx]) ? rankByIndex[idx] : '&ndash;';

        body += '<tr class="' + (!isComplete ? 'norow' : '') + '">' +
          '<td>' + esc(s.roll != null && s.roll !== "" ? s.roll : (idx + 1)) + '</td>' +
          '<td class="student-name">' + esc(s.name) + '</td>' + cells +
          '<td class="grp grand-total">' + totalScoredStr + '</td>' +
          '<td class="grand-total">' + pctStr + '</td>' +
          '<td class="grand-total">' + pfCode + '</td>' +
          '<td class="grand-total">' + rankStr + '</td></tr>';
      });

      $("repTable").innerHTML = colHtml + '<thead>' + h1 + h2 + '</thead><tbody>' + body + '</tbody>';
      $("repPrintGen").textContent = "";
      $("repHint").style.display = "none"; $("repTab").style.display = "block";
      $("repPrint").disabled = false; $("repCsv").disabled = false;
    }
    function buildLegendHtml(d, isSABucket) {
      if (isSABucket) {
        var grade = gradeNumFromClass(d.class);
        var passRule = grade === 10
          ? 'Pass rule: 35% in each subject; Hindi (Second Language) 20%; Science combines Physics + Biology.'
          : (grade >= 8
            ? 'Pass rule: 35% in each subject; Science combines Physics + Biology.'
            : 'Pass rule: school benchmark of 35% in each academic subject.');
        return '<b>Academic :</b> 1 - Summative Exam, 2 - Internal Marks, T - Total; <b>Result :</b> P - all subjects passed, F - one or more subjects below minimum, I - marks incomplete; <b>' + esc(passRule) + '</b> <b>Holistic :</b> 1 - ' +
          esc(((d.holisticParams || [])[0] || {}).parameter || 'Attendance & Punctuality') + ', 2 - ' +
          esc(((d.holisticParams || [])[1] || {}).parameter || 'Extra & Co-curriculars') + ', 3 - ' +
          esc(((d.holisticParams || [])[2] || {}).parameter || 'Assembly & Spoken Skills');
      }
      var hp = d.holisticParams || [];
      var c1 = String((d.colLabels || {}).CT1 || "Class Test 1").match(/Test\s*(\d+)/i);
      var c2 = String((d.colLabels || {}).CT2 || "Class Test 2").match(/Test\s*(\d+)/i);
      var ct1 = c1 ? "Class Test " + c1[1] : "Class Test 1";
      var ct2 = c2 ? "Class Test " + c2[1] : "Class Test 2";
      return '<b>Academic :</b> 1 - ' + esc(ct1) + ', 2 - ' + esc(ct2) + ', 3 - Home Assignment, 4 - Unit Test; ' +
        '<b>Holistic :</b> 1 - ' + esc((hp[0] || {}).parameter || 'Attendance & Punctuality') +
        ', 2 - ' + esc((hp[1] || {}).parameter || 'Extra & Co-curriculars') +
        ', 3 - ' + esc((hp[2] || {}).parameter || 'Assembly & Spoken Skills');
    }
    function exportCsv() {
      var d = st.reportData; if (!d || !d.students || !d.students.length) return;
      if (d.isPrimary) {
        var primarySubjects = d.subjects || [];
        var csvHeader = ["Roll", "Student"].concat(primarySubjects.map(function (subject) {
          return subject + " (" + Number((d.subjectMaxes || {})[subject] || 0) + ")";
        })).concat(["Total", "Maximum", "Percentage", "Status", "Rank"]);
        var calcRows = d.students.map(function (student) { return Calc.calculateStudent(student, d.bucket, d.class); });
        var rankOrder = calcRows.map(function (result, index) { return { index: index, score: result.isComplete ? result.totalScored : null }; })
          .filter(function (x) { return x.score != null; }).sort(function (a, b) { return b.score - a.score; });
        var rankByStudent = {}, previousScore = null, currentRank = 0;
        rankOrder.forEach(function (x, pos) { if (previousScore === null || Math.abs(x.score - previousScore) > 0.000001) currentRank = pos + 1; rankByStudent[x.index] = currentRank; previousScore = x.score; });
        var csvLines = [csvHeader.map(csvEsc).join(",")];
        d.students.forEach(function (student, index) {
          var result = calcRows[index];
          var row = [student.roll, student.name];
          primarySubjects.forEach(function (subject) {
            var rep = result.subjects[subject];
            row.push(rep && rep.isAbsent ? "Ab" : (rep && rep.isComplete ? roundHalfValue(rep.scored) : ""));
          });
          row.push(result.isComplete ? roundHalfValue(result.totalScored) : "");
          row.push(result.totalMax);
          row.push(result.isComplete ? Math.round(Number(result.percent)) : "");
          row.push(result.status);
          row.push(rankByStudent[index] || "");
          csvLines.push(row.map(csvEsc).join(","));
        });
        var primaryBlob = new Blob([csvLines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
        var primaryLink = document.createElement("a"); primaryLink.href = URL.createObjectURL(primaryBlob);
        primaryLink.download = "Tabulation_" + d.class + "_" + String(d.bucketLabel || d.bucket).replace(/[^a-z0-9_-]+/gi, "_") + ".csv";
        document.body.appendChild(primaryLink); primaryLink.click(); document.body.removeChild(primaryLink);
        return;
      }
      var subjects = filterSubjects(d);
      var isSABucket = d.isSA, subCols = isSABucket ? ["Exam", "Int", "Tot"] : ["CT1", "CT2", "HA", "UT", "Tot"];
      var colLabels = d.colLabels || {};
      var header = ["Roll", "Student"];
      var isSplitScience = (function () {
        if (window.ExamCalc && window.ExamCalc.isSplitScienceGrade) {
          return window.ExamCalc.isSplitScienceGrade(d.class);
        }
        var gn = gradeNumFromClass(d.class);
        return gn !== null && gn >= 8 && gn <= 10;
      })();
      var saNeedsHalve = detectClassSANeedsHalving(d.students, d.bucket, d.class);
      var calcOpts = { saNeedsHalving: saNeedsHalve };

      subjects.forEach(function (subj) {
        var isPhyBio = isSplitScience && (subj === "Physics" || subj === "Biology");
        var curMax = isPhyBio
          ? (isSABucket ? ["40", "10", "50"] : ["10", "10", "2.5", "12.5", "25"])
          : (isSABucket ? ["80", "20", "100"] : ["20", "20", "5", "25", "50"]);
        subCols.forEach(function (c, ci) {
          header.push(subj + " " + (colLabels[c] || c) + " (" + curMax[ci] + ")");
        });
      });
      (d.holisticParams || []).forEach(function (p) { header.push("Holistic: " + p.parameter); });
      header.push("Total", "Max", "%", "P/F");
      var lines = [header.map(csvEsc).join(",")];
      d.students.forEach(function (s) {
        var evalRes = window.ExamCalc ? window.ExamCalc.calculateStudent(s, d.bucket, d.class, calcOpts) : null;
        var row = [s.roll, s.name];
        subjects.forEach(function (subj) {
          var isPhyBio = isSplitScience && (subj === "Physics" || subj === "Biology");
          var subRep = (window.ExamCalc && window.ExamCalc.calculateSubjectReport)
            ? window.ExamCalc.calculateSubjectReport(s, subj, d.bucket, d.class, calcOpts)
            : null;
          var comps = subRep && subRep.components ? subRep.components : {};
          var directSub = (s.subjects || {})[subj] || {};
          var directCells = (directSub.cells && (directSub.cells.CT1 || directSub.cells.EX || directSub.cells.Exam)) ? directSub.cells : directSub;

          subCols.forEach(function (k) {
            var comp = comps[k];
            var dirCell = directCells[k];
            var has = (comp && comp.has) || (dirCell && dirCell.has);
            var isAb = (comp && comp.absent) || isAbsentCell(dirCell);
            var v = "";
            if (isAb) {
              v = "Ab";
            } else if (comp && comp.has && comp.scored != null) {
              v = comp.scored;
            } else if (dirCell && dirCell.has && dirCell.value !== "" && dirCell.value != null) {
              var rawNum = Number(dirCell.value);
              v = (!isNaN(rawNum) && isPhyBio && (isSABucket ? saNeedsHalve : true)) ? (rawNum * 0.5) : dirCell.value;
            }
            row.push(v != null && v !== "" ? roundHalfValue(v) : "");
          });
        });
        (d.holisticParams || []).forEach(function (p) { var v = s.holistic ? s.holistic[p.parameter] : null; row.push(v && v.value !== "" ? v.value : ""); });
        
        var totScored = (evalRes && evalRes.isComplete) ? roundHalfValue(evalRes.totalScored) : "";
        var totMax = evalRes ? evalRes.totalMax : (isSABucket ? 600 : 300);
        var pct = (evalRes && evalRes.isComplete) ? Math.round(Number(evalRes.percent)) : "";
        var pf = evalRes ? (evalRes.status === "PASSED" ? "P" : (evalRes.status === "NOT PASSED" ? "F" : "I")) : passFailCode(s, subjects, d.bucket, d.class, d.maxPerSubject);
        row.push(totScored, totMax, pct, pf);
        lines.push(row.map(csvEsc).join(","));
      });
      var blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      var a = document.createElement("a"); a.href = URL.createObjectURL(blob);
      a.download = "Tabulation_" + d.class + "_" + d.bucket + ".csv"; document.body.appendChild(a); a.click(); document.body.removeChild(a);
    }
    function csvEsc(v) { v = (v == null ? "" : String(v)); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }

    /* ---------------- PROGRESS REPORTS panel (checkbox picker) ---------------- */
    function renderProgressPanel() {
      var d = st.reportData;
      var host = $("prPanel");
      if (!d || !d.students || !d.students.length) { host.innerHTML = ""; return; }
      host.innerHTML =
        '<div class="pr-panel">' +
          '<div class="pr-panel-head"><div><h4><i class="material-icons" style="font-size:16px;vertical-align:middle;">description</i> Print Progress Reports</h4>' +
          '<div class="pr-panel-sub">One printable report per selected student — ' + esc(d.bucketLabel || bucketTitleWords(d.bucket)) + '.</div></div>' +
          '<label class="pr-selectall"><input type="checkbox" id="prSelectAll" checked> Select all</label></div>' +
          '<div class="pr-studentlist" id="prStudentList"></div>' +
          '<div class="pr-panel-foot"><span class="pr-count" id="prCount"></span>' +
          '<button class="ex-abtn primary" id="prPrintBtn"><i class="material-icons">print</i> Print Selected Progress Reports</button></div>' +
        '</div>';
      var list = $("prStudentList");
      list.innerHTML = d.students.map(function (s, i) {
        return '<label class="pr-srow"><input type="checkbox" class="pr-sc" data-idx="' + i + '" checked><span class="roll">' + esc(s.roll) + '</span><span class="nm">' + esc(s.name) + "</span></label>";
      }).join("");
      function updateCount() {
        var n = list.querySelectorAll(".pr-sc:checked").length;
        $("prCount").textContent = n + " of " + d.students.length + " student" + (d.students.length > 1 ? "s" : "") + " selected";
      }
      updateCount();
      Array.prototype.forEach.call(list.querySelectorAll(".pr-sc"), function (cb) { cb.addEventListener("change", function () {
        updateCount();
        var all = list.querySelectorAll(".pr-sc"), checked = list.querySelectorAll(".pr-sc:checked");
        $("prSelectAll").checked = all.length === checked.length;
      }); });
      $("prSelectAll").addEventListener("change", function () {
        var on = this.checked;
        Array.prototype.forEach.call(list.querySelectorAll(".pr-sc"), function (cb) { cb.checked = on; });
        updateCount();
      });
      $("prPrintBtn").addEventListener("click", function () {
        var idxs = [];
        Array.prototype.forEach.call(list.querySelectorAll(".pr-sc:checked"), function (cb) { idxs.push(+cb.getAttribute("data-idx")); });
        if (!idxs.length) { toast("Select at least one student.", "err"); return; }
        buildProgressReports(idxs);
      });
    }

    /* ---- simple CSS-only bar chart (no external chart library needed) ---- */
    function buildChartHtml(subjects, values, maxVal, averages) {
      var ticks = [], step = maxVal / 5;
      for (var i = 5; i >= 0; i--) ticks.push(Math.round(step * i));
      var axis = '<div class="pr-chart-axis">' + ticks.map(function (t) { return "<span>" + t + "</span>"; }).join("") + '</div>';
      var bars = subjects.map(function (subj, i) {
        var v = Math.max(0, Math.min(maxVal, Number(values[i] || 0)));
        var h = Math.max(1, Math.round((v / maxVal) * 100));
        return '<div class="pr-bar-wrap"><div class="pr-bar" style="height:' + h + '%;" title="' + esc(subj) + ': ' + v + '"></div></div>';
      }).join('');
      var points = (averages || []).map(function (v, i) {
        var x = ((i + 0.5) / Math.max(subjects.length, 1)) * 1000;
        var y = 100 - Math.max(0, Math.min(100, (Number(v || 0) / maxVal) * 100));
        return Math.round(x * 10) / 10 + ',' + Math.round(y * 10) / 10;
      }).join(' ');
      var averageLine = points ? '<svg class="pr-average-line" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="' + points + '"></polyline></svg>' : '';
      var labels = '<div class="pr-chart-labels" style="--subject-count:' + Math.max(subjects.length, 1) + '">' + subjects.map(function (subj) { return '<span>' + esc(subj) + '</span>'; }).join('') + '</div>';
      return '<div class="pr-graphbox"><div class="pr-graphtitle">SUBJECT PERFORMANCE COMPARISON</div><div class="pr-chart-legend"><span class="pr-average-key"></span> Dotted line: class average by subject</div><div class="pr-chart">' + axis + '<div class="pr-chart-main"><div class="pr-chart-plot">' + averageLine + bars + '</div>' + labels + '</div></div></div>';
    }

    /* Column layout (kept consistent across every row via rowspan/colspan
       so the grid lines up exactly, matching the sample):
         FA: [Subject][CT1][CT2][UT][HA][Total] = 6 left cols + [Parameter][Value] = 2 holistic cols -> 8 total
         SA: [Subject][Exam][Int][Total]        = 4 left cols + [Parameter][Value] = 2 holistic cols -> 6 total
       "Total" gets its own rowspan-2 header (like "Subject"), separate
       from the "Academic Parameters" super-header, matching the sample. */
    function buildPrimaryProgressReports(idxs) {
      var d = st.reportData;
      var title = ((d.bucketLabel || bucketTitleWords(d.bucket)) + " PROGRESS REPORT (" + academicYearStr() + ")").toUpperCase();
      var isSummative = /^SA-/.test(d.bucket);
      var pages = idxs.map(function (idx) {
        var student = d.students[idx];
        if (!student) return "";
        var result = Calc.calculateStudent(student, d.bucket, d.class);
        var subjects = d.subjects || [];
        var subjectRows = subjects.map(function (subject) {
          var rep = result.subjects[subject];
          var score = rep && rep.isAbsent ? "Ab" : (rep && rep.isComplete ? esc(roundHalfValue(rep.scored)) : "–");
          return '<tr><td class="pr-subjectname">' + esc(subject) + '</td><td>' + score + '</td><td>' + esc((d.subjectMaxes || {})[subject]) + '</td></tr>';
        }).join("");
        var total = result.totalScored != null ? esc(roundHalfValue(result.totalScored)) : "–";
        var totalMax = esc(result.totalMax);
        var percent = result.isComplete ? primaryPercentText(result.percent) : "–";
        var grade = result.isComplete ? primaryGradeFromPercent(result.percent) : "–";
        // Primary ExamCalc deliberately reports COMPLETE/INCOMPLETE only; it does not
        // assign high-school pass/fail status. Apply the primary-school 35% overall
        // benchmark here to avoid incorrectly labelling every complete primary
        // assessment as Failed.
        var status = result.isComplete
          ? (Number(result.percent) + 0.000001 >= 35 ? "Passed" : "Failed")
          : "–";
        var attendance = attendanceRowsForStudent(d, student);
        function attendanceTableHtml() {
          var rows = attendance.rows || [];
          var monthHead = rows.map(function (r) { return '<th>' + esc(r.month) + '</th>'; }).join("");
          var present = rows.map(function (r) { return '<td>' + (r.present == null ? '–' : esc(roundHalfValue(r.present))) + '</td>'; }).join("");
          var working = rows.map(function (r) { return '<td>' + (r.working == null ? '–' : esc(roundHalfValue(r.working))) + '</td>'; }).join("");
          var pct = rows.map(function (r) { return '<td>' + (r.percentage == null ? '–' : esc(Math.round(Number(r.percentage))) + '%') + '</td>'; }).join("");
          var cumPresent = attendance.cumulativePresent == null ? '–' : esc(roundHalfValue(attendance.cumulativePresent));
          var cumWorking = attendance.cumulativeWorking == null ? '–' : esc(roundHalfValue(attendance.cumulativeWorking));
          var cumPct = attendance.overallPercentage == null ? '–' : esc(Math.round(Number(attendance.overallPercentage))) + '%';
          return '<table class="pr-table pr-attendance-table"><thead><tr><th>Attendance</th>' + monthHead + '<th class="pr-col-total">Cumulative</th></tr></thead><tbody>' +
            '<tr><th>Days Present</th>' + present + '<td class="pr-col-total">' + cumPresent + '</td></tr>' +
            '<tr><th>Working Days</th>' + working + '<td class="pr-col-total">' + cumWorking + '</td></tr>' +
            '<tr><th>Attendance %</th>' + pct + '<td class="pr-col-total">' + cumPct + '</td></tr></tbody></table>';
        }
        var attendanceHtml = attendanceTableHtml();
        var graphSubjects = subjects.slice(), graphValues = [], graphMax = isSummative ? 100 : 50;
        var primaryGrade = gradeNumFromClass(d.class);
        if (!isSummative && primaryGrade >= 1 && primaryGrade <= 5 && subjects.indexOf("GK") >= 0 && subjects.indexOf("CS") >= 0) {
          graphSubjects = ["Telugu", "Hindi", "English", "Maths", "EVS", "GK + CS"].filter(function (name) {
            return name === "GK + CS" || subjects.indexOf(name) >= 0;
          });
          graphValues = graphSubjects.map(function (subject) {
            if (subject === "GK + CS") {
              var gk = result.subjects.GK, cs = result.subjects.CS;
              return (gk && gk.isComplete ? Number(gk.scored) : 0) + (cs && cs.isComplete ? Number(cs.scored) : 0);
            }
            var item = result.subjects[subject];
            return item && item.isComplete && item.scored != null ? Number(item.scored) : 0;
          });
        } else {
          graphValues = graphSubjects.map(function (subject) {
            var rep = result.subjects[subject];
            return rep && rep.isComplete && rep.scored != null ? Number(rep.scored) : 0;
          });
        }
        // Calculate the class average for each displayed graph category. The
        // dotted line is a class benchmark, not an individual-student trend.
        // For FA in Grades 1-5, GK + CS is averaged as one combined /50 category.
        var graphAverages = graphSubjects.map(function (graphSubject) {
          var sum = 0, count = 0;
          (d.students || []).forEach(function (classStudent) {
            var classResult = Calc.calculateStudent(classStudent, d.bucket, d.class);
            var value = null, maximum = graphMax;
            if (graphSubject === "GK + CS") {
              var classGk = classResult.subjects.GK, classCs = classResult.subjects.CS;
              if (classGk && classGk.isComplete && classCs && classCs.isComplete) {
                value = Number(classGk.scored) + Number(classCs.scored);
              }
            } else {
              var classSubject = classResult.subjects[graphSubject];
              if (classSubject && classSubject.isComplete && classSubject.scored != null) {
                value = Number(classSubject.scored);
              }
            }
            if (value != null && isFinite(value)) { sum += value; count++; }
          });
          return count ? (sum / count) : null;
        });
        var graphHtml = buildChartHtml(graphSubjects, graphValues, graphMax, graphAverages);
        // Concise teacher-facing comment, using the same Overall Impression
        // presentation block as the high-school progress report.
        var completedForComment = subjects.map(function (subject) {
          var rep = result.subjects[subject];
          return { subject: subject, scored: rep && rep.isComplete ? Number(rep.scored) : null, max: rep ? Number(rep.max) : 0 };
        }).filter(function (item) { return item.scored != null && item.max > 0; });
        var impression = "Assessment marks are incomplete. Please continue regular practice and seek teacher guidance where needed.";
        if (result.isComplete && completedForComment.length) {
          completedForComment.sort(function (a, b) { return (b.scored / b.max) - (a.scored / a.max); });
          var strongest = completedForComment[0], focus = completedForComment[completedForComment.length - 1];
          var overallPct = Number(result.percent) || 0;
          var opening = overallPct >= 80 ? "A very good effort overall." : overallPct >= 60 ? "A good effort overall." : overallPct >= 35 ? "A satisfactory effort, with scope for improvement." : "The student needs additional support and regular practice.";
          var strength = "The performance in " + strongest.subject + " is encouraging.";
          var nextStep = strongest.subject === focus.subject
            ? "Continue the same consistent effort across all subjects."
            : "Give extra attention to " + focus.subject + " through daily revision and practice.";
          impression = [opening, strength, nextStep].join(" ");
        }
        return '<div class="pr-page pr-primary ' + (isSummative ? 'pr-sa' : 'pr-fa') + '"><div class="pr-scale-inner">' +
          '<div class="pr-header"><img src="logo-full.jpg" alt="School" onerror="this.src=\'header-logo.png\'"></div>' +
          '<div class="pr-title">' + esc(title) + '</div>' +
          '<table class="pr-student-table"><tr><th>Name of the Student</th><td>' + esc(student.name) + '</td><th>Roll No.</th><td>' + esc(student.roll == null ? "" : student.roll) + '</td></tr>' +
          '<tr><th>Class</th><td>' + esc(d.class) + '</td><th>Assessment</th><td>' + esc(d.bucketLabel || bucketTitleWords(d.bucket)) + '</td></tr></table>' +
          '<div class="pr-section-title">Academic Assessment</div>' +
          '<table class="pr-table pr-academic-table"><thead><tr><th>Subject</th><th>Marks Obtained</th><th>Maximum Marks</th></tr></thead><tbody>' + subjectRows +
          '<tr class="pr-total-row"><th>Total</th><th>' + total + '</th><th>' + totalMax + '</th></tr></tbody></table>' +
          '<div class="pr-result-strip"><div class="pr-result-card"><span>Percentage</span><b>' + percent + '</b></div><div class="pr-result-card"><span>Grade</span><b>' + grade + '</b></div><div class="pr-result-card"><span>Result</span><b>' + status + '</b></div></div>' +
          '<div class="pr-section-title">Attendance</div>' + attendanceHtml + graphHtml +
          '<div class="pr-impression-box"><div class="pr-impression-title">Overall Impression</div><div class="pr-impression-text">' + esc(impression) + '</div></div>' +
          '<div class="pr-signature-space" style="height:12mm;min-height:12mm;flex:0 0 12mm;"></div>' +
          '<div class="pr-footer" style="margin-top:0!important;flex:0 0 auto!important;"><span>Class Teacher\'s Signature</span><span>Parent\'s Signature</span><span>Principal\'s Signature</span></div>' +
          '</div></div>';
      }).join("");
      $("progRepPrintArea").innerHTML = pages;
      printContainer("progRepPrintArea", "portrait");
    }

    function buildProgressReports(idxs) {
      var d = st.reportData;
      if (d && d.isPrimary) { buildPrimaryProgressReports(idxs); return; }
      var isSABucket = !!d.isSA;
      var maxPerSubject = isSABucket ? 100 : 50;
      var title = bucketTitleWords(d.bucket) + " PROGRESS REPORT (" + academicYearStr() + ")";
      var holP = (d.holisticParams || []).slice();
      var colLabels = d.colLabels || {};
      var academicKeys = isSABucket ? ["Exam", "Int", "Tot"] : ["CT1", "CT2", "CTAvg", "HA", "UT", "Tot"];
      var ctNumbers = { "FA-1": [1, 2], "FA-2": [3, 4], "FA-3": [5, 6], "FA-4": [7, 8] }[d.bucket] || [1, 2];
      var internalSource = d.bucket === "SA-2" ? "Internal (FA-1 to FA-4)" : "Internal (FA-1 & FA-2)";
      var academicHeads = isSABucket
        ? ["Summative Exam", internalSource, "Total"]
        : ["Class Test " + ctNumbers[0], "Class Test " + ctNumbers[1], "Average of Class Tests " + ctNumbers[0] + " & " + ctNumbers[1], "Home Assignment", "Unit Test", "Total"];
      var academicMax = isSABucket
        ? ["80", "20", "100"]
        : ["20", "20", "20", "5", "25", "50"];

      var displaySubjects = ["Telugu", "Hindi", "English", "Maths", "Science", "Social"];
      var componentMaximums = isSABucket
        ? [480, 120, 600]
        : [120, 120, 120, 30, 150, 300];

      var isSplitScience = (function () {
        if (window.ExamCalc && window.ExamCalc.isSplitScienceGrade) {
          return window.ExamCalc.isSplitScienceGrade(d.class);
        }
        var gn = gradeNumFromClass(d.class);
        return gn !== null && gn >= 8 && gn <= 10;
      })();

      var saNeedsHalve = detectClassSANeedsHalving(d.students, d.bucket, d.class);
      var calcOpts = { saNeedsHalving: saNeedsHalve };

      // Rank mapping for complete students only
      var rankRows = (d.students || []).map(function (s, i) {
        var res = window.ExamCalc ? window.ExamCalc.calculateStudent(s, d.bucket, d.class, calcOpts) : null;
        return { index: i, score: (res && res.isComplete) ? res.totalScored : null };
      }).filter(function (r) { return r.score != null; })
        .sort(function (a, b) { return b.score - a.score; });
      var ranks = {}, lastScore = null, lastRank = 0;
      rankRows.forEach(function (r, pos) {
        if (lastScore === null || Math.abs(r.score - lastScore) > 0.000001) lastRank = pos + 1;
        ranks[r.index] = lastRank;
        lastScore = r.score;
      });

      // Class averages for the 6 standard subjects (for chart comparison)
      var classAverages = displaySubjects.map(function (subj) {
        var vals = [];
        (d.students || []).forEach(function (student) {
          var rep = window.ExamCalc ? window.ExamCalc.calculateSubjectReport(student, subj, d.bucket, d.class, calcOpts) : null;
          if (rep && rep.isComplete && rep.scored != null) {
            vals.push(rep.scored);
          }
        });
        return vals.length ? (vals.reduce(function (a, b) { return a + b; }, 0) / vals.length) : 0;
      });

      function renderProgressCell(comp, dirCell, isTot, scale) {
        var s = (typeof scale === "number") ? scale : 1;
        var cls = isTot ? "pr-tot pr-col-total " : "";
        var has = (comp && comp.has) || (dirCell && dirCell.has);
        if (!has) return '<td class="' + cls + 'pr-miss">&ndash;</td>';
        if ((comp && comp.absent) || isAbsentCell(dirCell)) return '<td class="' + cls + 'pr-absent">Ab</td>';
        var val = null;
        if (comp && comp.scored != null) {
          val = comp.scored;
          if (comp.max && val > comp.max) {
            val = roundHalf(val * 0.5);
          }
        } else if (dirCell && dirCell.value != null && dirCell.value !== "") {
          val = Number(dirCell.value) * s;
        }
        if (val == null) return '<td class="' + cls + 'pr-miss">&ndash;</td>';
        return '<td class="' + cls + '">' + roundHalfValue(val) + '</td>';
      }

      var pages = idxs.map(function (idx) {
        var s = d.students[idx]; if (!s) return "";
        var evalRes = window.ExamCalc
          ? window.ExamCalc.calculateStudent(s, d.bucket, d.class, calcOpts)
          : null;

        var academicRows = "";
        displaySubjects.forEach(function (subjKey) {
          var rep = evalRes ? evalRes.subjects[subjKey] : null;
          if (!rep) return;

          if (rep.isSplit) {
            var dirPhy = (s.subjects || {})["Physics"] || {};
            var dirPhyCells = (dirPhy.cells && (dirPhy.cells.CT1 || dirPhy.cells.EX || dirPhy.cells.Exam)) ? dirPhy.cells : dirPhy;
            var dirBio = (s.subjects || {})["Biology"] || {};
            var dirBioCells = (dirBio.cells && (dirBio.cells.CT1 || dirBio.cells.EX || dirBio.cells.Exam)) ? dirBio.cells : dirBio;

            // Science Combined Row (Centered with badge)
            academicRows += '<tr class="pr-comb-row"><td class="pr-subjectname"><div class="pr-tree-center"><span class="pr-comb-title">Science</span> <span class="pr-badge-comb">Combined</span></div></td>';
            academicKeys.forEach(function (k, ki) {
              academicRows += renderProgressCell(rep.components[k], null, ki === academicKeys.length - 1);
            });
            academicRows += '</tr>';

            // Physics Sub-row (Centered with tree branch)
            academicRows += '<tr class="pr-sub-row"><td class="pr-subjectname"><div class="pr-tree-center"><span class="pr-tree-bullet">├─</span> <span class="pr-tree-name">Physics</span> <span class="pr-sub-max">(Max ' + (isSABucket ? '50' : '25') + ')</span></div></td>';
            academicKeys.forEach(function (k, ki) {
              academicRows += renderProgressCell(rep.physics.components[k], dirPhyCells[k], ki === academicKeys.length - 1, isSABucket ? (saNeedsHalve ? 0.5 : 1.0) : 0.5);
            });
            academicRows += '</tr>';

            // Biology Sub-row (Centered with tree branch)
            academicRows += '<tr class="pr-sub-row"><td class="pr-subjectname"><div class="pr-tree-center"><span class="pr-tree-bullet">└─</span> <span class="pr-tree-name">Biology</span> <span class="pr-sub-max">(Max ' + (isSABucket ? '50' : '25') + ')</span></div></td>';
            academicKeys.forEach(function (k, ki) {
              academicRows += renderProgressCell(rep.biology.components[k], dirBioCells[k], ki === academicKeys.length - 1, isSABucket ? (saNeedsHalve ? 0.5 : 1.0) : 0.5);
            });
            academicRows += '</tr>';
          } else {
            // Regular subject row (Grades 6-7 Science, or Telugu, Hindi, English, Maths, Social)
            var dirSub = (s.subjects || {})[subjKey] || {};
            var dirCells = (dirSub.cells && (dirSub.cells.CT1 || dirSub.cells.EX || dirSub.cells.Exam)) ? dirSub.cells : dirSub;
            academicRows += '<tr><td class="pr-subjectname">' + esc(rep.displayName) + '</td>';
            academicKeys.forEach(function (k, ki) {
              academicRows += renderProgressCell(rep.components[k], dirCells[k], ki === academicKeys.length - 1);
            });
            academicRows += '</tr>';
          }
        });

        // Component totals across the 6 subjects
        var isComp = evalRes ? evalRes.isComplete : false;
        var componentTotals = academicKeys.map(function (k) {
          if (k === "Tot") {
            return isComp ? evalRes.totalScored : null;
          }
          var sum = 0, allHave = true;
          displaySubjects.forEach(function (subjKey) {
            var rep = evalRes ? evalRes.subjects[subjKey] : null;
            if (!rep) { allHave = false; return; }
            var comp = rep.components[k];
            if (!comp || !comp.has) { allHave = false; return; }
            if (comp.scored != null) sum += comp.scored;
          });
          return allHave ? (window.ExamCalc ? window.ExamCalc.roundHalf(sum) : roundHalf(sum)) : null;
        });

        var totalRow = '<tr class="pr-component-total"><td class="pr-tot-label">Component Total</td>' + componentTotals.map(function (val, i) {
          var isTot = i === componentTotals.length - 1;
          return '<td class="' + (isTot ? 'pr-col-total' : '') + '">' + (val == null ? '&ndash;' : esc(roundHalfValue(val)) + ' / ' + esc(roundHalfValue(componentMaximums[i]))) + '</td>';
        }).join('') + '</tr>';

        // Result strip
        var statusStr = evalRes ? evalRes.status : "INCOMPLETE";
        var resultDetail = "";
        if (evalRes) {
          if (!evalRes.isComplete) {
            resultDetail = '<small>Marks pending: ' + esc(evalRes.missingSubjects.join(', ')) + '</small>';
          } else if (evalRes.status === "NOT PASSED") {
            resultDetail = '<small>Below minimum: ' + esc(evalRes.failedSubjects.join(', ')) + '</small>';
          } else {
            resultDetail = ""; // Clean display without redundant repetition
          }
        }

        var resultStrip = '<div class="pr-result-strip">' +
          '<div class="pr-result-card"><span>Percentage</span><b>' + (isComp ? esc(Math.round(Number(evalRes.percent))) + '%' : '&ndash;') + '</b></div>' +
          '<div class="pr-result-card"><span>Rank</span><b>' + (isComp && ranks[idx] ? ranks[idx] : '&ndash;') + '</b></div>' +
          '<div class="pr-result-card"><span>Overall Result</span><b>' + esc(statusStr) + '</b>' + resultDetail + '</div>' +
        '</div>';

        // Chart values
        var chartVals = displaySubjects.map(function (subjKey) {
          var rep = evalRes ? evalRes.subjects[subjKey] : null;
          return (rep && rep.isComplete && rep.scored != null) ? rep.scored : 0;
        });

        // Attendance & Impression
        var attendance = attendanceRowsForStudent(d, s);
        var assessmentAbsent = studentHasAssessmentAbsence(s, displaySubjects, academicKeys.filter(function (k) { return k !== "CTAvg" && k !== "Tot"; }));
        var impression = intelligentImpression(s, displaySubjects, maxPerSubject, attendance.overallPercentage, assessmentAbsent);
        if (evalRes && !evalRes.isComplete) {
          impression = 'The assessment is incomplete. Marks are still required for ' + evalRes.missingSubjects.join(', ') + '. The overall result will be finalized once all components are entered.';
        } else if (evalRes && evalRes.status === "NOT PASSED") {
          impression = 'The student has not met the minimum pass mark in ' + evalRes.failedSubjects.join(', ') + '. Focused revision, practice and teacher guidance are needed in these areas.';
        }

        // Holistic Assessment
        var holTotal = 0, holHas = false, holMaximum = 0;
        var holisticRows = holP.map(function (parameter, i) {
          var v = s.holistic ? s.holistic[parameter.parameter] : null, shown = "&ndash;";
          var maximum = Number(parameter.max == null ? (parameter.maximum == null ? 10 : parameter.maximum) : parameter.max) || 10;
          holMaximum += maximum;
          if (v && v.has && v.value !== "" && v.value != null) { holTotal += Number(v.value); holHas = true; shown = esc(roundHalfValue(v.value)); }
          return '<tr><td class="pr-hol-no">' + (i + 1) + '</td><td class="pr-hol-name">' + esc(parameter.parameter) + '</td><td>' + esc(roundHalfValue(maximum)) + '</td><td class="pr-hol-score">' + shown + '</td></tr>';
        }).join("");
        holisticRows += '<tr class="pr-holistic-total"><td colspan="2" class="pr-scorelabel">Total</td><td class="pr-scorelabel">' + esc(roundHalfValue(holMaximum)) + '</td><td class="pr-scoreval pr-col-total">' + (holHas ? esc(roundHalfValue(holTotal)) : "&ndash;") + '</td></tr>';

        var headCells = academicHeads.map(function (label, i) {
          var isTot = i === academicHeads.length - 1;
          return '<th class="' + (isTot ? 'pr-col-total' : '') + '">' + esc(label) + '<span class="mx">Maximum ' + academicMax[i] + '</span></th>';
        }).join("");

        function attendanceTableHtml(rows) {
          var head = rows.map(function (row) { return '<th>' + esc(row.month) + '</th>'; }).join('');
          var present = rows.map(function (row) { return '<td>' + (row.present == null ? '&ndash;' : esc(roundHalfValue(row.present))) + '</td>'; }).join('');
          var working = rows.map(function (row) { return '<td>' + (row.working == null ? '&ndash;' : esc(roundHalfValue(row.working))) + '</td>'; }).join('');
          var pct = rows.map(function (row) { return '<td>' + (row.percentage == null ? '&ndash;' : esc(row.percentage) + '%') + '</td>'; }).join('');
          return '<table class="pr-table pr-attendance-table' + (d.bucket === "SA-2" ? ' pr-attendance-sa2' : '') + '"><thead><tr><th>Metric</th>' + head + '<th class="pr-att-cum pr-col-total">Cumulative</th></tr></thead><tbody>' +
            '<tr><th>Present Days</th>' + present + '<td class="pr-att-cum pr-col-total">' + (attendance.cumulativePresent == null ? '&ndash;' : esc(roundHalfValue(attendance.cumulativePresent))) + '</td></tr>' +
            '<tr><th>Working Days</th>' + working + '<td class="pr-att-cum pr-col-total">' + (attendance.cumulativeWorking == null ? '&ndash;' : esc(roundHalfValue(attendance.cumulativeWorking))) + '</td></tr>' +
            '<tr><th>Attendance %</th>' + pct + '<td class="pr-att-cum pr-col-total">' + (attendance.overallPercentage == null ? '&ndash;' : esc(attendance.overallPercentage) + '%') + '</td></tr></tbody></table>';
        }
        var attendanceHtml = attendanceTableHtml(attendance.rows);
        var height = s.heightCm || s.height || '', weight = s.weightKg || s.weight || '', bmi = height && weight ? (Number(weight) / Math.pow(Number(height) / 100, 2)).toFixed(1) : '&ndash;';
        var healthHtml = /^SA-[12]$/.test(d.bucket) ? '<div class="pr-section-title">Health Measurements</div><table class="pr-table pr-health-table"><thead><tr><th>Height</th><th>Weight</th><th>BMI</th></tr></thead><tbody><tr><td>' + (height || '&ndash;') + (height ? ' cm' : '') + '</td><td>' + (weight || '&ndash;') + (weight ? ' kg' : '') + '</td><td>' + bmi + '</td></tr></tbody></table>' : '';

        return '<div class="pr-page ' + (isSABucket ? 'pr-sa' : 'pr-fa') + '"><div class="pr-scale-inner">' +
          '<div class="pr-header"><img src="logo-full.jpg" alt="School" onerror="this.src=\'header-logo.png\'"></div>' +
          '<div class="pr-title">' + esc(title) + '</div>' +
          '<table class="pr-student-table"><tr><th>Name of the Student</th><td>' + esc(s.name) + '</td><th>ID No.</th><td>' + esc(studentIdText(s)) + '</td></tr>' +
          '<tr><th>Class</th><td>' + esc(d.class) + '</td><th>Assessment</th><td>' + esc(d.bucket) + '</td></tr></table>' +
          '<div class="pr-section-title">Academic Assessment</div>' +
          '<table class="pr-table pr-academic-table"><thead><tr><th>Subject</th>' + headCells + '</tr></thead><tbody>' + academicRows + totalRow + '</tbody></table>' +
          resultStrip +
          '<div class="pr-section-title">Holistic Assessment</div>' +
          '<table class="pr-table pr-holistic-table"><thead><tr><th>Sl No.</th><th>Indicator</th><th>Maximum</th><th>Score</th></tr></thead><tbody>' + holisticRows + '</tbody></table>' +
          '<div class="pr-section-title">Attendance</div>' +
          attendanceHtml +
          healthHtml +
          '<div class="pr-impression-box"><div class="pr-impression-title">Overall Impression</div><div class="pr-impression-text">' + esc(impression) + '</div></div>' +
          buildChartHtml(displaySubjects, chartVals, maxPerSubject, classAverages) + '<div class="pr-signature-space"></div>' +
          '<div class="pr-footer"><span>Principal\'s Signature</span><span>Parent\'s Signature</span></div></div></div>';
      }).join("");
      $("progRepPrintArea").innerHTML = pages;
      printContainer("progRepPrintArea", "portrait");
    }


    /* ---- print helper: shows exactly one of #repTab / #progRepPrintArea,
       computes a single uniform scale factor so the whole (correctly laid
       out, un-modified) block fits on one page, prints, then restores.
       Using a whole-block transform:scale — instead of shrinking individual
       cell fonts/padding or forcing table-layout:fixed — guarantees nothing
       can ever visually overlap: every cell keeps exactly the size it
       needs; the entire thing is just uniformly shrunk like a real
       "fit to page" print. ---- */
    function mmToPx(mm) { return mm * 96 / 25.4; }
    function scaleBlockToPage(scalerEl, wrapEl, orientation, restoreFns) {
      if (!scalerEl || !wrapEl) return;
      scalerEl.style.transform = "none";
      scalerEl.style.width = "auto";
      wrapEl.style.height = "auto";
      wrapEl.style.overflow = "visible";
      void scalerEl.offsetWidth; // force reflow before measuring
      var natW = scalerEl.scrollWidth, natH = scalerEl.scrollHeight;
      if (!natW || !natH) return;
      var marginMM = 10;
      var pageWmm = orientation === "landscape" ? 297 : 210;
      var pageHmm = orientation === "landscape" ? 210 : 297;
      var usableW = mmToPx(pageWmm - marginMM * 2);
      var usableH = mmToPx(pageHmm - marginMM * 2);
      var scale = usableW / natW;
      if (natH * scale > usableH) scale = usableH / natH;
      scale = Math.max(0.15, Math.min(scale, 1.35));
      scalerEl.style.transformOrigin = "top left";
      scalerEl.style.width = natW + "px";
      scalerEl.style.transform = "scale(" + scale + ")";
      wrapEl.style.height = (natH * scale) + "px";
      wrapEl.style.overflow = "hidden";
      restoreFns.push(function () {
        scalerEl.style.transform = ""; scalerEl.style.width = "";
        wrapEl.style.height = ""; wrapEl.style.overflow = "";
      });
    }
    /* Print in an isolated iframe so @page orientation is applied to the
       actual print document. Tabulation is always A4 landscape; progress
       reports are always A4 portrait. */
    function printContainer(id, orientation) {
      var source = $(id);
      if (!source) return;
      var wanted = id === "repTab" ? "landscape" : "portrait";
      var oldDisplay = source.style.display;
      source.style.display = "block";

      var cssNodes = Array.prototype.slice.call(document.querySelectorAll('link[rel="stylesheet"],style'));
      var headCss = cssNodes.map(function (n) { return n.outerHTML; }).join("");
      var baseHref = String(document.baseURI || location.href).replace(/"/g, "&quot;");
      var pageCss = '<style>' +
        (id === 'progRepPrintArea' ? '@page{size:A4 portrait;margin:8mm 10mm 8mm 12mm;}' : '@page{size:A4 landscape;margin:10mm;}') +
        'html,body{margin:0!important;padding:0!important;background:#fff!important;}' +
        'body *{visibility:visible!important;}' +
        '#repTab{display:block!important;width:277mm!important;}' +
        '#repTab .rep-tablewrap{width:277mm!important;max-height:none!important;overflow:visible!important;}' +
        '#repTab .rep-table{width:277mm!important;table-layout:fixed!important;}' +
        '#progRepPrintArea{display:block!important;width:186mm!important;margin:0!important;padding:0!important;}' +
        '#progRepPrintArea .pr-page{width:186mm!important;height:281mm!important;min-height:281mm!important;max-height:281mm!important;box-sizing:border-box!important;margin:0!important;padding:0!important;overflow:hidden!important;page-break-after:always;}' +
        '#progRepPrintArea .pr-page:last-child{page-break-after:auto;}' +
        '</style>';

      var frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;";
      document.body.appendChild(frame);
      var doc = frame.contentDocument;
      doc.open();
      doc.write('<!doctype html><html><head><base href="' + baseHref + '">' + headCss + pageCss + '</head><body>' + source.outerHTML + '</body></html>');
      doc.close();
      source.style.display = oldDisplay;

      function doPrint() {
        try { frame.contentWindow.focus(); frame.contentWindow.print(); }
        finally { setTimeout(function () { if (frame.parentNode) frame.parentNode.removeChild(frame); }, 800); }
      }
      var imgs = Array.prototype.slice.call(doc.images || []);
      var waits = imgs.map(function (img) { return img.complete ? Promise.resolve() : new Promise(function (resolve) { img.onload = img.onerror = resolve; }); });
      if (doc.fonts && doc.fonts.ready) waits.push(doc.fonts.ready.catch(function () {}));
      Promise.all(waits).then(function () { setTimeout(doPrint, 250); });
    }

    /* ---------------- modals + form helpers ---------------- */
    function formModal() {
      return '<div class="modal-overlay" id="exFormModal"><div class="modal-content" style="max-width:640px;width:100%;max-height:90vh;overflow-y:auto;">' +
        '<div class="modal-header-container"><h3 id="exFormTitle">New Exam</h3><button class="modal-close-icon" data-close="exFormModal">&times;</button></div>' +
        '<div class="ex-formgrid">' +
          '<div class="full"><label>Exam name *</label><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:stretch;">' +
            '<select id="exfNameSel" style="flex:1;min-width:180px;"><option value="">Loading…</option></select>' +
            '<button type="button" class="ex-abtn" id="exfNewToggle"><i class="material-icons" style="font-size:16px;">add</i> New type</button></div>' +
            '<div id="exfNewWrap" style="display:none;margin-top:8px;"><input type="text" id="exfNewName" placeholder="Type a new exam name (e.g. Slip Test 1)"></div></div>' +
          '<div><label>Class *</label><select id="exfGrade"></select></div>' +
          '<div><label>Subject *</label><select id="exfSubject"></select></div>' +
          '<div><label>Exam date</label><input type="date" id="exfDate"></div>' +
          '<div><label>Max marks</label><input type="number" id="exfMarks" placeholder="e.g. 50"></div>' +
          '<div class="full"><label>Syllabus <span style="text-transform:none;font-weight:600;color:var(--text-muted);">(optional — pick or type)</span></label>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;"><button type="button" class="ex-abtn" id="exfPickBtn"><i class="material-icons" style="font-size:16px;">library_books</i> <span id="exfPickLbl">Pick lessons</span></button>' +
            '<button type="button" class="ex-abtn" id="exfClearSyl"><i class="material-icons" style="font-size:16px;">clear</i> Clear</button></div>' +
            '<textarea id="exfSyl" rows="3" placeholder="Type syllabus (semicolon-separated), or leave blank."></textarea></div>' +
        '</div>' +
        '<div style="display:flex;justify-content:space-between;margin-top:18px;gap:12px;flex-wrap:wrap;">' +
          '<button class="btn btn-danger" id="exFormDelete" style="width:auto;padding:10px 16px;display:none;"><i class="material-icons" style="color:#fff;">delete_forever</i> Delete</button>' +
          '<div style="display:flex;gap:10px;margin-left:auto;"><button class="btn btn-secondary" data-close="exFormModal" style="width:auto;">Cancel</button>' +
          '<button class="btn btn-success" id="exFormSubmit" style="width:auto;"><i class="material-icons" style="color:#fff;">save</i> Create Exam</button></div></div></div></div>';
    }
    function dayModal() {
      return '<div class="modal-overlay" id="exDayModal"><div class="modal-content" style="max-width:600px;width:100%;">' +
        '<div class="modal-header-container"><h3 id="exDayTitle">Exams</h3><button class="modal-close-icon" data-close="exDayModal">&times;</button></div>' +
        '<div id="exDayBody" class="ex-dayscroll"></div></div></div>';
    }
    function sylModal() {
      return '<div class="modal-overlay" id="exSylModal"><div class="modal-content" style="max-width:600px;width:100%;overflow-y:auto;">' +
        '<div class="modal-header-container"><h3 id="exSylTitle">Syllabus</h3><button class="modal-close-icon" data-close="exSylModal" aria-label="Close">&times;</button></div>' +
        '<p id="exSylInfo" style="margin:0 0 12px;font-size:13px;color:var(--text-muted);"></p>' +
        '<div style="margin-bottom:8px;"><button type="button" class="ex-abtn" id="exSylPick"><i class="material-icons" style="font-size:16px;">library_books</i> Pick lessons</button></div>' +
        '<textarea id="exSylText" class="ex-syltext" rows="8" aria-label="Syllabus" placeholder="Pick lessons, or type here. Separate lessons with a semicolon ( ; )"></textarea>' +
        '<div style="display:flex;gap:10px;margin-top:16px;justify-content:flex-end;"><button class="btn btn-secondary" data-close="exSylModal" style="width:auto;">Cancel</button>' +
        '<button class="btn btn-success" id="exSylSave" style="width:auto;"><i class="material-icons" style="color:#fff;">save</i> Save Syllabus</button></div></div></div>';
    }
    function pickModal() {
      return '<div class="modal-overlay" id="exPickModal" style="z-index:1200;"><div class="modal-content" style="max-width:560px;width:100%;">' +
        '<div class="modal-header-container"><h3>Select Syllabus Lessons</h3><button class="modal-close-icon" data-close="exPickModal">&times;</button></div>' +
        '<p class="ex-note" style="margin-bottom:12px;">Loaded from Syllabus Master for the selected class &amp; subject.</p>' +
        '<div id="exPickBody" class="ex-pick"></div>' +
        '<div style="display:flex;gap:10px;margin-top:16px;justify-content:flex-end;"><button class="btn btn-secondary" data-close="exPickModal" style="width:auto;">Cancel</button>' +
        '<button class="btn btn-success" id="exPickApply" style="width:auto;"><i class="material-icons" style="color:#fff;">done</i> Apply</button></div></div></div>';
    }
    function lockManagerModal() {
      return '<div class="modal-overlay" id="exSchLockModal" style="z-index:1150;">' +
        '<div class="modal-content" style="max-width:760px;width:100%;max-height:90vh;display:flex;flex-direction:column;">' +
          '<div class="modal-header-container">' +
            '<div>' +
              '<h3 style="margin:0;display:flex;align-items:center;gap:8px;">' +
                '<i class="material-icons" style="color:var(--maroon);">admin_panel_settings</i>' +
                'Examinations &amp; Syllabus Lock Manager' +
              '</h3>' +
              '<p class="ex-note" style="margin:4px 0 0 0;">Control syllabus mapping and marks entry windows for teachers across High School classes. Unlocked = Teachers can add syllabus and marks. Locked = View-only.</p>' +
            '</div>' +
            '<button class="modal-close-icon" data-close="exSchLockModal">&times;</button>' +
          '</div>' +
          '<div style="background:#f8fafc;border:1px solid var(--border);border-radius:8px;padding:10px 14px;margin-bottom:14px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between;">' +
            '<div style="display:flex;align-items:center;gap:8px;">' +
              '<label style="font-size:12.5px;font-weight:700;color:var(--text-main);margin:0;">Assessment:</label>' +
              '<select id="exSchLockModalBucketSel" class="mob-select" style="padding:6px 10px;font-size:12.5px;border-radius:6px;border:1px solid var(--border);">' +
                LOCK_BUCKETS.map(function (b) { return '<option value="' + b + '">' + (BUCKET_LABELS[b] || b) + '</option>'; }).join('') +
              '</select>' +
            '</div>' +
            '<div style="display:flex;gap:8px;">' +
              '<button type="button" class="btn btn-success" id="exSchLockModalUnlockAllBtn" style="width:auto;padding:6px 14px;font-size:12px;font-weight:700;">' +
                '<i class="material-icons" style="font-size:16px;color:#fff;">lock_open</i> Unlock for All Classes' +
              '</button>' +
              '<button type="button" class="ex-abtn danger" id="exSchLockModalLockAllBtn" style="padding:6px 14px;font-size:12px;font-weight:700;">' +
                '<i class="material-icons" style="font-size:16px;">lock</i> Lock for All Classes' +
              '</button>' +
            '</div>' +
          '</div>' +
          '<div id="exSchLockModalBody" style="overflow-y:auto;flex-grow:1;min-height:180px;">' +
            '<div class="ex-loading"><i class="material-icons">sync</i>Loading lock matrix…</div>' +
          '</div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;padding-top:10px;border-top:1px solid var(--border);">' +
            '<span class="ex-note">Changes apply immediately to teacher syllabus mapping &amp; marks entry.</span>' +
            '<button class="btn btn-secondary" data-close="exSchLockModal" style="width:auto;padding:8px 16px;">Done</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }
    function setGradeFuzzy(g) { var sel = $("exfGrade"), norm = function (s) { return String(s || "").toLowerCase().replace(/\s+/g, "").replace(/^grade-?/, "").replace(/^class-?/, ""); }, t = norm(g); for (var i = 0; i < sel.options.length; i++) { if (norm(sel.options[i].value) === t) { sel.value = sel.options[i].value; return; } } var o = document.createElement("option"); o.value = g; o.text = g; sel.appendChild(o); sel.value = g; }
    function setSubjectFuzzy(s) { var sel = $("exfSubject"), norm = function (x) { return String(x || "").toLowerCase().trim(); }, t = norm(s); for (var i = 0; i < sel.options.length; i++) { if (norm(sel.options[i].value) === t) { sel.value = sel.options[i].value; return; } } var o = document.createElement("option"); o.value = s; o.text = s; sel.appendChild(o); sel.value = s; }

    $("exfNewToggle").addEventListener("click", function () { toggleNewName(!st.newName); });
    $("exfNameSel").addEventListener("change", nameSelChanged);
    $("exfGrade").addEventListener("change", function () { gradeChanged(); });
    $("exfSubject").addEventListener("change", function () { if (!st.editingRow) { st.pickLessons = []; updatePickLabel(); } });
    $("exfPickBtn").addEventListener("click", function () { openPicker(); });
    $("exSylPick").addEventListener("click", function () { openPicker(null, st.sylRow); });
    $("exSylSave").addEventListener("click", saveSyllabus);
    $("exfClearSyl").addEventListener("click", function () { st.pickLessons = []; $("exfSyl").value = ""; updatePickLabel(); });
    $("exPickApply").addEventListener("click", commitPicker);
    $("exFormSubmit").addEventListener("click", submitForm);
    $("exFormDelete").addEventListener("click", deleteExam);
  }

  /* =======================================================================
     TEACHER — Examinations Tracker
     ======================================================================= */
  function bootTeacher() {
    var st = { tab: "schedule", events: {}, marksMounted: false, pickRow: null, pickCtx: null };

    $("view").innerHTML = shell();
    bindTabs();
    initCalendar();
    loadHome();

    function shell() {
      return '<div class="card wide-card">' +
        '<div class="mod-head"><div><span class="eyebrow">Staff Portal</span><h2 style="margin-bottom:4px;">Examinations Tracker</h2>' +
        '<p class="view-description" style="margin:0;">Your exams, their syllabus, and marks entry once an exam is done.</p></div></div>' +
        '<div id="exUpcoming" style="margin-bottom:14px;"></div>' +
        '<div id="exPendingBanner" style="display:none;margin-bottom:14px;"></div>' +
        '<div class="ex-tabs ex-teacher-tabs" id="exTabs">' +
          '<button class="active" data-t="schedule"><i class="material-icons">calendar_month</i> Schedule</button>' +
          '<button data-t="marks"><i class="material-icons">edit_note</i> Marks Entry</button>' +
        '</div>' +
        '<div id="exPaneSchedule">' +
          '<div class="ex-caltoolbar"><h3 id="exCalLabel">—</h3>' +
          monthNavHtml("exCalMonth") + '</div>' +
          '<div class="cal-head"><div>Sun</div><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div></div>' +
          '<div class="cal-grid" id="exCalGrid"></div>' +
          '<div id="exPending"></div>' +
        '</div>' +
        '<div id="exPaneMarks" style="display:none;"></div>' +
        '</div>' + dayModal() + pickModal();
    }

    function bindTabs() {
      Array.prototype.forEach.call($("exTabs").querySelectorAll("button"), function (b) { b.addEventListener("click", function () { switchTab(b.getAttribute("data-t")); }); });
      Array.prototype.forEach.call(document.querySelectorAll("[data-close]"), function (b) { b.addEventListener("click", function () { P.closeModal(b.getAttribute("data-close")); }); });
      Array.prototype.forEach.call(document.querySelectorAll(".modal-overlay"), function (m) { m.addEventListener("click", function (e) { if (e.target === m) P.closeModal(m.id); }); });
    }
    function switchTab(t) {
      st.tab = t;
      $("exPaneSchedule").style.display = (t === "schedule") ? "block" : "none";
      $("exPaneMarks").style.display = (t === "marks") ? "block" : "none";
      Array.prototype.forEach.call($("exTabs").querySelectorAll("button"), function (b) { b.classList.toggle("active", b.getAttribute("data-t") === t); });
      if (t === "marks" && !st.marksMounted) { st.marksMounted = true; $("exPaneMarks").innerHTML = ""; st.marksApi = mountTeacherMarks("exPaneMarks", me); }
      if (t === "schedule" && st.marksMounted) loadHome();
    }

    /* ---------------- upcoming chips ---------------- */
    /* ---------------- everything this page shows on opening, in one call ----------------
       st.homeSeq: a slower, older answer never replaces a newer one. */
    function loadHome() {
      var seq = st.homeSeq = (st.homeSeq || 0) + 1, m = $("exCalMonth").value;
      st.marksPending = undefined; renderAttention();
      return P.api("getTeacherExamsHome", [me, m], { overlay: false }).then(function (h) {
        if (seq !== st.homeSeq) return;
        st.lockMatrix = h.locks;
        renderUpcoming(h.upcoming, h.assigned);
        if (h.calendar && $("exCalMonth").value === m) { st.events = h.calendar.events || {}; renderCal(+m.split("-")[0], +m.split("-")[1]); }
        var TL = window.TeacherLogic;
        st.marksPending = TL && h.marksStatus ? TL.marksPendingFromStatus(TL.marksTargets(h.marksOptions), h.marksStatus) : null;
        renderPending(h.assigned);
      }).catch(function (e) {
        if (seq !== st.homeSeq) return;
        st.marksPending = null;
        if (st.synPending === undefined) $("exPendingBanner").style.display = "none"; else renderAttention();
        if ($("exCalMonth").value === m) calendarError(e);
      });
    }
    function renderUpcoming(list, sched) {
      /* allCompleted is always false in this list, so the syllabus status comes from the exam schedule itself */
      var has = {};
      (sched || []).forEach(function (x) { has[x.grade + "|" + x.subject + "|" + String(x.date || "").slice(0, 10)] = x.hasSyllabus === true; });
        list = list || []; var box = $("exUpcoming");
        if (!list.length) { box.innerHTML = ""; return; }
        var chips = list.map(function (e) {
          var dl = e.daysLeft, label = dl === 0 ? "Today" : (dl === 1 ? "Tomorrow" : dl + "d");
          var cls = dl <= 3 ? "r" : (dl <= 7 ? "a" : "g");
          var k = e.grade + "|" + e.subject + "|" + String(e.dateStr || "").slice(0, 10), known = sched && Object.prototype.hasOwnProperty.call(has, k), icon = !known ? "event" : (has[k] ? "check_circle" : "warning");
          return '<span class="ex-upchip ' + cls + '" data-day="' + esc(e.dateStr) + '"><i class="material-icons">' + icon + "</i>" + esc(e.grade) + " · " + esc(e.subject) + " <b>" + label + "</b></span>";
        }).join("");
        box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;color:var(--text-muted);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;"><i class="material-icons" style="font-size:14px;color:var(--accent);">event_upcoming</i> Upcoming Exams</div><div class="ex-chiprow">' + chips + "</div>";
        Array.prototype.forEach.call(box.querySelectorAll(".ex-upchip[data-day]"), function (c) { c.addEventListener("click", function () { openDay(c.getAttribute("data-day")); }); });
    }

    /* ---------------- calendar ---------------- */
    function initCalendar() { $("exCalMonth").value = P.thisMonth(); wireMonthNav("exCalMonth", loadCalendar); calendarLoading(); }
    function calendarLoading() {
      var p = $("exCalMonth").value.split("-");
      $("exCalLabel").textContent = new Date(+p[0], +p[1] - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
      $("exCalGrid").innerHTML = '<div class="ex-loading" style="grid-column:span 7;"><i class="material-icons">sync</i></div>';
    }
    function calendarError(e) { $("exCalGrid").innerHTML = '<div class="ex-empty" style="grid-column:span 7;"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>"; }
    function loadCalendar() {
      var m = $("exCalMonth").value; if (!m) return;
      var p = m.split("-"), yy = +p[0], mm = +p[1], current = function () { return $("exCalMonth").value === m; };
      calendarLoading();
      P.api("getTeacherExamCalendarPayload", [me, m], { overlay: false }).then(function (pl) { if (!current()) return; st.events = (pl && pl.events) || {}; renderCal(yy, mm); }).catch(function (e) { if (current()) calendarError(e); });
    }
    function renderCal(yy, mm) {
      var pad = new Date(yy, mm - 1, 1).getDay(), dim = new Date(yy, mm, 0).getDate(), today = P.todayIso(), html = "";
      for (var i = 0; i < pad; i++) html += '<div class="ex-calcell empty"></div>';
      for (var d = 1; d <= dim; d++) {
        var ds = yy + "-" + String(mm).padStart(2, "0") + "-" + String(d).padStart(2, "0");
        var list = st.events[ds] || [], isToday = ds === today;
        var allDone = list.length && list.every(function (e) { return e.completed; });
        var badge = list.length ? '<span class="ex-calbadge ' + (allDone ? "grey" : "") + '">' + list.length + "</span>" : "";
        html += '<div class="ex-calcell ' + (isToday ? "today" : "") + '" ' + (list.length ? 'data-day="' + ds + '"' : "") + ' style="' + (list.length ? (allDone ? "background:#f8fafc;" : "background:#fffcf8;border-color:var(--accent);") : "") + '"><div class="ex-calnum">' + d + "</div>" + badge + "</div>";
      }
      $("exCalGrid").innerHTML = html;
      Array.prototype.forEach.call($("exCalGrid").querySelectorAll(".ex-calcell[data-day]"), function (c) { c.addEventListener("click", function () { openDay(c.getAttribute("data-day")); }); });
    }
    function resolveExamRowId(e, ds) {
      if (e && e.rowId) return e.rowId;
      if (!st.assignedList || !st.assignedList.length) return null;
      var gn = gradeNumFromClass(e.grade);
      var es = String(e.subject || "").trim().toLowerCase();
      var en = String(e.examName || "").trim().toLowerCase();
      var match = st.assignedList.find(function (x) {
        return gradeNumFromClass(x.grade) === gn &&
          String(x.subject || "").trim().toLowerCase() === es &&
          String(x.examName || "").trim().toLowerCase() === en &&
          (!x.date || x.date === ds);
      });
      if (match) return match.rowId;
      var fallback = st.assignedList.find(function (x) {
        return gradeNumFromClass(x.grade) === gn &&
          String(x.subject || "").trim().toLowerCase() === es &&
          x.date === ds;
      });
      return fallback ? fallback.rowId : null;
    }
    function openDay(ds) {
      var list = st.events[ds] || [];
      $("exDayTitle").textContent = "Exams on " + P.prettyDate(ds);
      if (!list.length) { $("exDayBody").innerHTML = '<div class="ex-empty"><i class="material-icons">event_busy</i>No exams on this date.</div>'; P.openModal("exDayModal"); return; }
      $("exDayBody").innerHTML = list.map(function (e, i) {
        var rowId = resolveExamRowId(e, ds);
        var locked = isExamBucketLocked(e.grade, e.examName);
        var hasSyl = !!e.syllabus;
        var cta = "";
        if (locked) {
          cta = '<span class="ex-status sched" style="color:var(--text-muted);"><i class="material-icons" style="font-size:12px;">lock</i> Mapping Closed</span>';
        } else if (rowId) {
          if (!hasSyl) {
            cta = '<button class="ex-abtn accent" data-day-addsyl="' + rowId + '" data-grade="' + esc(e.grade) + '" data-subject="' + esc(e.subject) + '"><i class="material-icons">library_books</i> Add Syllabus</button>';
          } else {
            cta = '<button class="ex-abtn" data-day-addsyl="' + rowId + '" data-grade="' + esc(e.grade) + '" data-subject="' + esc(e.subject) + '"><i class="material-icons">edit</i> Change</button>';
          }
        }
        var syl = hasSyl
          ? '<div class="ex-syl"><b>Syllabus:</b> ' + esc(e.syllabus) + "</div>"
          : '<div class="ex-syl empty">Syllabus not yet added</div>';

        return '<div class="ex-card ' + (!hasSyl ? "psyl" : (e.completed ? "completed" : "sched")) + '">' +
          '<div><div class="t">' + (i + 1) + ". " + esc(e.examName) + '</div><div class="meta"><span><i class="material-icons">groups</i>' + esc(e.grade) + "</span><span><i class='material-icons'>menu_book</i>" + esc(e.subject) + "</span>" + "<span><i class='material-icons'>today</i>" + dayName(ds) + "</span>" + "</div></div>" +
          '<div class="ex-cardacts">' + cta + "</div>" +
          syl + "</div>";
      }).join("");

      Array.prototype.forEach.call($("exDayBody").querySelectorAll("[data-day-addsyl]"), function (b) {
        b.addEventListener("click", function () {
          var examRowId = +b.getAttribute("data-day-addsyl");
          var grade = b.getAttribute("data-grade");
          var subject = b.getAttribute("data-subject");
          var exam = (st.assignedList || []).find(function (x) { return x.rowId === examRowId; });
          var examName = exam ? exam.examName : "";
          if (examName && isExamBucketLocked(grade, examName)) {
            toast("Syllabus mapping window is locked by management.", "err");
            return;
          }
          P.closeModal("exDayModal");
          openPicker(examRowId, grade, subject);
        });
      });

      P.openModal("exDayModal");
    }

    /* ---------------- pending syllabus / assigned exams ---------------- */
    function examBucketForName(en) {
      if (window.ExamScheduleImportParser && window.ExamScheduleImportParser.examNameToBucket) {
        return window.ExamScheduleImportParser.examNameToBucket(en);
      }
      if (/(?:class\s*test|ct)[\s-]*[12]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*1\b/i.test(en)) return "FA-1";
      if (/(?:class\s*test|ct)[\s-]*[34]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*2\b/i.test(en)) return "FA-2";
      if (/(?:summative\s*assessment|sa)[\s-]*1\b/i.test(en)) return "SA-1";
      if (/(?:class\s*test|ct)[\s-]*[56]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*3\b/i.test(en)) return "FA-3";
      if (/(?:class\s*test|ct)[\s-]*[78]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*4\b/i.test(en)) return "FA-4";
      if (/(?:summative\s*assessment|sa)[\s-]*2\b/i.test(en)) return "SA-2";
      if (/^mid[\s.\-]*term/i.test(String(en || "").trim())) return "MT";
      return "";
    }
    function isExamBucketLocked(grade, examName) {
      if (!st.lockMatrix || !st.lockMatrix.rows) return false;
      var bucket = examBucketForName(examName);
      if (!bucket) return false;
      var gn = gradeNumFromClass(grade);
      var row = (st.lockMatrix.rows || []).find(function (r) {
        return gradeNumFromClass(r.class) === gn;
      });
      return row && row.locks && !!row.locks[bucket];
    }
    function renderPending(list) {
      list = list || [];
      st.assignedList = list;
      var todayIso = P.todayIso ? P.todayIso() : new Date().toISOString().slice(0, 10);
      /* only exams still to come can be acted on; a past exam without syllabus is not an open task */
      st.synPending = list.filter(function (e) { return !e.hasSyllabus && (!e.date || String(e.date).slice(0, 10) >= todayIso); })
        .sort(function (x, y) { return String(x.date || "9999").localeCompare(String(y.date || "9999")); });
      var withSyl = list.filter(function (e) { return e.hasSyllabus; });
      renderAttention();
      var host = $("exPending");
      if (!list.length) { host.innerHTML = '<div class="ex-sechead"><i class="material-icons">assignment</i> Your assigned exams</div><div class="ex-empty"><i class="material-icons">event_busy</i>No exams assigned to your classes yet.</div>'; return; }
      host.innerHTML = withSyl.length ? '<details class="ex-done"><summary><i class="material-icons">check_circle</i> Syllabus set \u00B7 ' + withSyl.length + '</summary>' + withSyl.map(function (e) {
        return '<div class="ex-donerow"><b>' + esc(e.examName) + '</b><span>' + esc(e.gradeLabel || e.grade) + ' \u00B7 ' + esc(e.subject) + '</span><em>' + esc(e.date ? shortDate(e.date) : "No date") + '</em></div>'; }).join("") + '</details>' : "";
    }
    function shortDate(iso) { var d = new Date(String(iso).slice(0, 10) + "T00:00:00"); return isNaN(d) ? String(iso) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); }
    function openSyllabusFor(rowId) {
      var exam = (st.assignedList || []).find(function (x) { return x.rowId === rowId; });
      if (!exam) return;
      if (isExamBucketLocked(exam.grade, exam.examName)) { toast("Syllabus mapping window is locked by management.", "err"); return; }
      openPicker(rowId, exam.grade, exam.subject);
    }
    /* "Needs your action": short, clickable chips. Syllabus chip opens the lesson picker; marks chip opens Marks Entry on that assessment. */
    function renderAttention() {
      var box = $("exPendingBanner"); if (!box) return;
      var allSyn = st.synPending || [], synLoading = st.synPending === undefined, marks = st.marksPending, mk = "";
      /* only exams that already have a date need the teacher now; the rest stay behind a "without a date" button */
      var syn = allSyn.filter(function (e) { return !!e.date; }), undated = allSyn.filter(function (e) { return !e.date; });
      var synChip = function (e) {
        return '<button type="button" class="ex-attchip syl" data-syl="' + e.rowId + '" title="Add syllabus: ' + esc(e.examName) + '"><i class="material-icons">library_books</i><b>' + esc(e.gradeLabel || e.grade) + '</b> ' + esc(e.subject) + '<small>' + esc(e.date ? shortDate(e.date) : examBucketForName(e.examName) || e.examName) + '</small></button>'; };
      var synHtml = synLoading ? '<span class="ex-attload">Checking\u2026</span>' : syn.length ? syn.map(synChip).join("") : '<span class="ex-attok"><i class="material-icons">check_circle</i>' + (undated.length ? "Added for all exams with a date" : "All added") + '</span>';
      if (undated.length) synHtml += '<button type="button" class="ex-attmore" id="exUndatedBtn" aria-expanded="' + !!st.showUndated + '"><i class="material-icons">' + (st.showUndated ? "expand_less" : "expand_more") + '</i>' + (st.showUndated ? "Hide" : "Show") + ' ' + undated.length + ' without a date</button>' +
        (st.showUndated ? undated.map(synChip).join("") : "");
      if (marks === undefined) mk = '<span class="ex-attload">Checking\u2026</span>';
      else if (marks === null) mk = '<span class="ex-attload">Couldn\u2019t check marks</span>';
      else mk = marks.length ? marks.map(function (m, i) {
        return '<button type="button" class="ex-attchip mk" data-mk="' + i + '" title="Enter marks"><i class="material-icons">edit_note</i><b>' + esc(m.className) + '</b> ' + esc(m.subject) + '<small>' + esc(m.bucket) + '</small></button>'; }).join("") : '<span class="ex-attok"><i class="material-icons">check_circle</i>All entered</span>';
      if (!synLoading && !allSyn.length && marks && !marks.length) { box.style.display = "block"; box.innerHTML = '<div class="ex-att ok"><i class="material-icons">task_alt</i>You\u2019re all caught up \u2014 syllabus added and marks entered.</div>'; return; }
      box.style.display = "block";
      box.innerHTML = '<div class="ex-att"><div class="ex-attrow"><span class="ex-attlab">Syllabus' + (syn.length ? ' <i>' + syn.length + '</i>' : '') + '</span><div class="ex-attchips">' + synHtml + '</div></div>' +
        '<div class="ex-attrow"><span class="ex-attlab">Marks' + (marks && marks.length ? ' <i>' + marks.length + '</i>' : '') + '</span><div class="ex-attchips">' + mk + '</div></div></div>';
      if ($("exUndatedBtn")) $("exUndatedBtn").addEventListener("click", function () { st.showUndated = !st.showUndated; renderAttention(); $("exUndatedBtn").focus(); });
      Array.prototype.forEach.call(box.querySelectorAll("[data-syl]"), function (b) { b.addEventListener("click", function () { openSyllabusFor(+b.getAttribute("data-syl")); }); });
      Array.prototype.forEach.call(box.querySelectorAll("[data-mk]"), function (b) { b.addEventListener("click", function () { openMarksFor(marks[+b.getAttribute("data-mk")]); }); });
    }
    function openMarksFor(m) {
      if (!m) return;
      switchTab("marks");
      if (st.marksApi && st.marksApi.jump) st.marksApi.jump(m.className, m.bucket, m.subject, m.components && m.components[0]);
    }
    function teacherCard(e, needsSyl) {
      var cls = needsSyl ? "psyl" : (e.isCompleted ? "completed" : "sched");
      var dateChip = e.date ? '<span><i class="material-icons">event</i>' + esc(e.date) + "</span>" : '<span style="color:var(--warning);"><i class="material-icons">event_busy</i>Date not set</span>';
      var mk = e.marks ? '<span><i class="material-icons">grade</i>' + esc(e.marks) + " marks</span>" : "";
      var locked = isExamBucketLocked(e.grade, e.examName);
      var cta;
      if (locked) {
        cta = '<span class="ex-status sched" style="color:var(--text-muted);"><i class="material-icons" style="font-size:12px;">lock</i> Mapping Closed</span>';
      } else if (needsSyl) {
        cta = '<button class="ex-abtn accent" data-addsyl="' + e.rowId + '" data-grade="' + esc(e.grade) + '" data-subject="' + esc(e.subject) + '"><i class="material-icons">library_books</i> Add Syllabus</button>';
      } else {
        cta = e.isCompleted ? '<span class="ex-status completed"><i class="material-icons" style="font-size:12px;">check</i> Completed</span>' : '<span class="ex-status sched"><i class="material-icons" style="font-size:12px;">schedule</i> Upcoming</span>';
      }
      var syl = e.hasSyllabus ? '<div class="ex-syl"><b>Syllabus:</b> ' + esc((e.lessons || []).join("; ")) + "</div>" : '<div class="ex-syl empty">Syllabus not yet added</div>';
      return '<div class="ex-card ' + cls + '"><div><div class="t">' + esc(e.examName) + '</div><div class="meta"><span><i class="material-icons">groups</i>' + esc(e.gradeLabel || e.grade) + "</span><span><i class='material-icons'>menu_book</i>" + esc(e.subject) + "</span>" + dateChip + mk + "</div></div><div class='ex-cardacts'>" + cta + "</div>" + syl + "</div>";
    }
    function openPicker(rowId, grade, subject) {
      st.pickRow = rowId; st.pickCtx = { grade: grade, subject: subject };

      var currentExam = (st.assignedList || []).find(function (x) { return x.rowId === rowId; });
      var prevLessons = (currentExam && currentExam.lessons) ? currentExam.lessons.map(function (x) { return x.toLowerCase(); }) : [];

      $("exPickBody").innerHTML = '<div class="ex-loading"><i class="material-icons">sync</i></div>';
      P.openModal("exPickModal");

      var isMaths = /^(math|maths|mathematics|maths-1|maths-2)$/i.test(String(subject).trim());
      var gn = gradeNumFromClass(grade);
      var isHighSchool = (gn !== null && gn >= 8 && gn <= 10);

      var fetchLessonsPromise;
      if (isMaths && isHighSchool) {
        // High School Maths Exception (Part 6): Dual-strand fetch for Maths-1 and Maths-2
        fetchLessonsPromise = Promise.all([
          P.api("getSyllabusMasterLessons", [grade, "Maths"], { overlay: false }).catch(function () { return []; }),
          P.api("getSyllabusMasterLessons", [grade, "Maths-2"], { overlay: false }).catch(function () { return []; })
        ]).then(function (results) {
          var m1 = (results[0] || []).map(function (l) { l._strand = "Maths-1"; return l; });
          var m2 = (results[1] || []).map(function (l) { l._strand = "Maths-2"; return l; });
          if (!m1.length) {
            return P.api("getSyllabusMasterLessons", [grade, "Maths-1"], { overlay: false }).catch(function () { return []; }).then(function (m1alt) {
              m1 = (m1alt || []).map(function (l) { l._strand = "Maths-1"; return l; });
              return m1.concat(m2);
            });
          }
          return m1.concat(m2);
        });
      } else {
        fetchLessonsPromise = P.api("getSyllabusMasterLessons", [grade, subject], { overlay: false });
      }

      var assignedPromise = (st.assignedList && st.assignedList.length)
        ? Promise.resolve(st.assignedList)
        : P.api("getTeacherAssignedExamsForSyllabus", [me], { overlay: false }).then(function (l) { st.assignedList = l || []; return st.assignedList; }).catch(function () { return []; });

      Promise.all([fetchLessonsPromise, assignedPromise]).then(function (res) {
        var list = res[0] || [];
        var assignedList = res[1] || [];
        if (!list || !list.length) { $("exPickBody").innerHTML = '<div class="ex-empty"><i class="material-icons">inbox</i>No lessons found in Syllabus Master for this class/subject.</div>'; return; }
        $("exPickBody").innerHTML = list.map(function (l, i) {
          var isChecked = prevLessons.indexOf(l.name.toLowerCase()) >= 0;
          var strand = l._strand ? ('<span class="ex-strand-badge ' + (l._strand === "Maths-1" ? "maths-1" : "maths-2") + '" style="margin-left:6px;font-size:11px;font-weight:700;padding:2px 6px;border-radius:4px;' + (l._strand === "Maths-1" ? "background:#dbeafe;color:#1e40af;" : "background:#fce7f3;color:#9d174d;") + '">' + esc(l._strand) + '</span>') : "";
          var mappedExams = findExamsForLesson(l.name, assignedList, rowId, grade, subject);
          var mappedTag = mappedExams.length ? ('<span class="ex-mapped-tag" title="Already mapped in: ' + esc(mappedExams.join(', ')) + '"><i class="material-icons">history_edu</i>' + esc(mappedExams.join(', ')) + '</span>') : '';
          return '<label class="ex-pickitem ' + (isChecked ? "on" : "") + '" data-name="' + esc(l.name) + '"><input type="checkbox" ' + (isChecked ? "checked" : "") + '><span class="no">' + esc(l.lessonNo || (i + 1)) + '</span><span class="nm">' + esc(l.name) + strand + mappedTag + '</span><span class="mo">' + esc(l.targetMonth || "") + "</span></label>";
        }).join("");
        Array.prototype.forEach.call($("exPickBody").querySelectorAll(".ex-pickitem input"), function (c) { c.addEventListener("change", function () { c.closest(".ex-pickitem").classList.toggle("on", c.checked); }); });
      }).catch(function (e) {
        $("exPickBody").innerHTML = '<div class="ex-empty"><i class="material-icons">error_outline</i>' + esc(e.message || e) + '</div>';
      });
    }
    function commitPicker() {
      var picked = [];
      Array.prototype.forEach.call($("exPickBody").querySelectorAll(".ex-pickitem"), function (l) { var c = l.querySelector("input"); if (c && c.checked) picked.push(l.getAttribute("data-name")); });
      if (!picked.length) { toast("Select at least one lesson.", "err"); return; }
      var btn = $("exPickApply");
      if (btn) { btn.disabled = true; btn.innerHTML = '<i class="material-icons" style="color:#fff;">sync</i> Saving…'; }
      P.api("teacherAddExamSyllabus", [st.pickRow, picked, me]).then(function (res) {
        if (res && res.success) { P.closeModal("exPickModal"); toast("Syllabus added successfully.", "ok"); loadHome(); }
        else toast("Save failed: " + ((res && res.error) || "unknown"), "err");
      }).catch(function (e) { toast("Error: " + (e.message || e), "err"); }).finally(function () {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="material-icons" style="color:#fff;">done</i> Save Syllabus'; }
      });
    }

    /* ---------------- modals ---------------- */
    function dayModal() {
      return '<div class="modal-overlay" id="exDayModal"><div class="modal-content" style="max-width:640px;width:100%;max-height:86vh;display:flex;flex-direction:column;">' +
        '<div class="modal-header-container"><h3 id="exDayTitle">Exams</h3><button class="modal-close-icon" data-close="exDayModal">&times;</button></div>' +
        '<div id="exDayBody" style="overflow-y:auto;flex-grow:1;padding-right:4px;"></div></div></div>';
    }
    function pickModal() {
      return '<div class="modal-overlay" id="exPickModal" style="z-index:1200;"><div class="modal-content" style="max-width:560px;width:100%;">' +
        '<div class="modal-header-container"><h3>Add Syllabus</h3><button class="modal-close-icon" data-close="exPickModal">&times;</button></div>' +
        '<p class="ex-note" style="margin-bottom:12px;">Pick the lessons this exam will cover (from Syllabus Master). You can add syllabus only where it is missing — management edits existing ones.</p>' +
        '<div id="exPickBody" class="ex-pick"></div>' +
        '<div style="display:flex;gap:10px;margin-top:16px;justify-content:flex-end;"><button class="btn btn-secondary" data-close="exPickModal" style="width:auto;">Cancel</button>' +
        '<button class="btn btn-success" id="exPickApply" style="width:auto;"><i class="material-icons" style="color:#fff;">done</i> Save Syllabus</button></div></div></div>';
    }
    $("exPickApply").addEventListener("click", commitPicker);
  }

  /* =======================================================================
     ONE-TIME MIGRATION HELPER: SA-1 Physics & Biology Marks (Divide by 2)
     Can be invoked from browser console: await window.migrateSA1PhysicsBioMarks()
     ======================================================================= */
  window.migrateSA1PhysicsBioMarks = async function () {
    var classes = ["8", "9", "10"];
    var subjects = ["Physics", "Biology"];
    var components = ["EX", "IN"];
    var updatedTotal = 0;
    for (var c = 0; c < classes.length; c++) {
      var cls = classes[c];
      for (var s = 0; s < subjects.length; s++) {
        var subj = subjects[s];
        for (var cp = 0; cp < components.length; cp++) {
          var comp = components[cp];
          try {
            var grid = await P.api("marksGetGrid", [cls, subj, "SA-1", comp]);
            if (!grid || !grid.rows || !grid.rows.length) continue;
            var entries = [];
            grid.rows.forEach(function (r) {
              if (r.absent || r.scored === "" || r.scored == null) return;
              var num = Number(r.scored);
              if (isNaN(num)) return;
              // Only halve if not already halved (e.g. Exam > 40 or Int > 10)
              var maxCap = comp === "EX" ? 40 : 10;
              if (num > maxCap) {
                var halved = Math.round((num / 2) * 2) / 2;
                entries.push({ id: r.id, name: r.name, bucket: "SA-1", component: comp, subject: subj, scored: halved, absent: false });
              }
            });
            if (entries.length) {
              await P.api("marksSaveBulk", [{ className: cls, entries: entries, enteredBy: "Admin Migration", isManagement: true }]);
              updatedTotal += entries.length;
              console.log("[Migration] Halved " + entries.length + " marks for " + cls + " · " + subj + " · " + comp);
            }
          } catch (e) {
            console.error("[Migration Error]", cls, subj, comp, e);
          }
        }
      }
    }
    return "SA-1 Physics/Biology migration completed. Total marks updated: " + updatedTotal;
  };

  /* =======================================================================
     BOOT — Management vs Teacher
     ======================================================================= */
  if (isAdmin) bootAdmin(); else bootTeacher();
})();
