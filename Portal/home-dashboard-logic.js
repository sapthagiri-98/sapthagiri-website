/* home-dashboard-logic.js — pure, DOM-free rules behind the Management home dashboard.
   Everything here only reshapes data that the existing modules already return (student attendance, staff punches,
   fee follow-up, exams, timetable, syllabus). Nothing is written anywhere and no number is invented. */
(function () {
  "use strict";
  var S = function (v) { return (v == null ? "" : String(v)).trim(); };
  var N = function (v) { var n = Number(v); return isNaN(n) ? 0 : n; };

  /* ---- tunable school-day constants (minutes after midnight, India time) ---- */
  var CFG = {
    morningFrom: 9 * 60,          // a class is "pending" in the morning once this time has passed
    afternoonFrom: 13 * 60 + 30,  // ...and in the afternoon once this time has passed
    absentAfter: 30               // no punch this many minutes after the first shift start => counted absent
  };

  /* ---- campuses ---- */
  function gradeNo(c) {
    var k = S(c).toUpperCase().replace(/\s+/g, "");
    if (k.indexOf("NURSERY") === 0) return 0;
    if (k === "LKG") return 1;
    if (k === "UKG") return 2;
    var m = k.match(/(\d{1,2})/);
    return m ? 100 + parseInt(m[1], 10) : 999;
  }
  function campusOf(c) { var g = gradeNo(c); return g <= 105 ? "Primary" : "High School"; }   // Nursery–Class 5 | Class 6–10
  function classLabel(c) { var k = S(c); return /^\d+$/.test(k) ? "Class " + k : k; }
  function shortClass(c) { return S(c).replace(/^class\s*/i, "").replace(/^grade\s*/i, ""); }
  function byGrade(a, b) { return gradeNo(a) - gradeNo(b); }

  /* ---- time ---- */
  function istNow(now) {
    var parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now || new Date());
    var o = {}; parts.forEach(function (p) { if (p.type !== "literal") o[p.type] = p.value; });
    var date = o.year + "-" + o.month + "-" + o.day, h = parseInt(o.hour, 10) % 24, m = parseInt(o.minute, 10);
    var wd = new Date(date + "T00:00:00Z").getUTCDay();
    return { date: date, minutes: h * 60 + m, weekday: wd, month: date.slice(0, 7) };
  }
  function toMin(v) {
    var s = S(v); if (!s || s === "-") return null;
    if (s.indexOf(" ") >= 0) s = s.split(" ").pop();
    var p = s.split(":"), h = parseInt(p[0], 10), m = parseInt(p[1], 10);
    return isNaN(h) || isNaN(m) ? null : h * 60 + m;
  }
  function addDays(iso, n) { return new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10); }
  function pct(a, b) { return b > 0 ? Math.round((a / b) * 100) : null; }

  /* ---------------------------------------------------------------- 1. student attendance */
  /* summary = getClassAttendanceSummary(date) rows: { className, morning:{total,present,status}, afternoon:{...} }
     holidays = getHolidaysForDate(date): { perClass:{ ALL|className:{blocksMorning,blocksAfternoon,reason} } } */
  function attendanceView(summary, holidays, nowMin, isSchoolDay) {
    var per = (holidays && holidays.perClass) || {};
    var campuses = { "Primary": mk(), "High School": mk() };
    function mk() { return { morning: sess(), afternoon: sess() }; }
    function sess() { return { classes: 0, done: 0, present: 0, students: 0, pending: [], blocked: 0, reason: "" }; }
    (summary || []).forEach(function (r) {
      var cp = campuses[campusOf(r.className)], h = per[r.className] || per.ALL || null;
      [["morning", "blocksMorning"], ["afternoon", "blocksAfternoon"]].forEach(function (pair) {
        var s = cp[pair[0]], row = r[pair[0]] || { total: 0, present: 0, status: "" };
        if (h && h[pair[1]]) { s.blocked++; s.reason = S(h.reason) || "Holiday"; return; }   // holiday for this session: class not expected
        s.classes++;
        if (S(row.status) === "Completed") { s.done++; s.present += N(row.present); s.students += N(row.total); }
        else s.pending.push(r.className);
      });
    });
    var from = { morning: CFG.morningFrom, afternoon: CFG.afternoonFrom };
    var out = { campuses: {}, total: { morning: { present: 0, students: 0 }, afternoon: { present: 0, students: 0 }, all: { present: 0, students: 0 } } };
    Object.keys(campuses).forEach(function (name) {
      var c = campuses[name], o = {};
      ["morning", "afternoon"].forEach(function (k) {
        var s = c[k];
        s.pending.sort(byGrade);
        var started = isSchoolDay && nowMin >= from[k];
        o[k] = { classes: s.classes, done: s.done, pct: pct(s.present, s.students), present: s.present, students: s.students,
          holiday: s.classes === 0 && s.blocked > 0 ? s.reason : "", pending: started ? s.pending.slice() : [], notStarted: !started && s.done === 0 && s.classes > 0, allDone: s.classes > 0 && s.done === s.classes };
        out.total[k].present += s.present; out.total[k].students += s.students;
        out.total.all.present += s.present; out.total.all.students += s.students;
      });
      out.campuses[name] = o;
    });
    ["morning", "afternoon", "all"].forEach(function (k) { out.total[k].pct = pct(out.total[k].present, out.total[k].students); });
    return out;
  }
  /* overall % present for one past day (only sessions that were actually saved), used by the trend line */
  function dayPct(summary) {
    var p = 0, t = 0;
    (summary || []).forEach(function (r) { ["morning", "afternoon"].forEach(function (k) { var x = r[k]; if (x && S(x.status) === "Completed") { p += N(x.present); t += N(x.total); } }); });
    return pct(p, t);
  }

  /* ---------------------------------------------------------------- 2. staff attendance (time-aware) */
  /* todayMap = calendarMap[today] from getManagementMonthlyBulkPayload: { Present:[], Late:[], Absent:[], HalfDay:[], Leave:[] }.
     Absent and Leave are one group. A Half Day is only declared once the staff member's LAST scheduled out-time has passed;
     before that the person is simply counted as on time / late (their day is not over). Someone with no punch is "not due yet"
     until the first shift start + CFG.absentAfter minutes, and only then counted absent. */
  function lastOut(r) {
    var dual = S(r.shiftType).toUpperCase() === "DUAL";
    var o = dual ? toMin(r.s2Out) : null; if (o == null) o = toMin(r.s1Out); return o;
  }
  function staffView(todayMap, nowMin) {
    var m = todayMap || {}, out = { onTime: [], late: [], absent: [], halfDay: [], notDue: [], total: 0 };
    (m.Present || []).forEach(function (r) { out.onTime.push(r); });
    (m.Late || []).forEach(function (r) { out.late.push(r); });
    (m.Leave || []).forEach(function (r) { out.absent.push(r); });
    (m.HalfDay || []).forEach(function (r) {
      var lo = lastOut(r);
      if (lo != null && nowMin < lo) { (N(r.lateByMinutes) > 0 ? out.late : out.onTime).push(r); }   // day not over yet: do not call it a half day
      else out.halfDay.push(r);
    });
    (m.Absent || []).forEach(function (r) {
      var first = toMin(r.s1In);
      if (first != null && nowMin < first + CFG.absentAfter) out.notDue.push(r);                      // shift has barely started / not started
      else out.absent.push(r);
    });
    out.total = out.onTime.length + out.late.length + out.absent.length + out.halfDay.length;
    return out;
  }

  /* ---------------------------------------------------------------- 3. fees */
  /* overview = fuAdminOverview(): one entry per class, each with a compact `rows` list carrying `workflow` */
  function feeView(overview, collection, today) {
    var v = { call: 0, hold: 0, met: 0, admin: 0, total: 0, overdue: 0, dueToday: 0, contactedToday: 0, overdueClasses: [] };
    (overview || []).forEach(function (c) {
      var od = 0;
      (c.rows || []).forEach(function (r) {
        var w = r.workflow || {}; v.total++;
        if (w.group === "CALL") { v.call++; if (w.overdue) { v.overdue++; od++; } if (w.dueToday) v.dueToday++; }
        else if (w.group === "HOLD") v.hold++; else if (w.group === "MET") v.met++; else if (w.group === "ADMIN") v.admin++;
        if (r.lastContactOn === today) v.contactedToday++;
      });
      if (od) v.overdueClasses.push({ cls: c.label || c.code, n: od });
    });
    v.overdueClasses.sort(function (a, b) { return b.n - a.n; });
    var rows = (collection && collection.rows) || [], modes = {}, sum = 0;
    rows.forEach(function (x) { var a = N(x.amount); sum += a; var k = S(x.mode) || "Other"; modes[k] = (modes[k] || 0) + a; });
    v.payments = { count: rows.length, amount: sum, modes: Object.keys(modes).map(function (k) { return { mode: k, amount: modes[k] }; }).sort(function (a, b) { return b.amount - a.amount; }) };
    return v;
  }

  /* ---------------------------------------------------------------- 4. exams today */
  function examsView(list) {
    var by = {};
    (list || []).forEach(function (e) {
      var c = S(e.gradeLabel || e.grade), k = c + "|" + S(e.examName);
      (by[k] = by[k] || { cls: c, exam: S(e.examName), subjects: [] }).subjects.push(S(e.subject));
    });
    return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return byGrade(a.cls, b.cls); });
  }

  /* ---------------------------------------------------------------- 5. classes that need cover */
  function normName(s) { return S(s).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim(); }
  /* grids = { Primary: ttGetGrid rows, High: ttGetGrid rows } for today's weekday; absent = staff rows (with .name) */
  function coverView(absent, grids, allStaffNames) {
    var staff = (allStaffNames || []).map(normName);
    function matches(cellTeacher, person) {
      var c = normName(cellTeacher), p = normName(person); if (!c || !p) return false;
      if (c === p) return true;
      var ct = c.split(" "), pt = p.split(" ");
      if (!ct.every(function (t) { return pt.indexOf(t) >= 0; })) return false;            // "santosh" matches "santosh kumar"
      var hits = staff.filter(function (s) { return s !== p && ct.every(function (t) { return s.split(" ").indexOf(t) >= 0; }); });
      return hits.length === 0;                                                            // ambiguous short names never match
    }
    var out = [];
    (absent || []).forEach(function (p) {
      var items = {};
      ["Primary", "High"].forEach(function (camp) {
        ((grids || {})[camp] || []).forEach(function (row) {
          (row.cells || []).forEach(function (cell) {
            if (!S(cell.subject)) return;
            if (!matches(cell.teacher, p.name)) return;
            var it = items[row.class] = items[row.class] || { cls: row.class, periods: [], subjects: [] };
            it.periods.push(cell.period_no); if (it.subjects.indexOf(S(cell.subject)) < 0) it.subjects.push(S(cell.subject));
          });
        });
      });
      var list = Object.keys(items).map(function (k) { return items[k]; }).sort(function (a, b) { return byGrade(a.cls, b.cls); });
      if (list.length) out.push({ teacher: p.name, items: list, periods: list.reduce(function (s, i) { return s + i.periods.length; }, 0) });
    });
    return out.sort(function (a, b) { return b.periods - a.periods; });
  }

  /* ---------------------------------------------------------------- 6. syllabus behind plan */
  /* report = getManagementTimelineAuditReport() rows: { grade, subject, teacherName, lessonsList:[{ type, targetMonth, completed }] }.
     Same rule as the Syllabus Tracker: a lesson is behind when its target month (academic year June→May) has passed and it is not completed. */
  var ACAD = ["june", "july", "august", "september", "october", "november", "december", "january", "february", "march", "april", "may"];
  var A3 = { jan: "january", feb: "february", mar: "march", apr: "april", may: "may", jun: "june", jul: "july", aug: "august", sep: "september", oct: "october", nov: "november", dec: "december" };
  function monthIdx(v) { var k = S(v).toLowerCase().replace(/[^a-z]/g, ""); if (!k) return -1; var i = ACAD.indexOf(k); return i >= 0 ? i : ACAD.indexOf(A3[k.substring(0, 3)] || ""); }
  function curMonthIdx(isoDate) { return (parseInt(S(isoDate).slice(5, 7), 10) - 1 + 7) % 12; }       // Jan -> 7 ... Dec -> 6, Jun -> 0
  function monthLabel(i) { return ACAD[i] ? ACAD[i].charAt(0).toUpperCase() + ACAD[i].slice(1, 3) : ""; }
  function syllabusView(report, todayIso) {
    var cur = curMonthIdx(todayIso), rows = [], tracked = 0;
    (report || []).forEach(function (r) {
      var due = 0, overdue = 0, oldest = 99;
      (r.lessonsList || []).forEach(function (l) {
        if (l.type === "SpokenEnglish") return;                                              // day-wise programme: no target month
        var mi = monthIdx(l.targetMonth); if (mi < 0 || mi >= cur) return;                    // not due yet (or no target month)
        due++; var done = l.completed === true || S(l.completed).toLowerCase() === "true";
        if (!done) { overdue++; oldest = Math.min(oldest, mi); }
      });
      if (due) tracked++;
      if (overdue) rows.push({ classCode: S(r.grade), subject: S(r.subject), teacher: S(r.teacherName), due: due, overdue: overdue, doneDue: due - overdue, since: monthLabel(oldest), oldest: oldest });
    });
    rows.sort(function (a, b) { return b.overdue - a.overdue || a.oldest - b.oldest || byGrade(a.classCode, b.classCode); });
    return { rows: rows, tracked: tracked };
  }

  window.HomeLogic = {
    CFG: CFG, campusOf: campusOf, classLabel: classLabel, shortClass: shortClass, byGrade: byGrade, istNow: istNow, addDays: addDays, pct: pct,
    attendanceView: attendanceView, dayPct: dayPct, staffView: staffView, feeView: feeView, examsView: examsView, coverView: coverView, syllabusView: syllabusView
  };
})();
