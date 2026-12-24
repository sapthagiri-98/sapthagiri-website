/* =========================================================================
   examinations-tracker.js — Examinations Tracker (STAFF/teacher). Plain
   script; uses `Portal` + shared `ExamMarks`. Tabs:
     1. Schedule — upcoming-exam chips + month calendar of YOUR exams, and
                   "Add syllabus" for exams still missing it.
                   (getTeacherUpcomingExamsSummary, getTeacherExamCalendarPayload,
                    getTeacherAssignedExamsForSyllabus, getSyllabusMasterLessons,
                    teacherAddExamSyllabus)
     2. Marks    — enter marks for your completed exams (ExamMarks.mountTeacher).
   No Code.gs logic changed.
   ========================================================================= */
(function () {
  "use strict";
  var P = window.Portal, EM = window.ExamMarks;
  var session = P.bootPage("examstrack");
  if (!session) return;
  var esc = P.esc, $ = function (id) { return document.getElementById(id); };
  function cleanTeacherName(n) {
    return String(n || "")
      .replace(/^(?:MR\.|MRS\.|MS\.|DR\.|SIR|MADAM)\s+/i, "")
      .replace(/\s+(?:SIR|MADAM)$/i, "")
      .trim();
  }
  var me = cleanTeacherName(session.name) || session.name, toast = EM.toast;
  var st = { tab: "schedule", events: {}, marksMounted: false, pickRow: null, pickCtx: null, assignedList: [] };

  function shortExamName(n) {
    var s = String(n || "").trim();
    var m;
    if ((m = s.match(/(?:class\s*test|ct)[\s-]*([0-9]+)/i))) return "CT-" + m[1];
    if ((m = s.match(/(?:formative\s*assessment|fa)[\s-]*([0-9]+)/i))) return "FA-" + m[1];
    if ((m = s.match(/(?:summative\s*assessment|sa)[\s-]*([0-9]+)/i))) return "SA-" + m[1];
    if ((m = s.match(/(?:unit\s*test|ut)[\s-]*([0-9]+)/i))) return "UT-" + m[1];
    return s;
  }

  function gradeNumFromClass(cls) {
    var s = String(cls || "").replace(/^(?:class|grade)\s*/i, "").trim();
    var m = s.match(/^(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  }

  function normSubject(s) {
    var sub = String(s || "").trim();
    if (/^(math|maths|mathematics)$/i.test(sub)) return "Maths";
    return sub;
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

  $("view").innerHTML = shell();
  bindTabs();
  loadUpcoming();
  initCalendar();
  loadPending();

  function shell() {
    return '<div class="card wide-card">' +
      '<div class="mod-head"><div><span class="eyebrow">Staff Portal</span><h2 style="margin-bottom:4px;">Examinations Tracker</h2>' +
      '<p class="view-description" style="margin:0;">Your exams, their syllabus, and marks entry once an exam is done.</p></div></div>' +
      '<div id="exUpcoming" style="margin-bottom:14px;"></div>' +
      '<div class="ex-tabs ex-teacher-tabs" id="exTabs">' +
        '<button class="active" data-t="schedule"><i class="material-icons">calendar_month</i> Schedule</button>' +
        '<button data-t="marks"><i class="material-icons">edit_note</i> Marks Entry</button>' +
      '</div>' +
      '<div id="exPaneSchedule">' +
        '<div class="ex-caltoolbar"><h3 id="exCalLabel">—</h3>' +
        '<div class="smart-selector" style="max-width:220px;"><div class="ss-icon"><i class="material-icons">calendar_month</i></div><div class="ss-body"><div class="ss-label">Month</div><input type="month" id="exCalMonth"></div></div></div>' +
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
    if (t === "marks" && !st.marksMounted) { st.marksMounted = true; $("exPaneMarks").innerHTML = ""; EM.mountTeacher("exPaneMarks", me); }
  }

  /* ---------------- upcoming chips ---------------- */
  function loadUpcoming() {
    /* the summary API always reports allCompleted=false, so the syllabus status comes from the exam schedule itself */
    Promise.all([P.api("getTeacherUpcomingExamsSummary", [me], { overlay: false }), P.api("getTeacherAssignedExamsForSyllabus", [me], { overlay: false }).catch(function () { return null; })]).then(function (res) {
      var list = res[0], sched = res[1], has = {};
      (sched || []).forEach(function (x) { has[x.grade + "|" + x.subject + "|" + String(x.date || "").slice(0, 10)] = x.hasSyllabus === true; });
      list = list || []; var box = $("exUpcoming");
      if (!list.length) { box.innerHTML = ""; return; }
      var chips = list.map(function (e) {
        var dl = e.daysLeft, label = dl === 0 ? "Today" : (dl === 1 ? "Tomorrow" : dl + "d");
        var cls = dl <= 3 ? "r" : (dl <= 7 ? "a" : "g");
        var k = e.grade + "|" + e.subject + "|" + String(e.dateStr || "").slice(0, 10), known = sched && Object.prototype.hasOwnProperty.call(has, k), icon = !known ? "event" : (has[k] ? "check_circle" : "warning");
        return '<span class="ex-upchip ' + cls + '" data-day="' + esc(e.dateStr) + '" title="' + esc(known ? (has[k] ? "Syllabus added" : "Syllabus not added") : "") + '"><i class="material-icons">' + icon + "</i>" + esc(e.grade) + " · " + esc(e.subject) + " <b>" + label + "</b></span>";
      }).join("");
      box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;color:var(--text-muted);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;"><i class="material-icons" style="font-size:14px;color:var(--accent);">event_upcoming</i> Upcoming Exams</div><div class="ex-chiprow">' + chips + "</div>";
      Array.prototype.forEach.call(box.querySelectorAll(".ex-upchip[data-day]"), function (c) { c.addEventListener("click", function () { openDay(c.getAttribute("data-day")); }); });
    }).catch(function () {});
  }

  /* ---------------- calendar ---------------- */
  function initCalendar() { $("exCalMonth").value = P.thisMonth(); $("exCalMonth").addEventListener("change", loadCalendar); loadCalendar(); }
  function loadCalendar() {
    var m = $("exCalMonth").value; if (!m) return;
    var p = m.split("-"), yy = +p[0], mm = +p[1];
    $("exCalLabel").textContent = new Date(yy, mm - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
    $("exCalGrid").innerHTML = '<div class="ex-loading" style="grid-column:span 7;"><i class="material-icons">sync</i></div>';
    P.api("getTeacherExamCalendarPayload", [me, m], { overlay: false }).then(function (pl) { st.events = (pl && pl.events) || {}; renderCal(yy, mm); }).catch(function (e) { $("exCalGrid").innerHTML = '<div class="ex-empty" style="grid-column:span 7;"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>"; });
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
      var es = String(e.subject || "").trim().toLowerCase();
      var en = String(e.examName || "").trim().toLowerCase();
      var match = st.assignedList.find(function (x) {
        return String(x.grade || "").trim().toLowerCase() === String(e.grade || "").trim().toLowerCase() &&
          String(x.subject || "").trim().toLowerCase() === es &&
          String(x.examName || "").trim().toLowerCase() === en &&
          (!x.date || x.date === ds);
      });
      return match ? match.rowId : null;
    }
    // From the date itself: the saved day is not updated when a date is changed.
    function dayName(iso) {
      var p = iso.split("-");
      return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(+p[0], +p[1] - 1, +p[2]).getDay()] || "";
    }
    function openDay(ds) {
      var list = st.events[ds] || [];
      $("exDayTitle").textContent = "Exams on " + P.prettyDate(ds);
      if (!list.length) { $("exDayBody").innerHTML = '<div class="ex-empty"><i class="material-icons">event_busy</i>No exams on this date.</div>'; P.openModal("exDayModal"); return; }
      $("exDayBody").innerHTML = list.map(function (e, i) {
        var rowId = resolveExamRowId(e, ds);
        var hasSyl = !!e.syllabus;
        var cta = "";
        if (rowId) {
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
          P.closeModal("exDayModal");
          openPicker(+b.getAttribute("data-day-addsyl"), b.getAttribute("data-grade"), b.getAttribute("data-subject"));
        });
      });

      P.openModal("exDayModal");
    }

  /* ---------------- pending syllabus / assigned exams ---------------- */
  function loadPending() {
    P.api("getTeacherAssignedExamsForSyllabus", [me], { overlay: false }).then(function (list) {
      list = list || [];
      st.assignedList = list;
      var pending = list.filter(function (e) { return !e.hasSyllabus; });
      var withSyl = list.filter(function (e) { return e.hasSyllabus; });
      var host = $("exPending"), html = "";
      if (!list.length) { host.innerHTML = '<div class="ex-sechead"><i class="material-icons">assignment</i> Your assigned exams</div><div class="ex-empty"><i class="material-icons">event_busy</i>No exams assigned to your classes yet.</div>'; return; }
      if (pending.length) { html += '<div class="ex-sechead pending"><i class="material-icons">assignment_late</i> Syllabus required · ' + pending.length + "</div>" + pending.map(function (e) { return teacherCard(e, true); }).join(""); }
      if (withSyl.length) { html += '<div class="ex-sechead"><i class="material-icons">check_circle</i> Syllabus set · ' + withSyl.length + "</div>" + withSyl.map(function (e) { return teacherCard(e, false); }).join(""); }
      host.innerHTML = html;
      Array.prototype.forEach.call(host.querySelectorAll("[data-addsyl]"), function (b) { b.addEventListener("click", function () { openPicker(+b.getAttribute("data-addsyl"), b.getAttribute("data-grade"), b.getAttribute("data-subject")); }); });
    }).catch(function () {});
  }
  function teacherCard(e, needsSyl) {
    var cls = needsSyl ? "psyl" : (e.isCompleted ? "completed" : "sched");
    var dateChip = e.date ? '<span><i class="material-icons">event</i>' + esc(e.date) + "</span>" : '<span style="color:var(--warning);"><i class="material-icons">event_busy</i>Date not set</span>';
    var mk = e.marks ? '<span><i class="material-icons">grade</i>' + esc(e.marks) + " marks</span>" : "";
    var cta = needsSyl
      ? '<button class="ex-abtn accent" data-addsyl="' + e.rowId + '" data-grade="' + esc(e.grade) + '" data-subject="' + esc(e.subject) + '"><i class="material-icons">library_books</i> Add Syllabus</button>'
      : '<span class="ex-status sched"><i class="material-icons" style="font-size:12px;">lock</i> Locked — contact management</span>';
    var syl = e.hasSyllabus ? '<div class="ex-syl"><b>Syllabus:</b> ' + esc((e.lessons || []).join("; ")) + "</div>" : '<div class="ex-syl empty">Syllabus not yet added</div>';
    return '<div class="ex-card ' + cls + '"><div><div class="t">' + esc(e.examName) + '</div><div class="meta"><span><i class="material-icons">groups</i>' + esc(e.gradeLabel || e.grade) + "</span><span><i class='material-icons'>menu_book</i>" + esc(e.subject) + "</span>" + dateChip + mk + "</div></div><div class='ex-cardacts'>" + cta + "</div>" + syl + "</div>";
  }
  function openPicker(rowId, grade, subject) {
    st.pickRow = rowId; st.pickCtx = { grade: grade, subject: subject };
    $("exPickBody").innerHTML = '<div class="ex-loading"><i class="material-icons">sync</i></div>';
    P.openModal("exPickModal");

    var fetchLessons = P.api("getSyllabusMasterLessons", [grade, subject], { overlay: false });
    var fetchAssigned = (st.assignedList && st.assignedList.length)
      ? Promise.resolve(st.assignedList)
      : P.api("getTeacherAssignedExamsForSyllabus", [me], { overlay: false }).then(function (l) { st.assignedList = l || []; return st.assignedList; }).catch(function () { return []; });

    Promise.all([fetchLessons, fetchAssigned]).then(function (res) {
      var list = res[0] || [];
      var assignedList = res[1] || [];
      if (!list || !list.length) { $("exPickBody").innerHTML = '<div class="ex-empty"><i class="material-icons">inbox</i>No lessons found in Syllabus Master for this class/subject.</div>'; return; }
      $("exPickBody").innerHTML = list.map(function (l, i) {
        var mappedExams = findExamsForLesson(l.name, assignedList, rowId, grade, subject);
        var mappedTag = mappedExams.length ? ('<span class="ex-mapped-tag" title="Already mapped in: ' + esc(mappedExams.join(', ')) + '"><i class="material-icons">history_edu</i>' + esc(mappedExams.join(', ')) + '</span>') : '';
        return '<label class="ex-pickitem" data-name="' + esc(l.name) + '"><input type="checkbox"><span class="no">' + esc(l.lessonNo || (i + 1)) + '</span><span class="nm">' + esc(l.name) + mappedTag + '</span><span class="mo">' + esc(l.targetMonth || "") + "</span></label>";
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
    P.api("teacherAddExamSyllabus", [st.pickRow, picked, me]).then(function (res) {
      if (res && res.success) { P.closeModal("exPickModal"); toast("Syllabus added.", "ok"); loadPending(); loadCalendar(); }
      else toast("Save failed: " + ((res && res.error) || "unknown"), "err");
    }).catch(function (e) { toast("Error: " + (e.message || e), "err"); });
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
})();
