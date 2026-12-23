/* teacher-dashboard-logic.js — pure, DOM-free rules behind the teacher's home dashboard.
   Reuses HomeLogic (campuses, India time, syllabus overdue rule). Only reshapes what existing modules already return. */
(function () {
  "use strict";
  var H = window.HomeLogic;
  var S = function (v) { return (v == null ? "" : String(v)).trim(); };

  function cleanName(n) {
    return S(n).replace(/^(?:MR\.|MRS\.|MS\.|DR\.|SIR|MADAM)\s+/i, "").replace(/\s+(?:SIR|MADAM)$/i, "").trim();
  }
  function normCampus(v) { var c = S(v).toLowerCase(); return /prim/.test(c) ? "Primary" : /high|sec/.test(c) ? "High School" : ""; }

  /* ---------- attendance ---------- */
  /* One session of one class: done | pending | later (not started yet) | holiday | closed (no school today) */
  function sessionState(row, hol, key, from, nowMin, isSchoolDay) {
    if (!isSchoolDay) return { state: "closed" };
    if (hol && hol[key]) return { state: "holiday", reason: S(hol.reason) || "Holiday" };
    if (row && S(row.status) === "Completed") return { state: "done", present: row.present, total: row.total };
    return { state: nowMin >= from ? "pending" : "later" };
  }
  function holFor(holidays, cls) { var per = (holidays && holidays.perClass) || {}; return per[cls] || per.ALL || null; }
  var SESS = [["morning", "blocksMorning", "morningFrom", "Morning"], ["afternoon", "blocksAfternoon", "afternoonFrom", "Afternoon"]];

  function classAttendance(summary, cls, holidays, nowMin, isSchoolDay) {
    var row = (summary || []).filter(function (r) { return S(r.className) === S(cls); })[0];
    if (!row) return null;
    var hol = holFor(holidays, cls), out = { className: S(cls), pending: 0 };
    SESS.forEach(function (s) { var st = sessionState(row[s[0]], hol, s[1], H.CFG[s[2]], nowMin, isSchoolDay); out[s[0]] = st; if (st.state === "pending") out.pending++; });
    return out;
  }
  /* Teachers without a class of their own: which classes of their campus (or all) still have attendance to mark. */
  function campusAttendance(summary, campus, holidays, nowMin, isSchoolDay) {
    var list = [];
    (summary || []).forEach(function (r) {
      if (campus && H.campusOf(r.className) !== campus) return;
      var hol = holFor(holidays, r.className), miss = [];
      SESS.forEach(function (s) { if (sessionState(r[s[0]], hol, s[1], H.CFG[s[2]], nowMin, isSchoolDay).state === "pending") miss.push(s[3]); });
      if (miss.length) list.push({ className: S(r.className), sessions: miss });
    });
    list.sort(function (a, b) { return H.byGrade(a.className, b.className); });
    return list;
  }

  /* ---------- fee follow-up (rows already annotated with _p by FollowupPresentation) ---------- */
  function feeView(rows) {
    var c = { call: 0, overdue: 0, dueToday: 0, admin: 0, hold: 0, met: 0 }, list = [];
    (rows || []).forEach(function (r) {
      var p = r._p; if (!p) return; var g = p.group; if (c[g] != null) c[g]++;
      if (g === "call") { if (p.overdue) c.overdue++; if (p.dueToday) c.dueToday++; }
      if (g === "call" && p.callNow) list.push({ name: S(r.name), tag: p.overdue ? "Overdue" : p.dueToday ? "Due today" : "Call now", rank: p.overdue ? 0 : p.dueToday ? 1 : 2 });
    });
    list.sort(function (a, b) { return a.rank - b.rank || a.name.localeCompare(b.name); });
    return { counts: c, pending: c.call, list: list };
  }

  /* ---------- exams & marks ----------
     Upcoming exams come from the teacher's own exam schedule (getTeacherAssignedExamsForSyllabus), because that carries whether the
     syllabus was actually added. (getTeacherUpcomingExamsSummary hard-codes allCompleted=false, so it cannot be used for this.)
     Marks: marksGetTeacherExamOptions lists EVERY exam whose date has passed, one row per component, whether or not marks were
     entered. So the options are collapsed to one target per class+subject+assessment, and a target is pending only when its marks
     grid really is empty. */
  function dayDiff(fromIso, toIso) { var a = S(fromIso).split("-"), b = S(toIso).split("-"); return Math.round((Date.UTC(+b[0], +b[1] - 1, +b[2]) - Date.UTC(+a[0], +a[1] - 1, +a[2])) / 86400000); }
  function upcomingExams(assigned, todayIso) {
    var best = {};
    (assigned || []).forEach(function (e) {
      var d = S(e.date).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < todayIso) return;
      var k = S(e.grade) + "|" + S(e.subject);
      var has = e.hasSyllabus === true || (Array.isArray(e.lessons) && e.lessons.length > 0);
      if (best[k] && d === best[k].dateStr) { best[k].hasSyllabus = best[k].hasSyllabus || has; return; }
      if (!best[k] || d < best[k].dateStr) best[k] = { grade: S(e.grade), subject: S(e.subject), dateStr: d, daysLeft: dayDiff(todayIso, d), examName: S(e.examName), hasSyllabus: has };
    });
    return Object.keys(best).map(function (k) { return best[k]; }).sort(function (x, y) { return x.daysLeft - y.daysLeft || H.byGrade(x.grade, y.grade); });
  }
  /* one target per class+subject+assessment; locked assessments are skipped (the teacher cannot enter marks there) */
  function marksTargets(marksOpts) {
    var opts = (marksOpts && marksOpts.options) || {}, seen = {}, out = [];
    Object.keys(opts).forEach(function (cls) {
      (opts[cls] || []).forEach(function (o) {
        if (o.locked) return;
        var subject = S(o.subject || o.subj), bucket = S(o.bucket || o.examName), k = cls + "|" + subject + "|" + bucket;
        if (!seen[k]) { seen[k] = { className: S(o.className || cls), subject: subject, bucket: bucket, components: [] }; out.push(seen[k]); }
        var c = S(o.component); if (c && seen[k].components.indexOf(c) < 0) seen[k].components.push(c);
      });
    });
    return out.sort(function (a, b) { return H.byGrade(a.className, b.className); });
  }
  /* a marks grid {rows:[{scored, absent}]} has marks in it when any student has a score or is marked absent */
  function gridHasMarks(grid) { return !!(grid && Array.isArray(grid.rows) && grid.rows.some(function (r) { return r.absent === true || (r.scored !== "" && r.scored != null); })); }
  /* grids[i] is an array with one grid (or null if it could not be read) per component of targets[i]. Unreadable => not reported. */
  function marksPending(targets, grids) {
    return (targets || []).filter(function (t, i) {
      var g = grids[i]; if (!Array.isArray(g) || !g.length || g.some(function (x) { return !x; })) return false;
      return !g.some(gridHasMarks);
    });
  }
  /* same answer from getTeacherExamsHome().marksStatus: "class|subject|assessment|component" -> true (has marks), false (empty), null (unreadable) */
  function marksPendingFromStatus(targets, status) {
    return (targets || []).filter(function (t) {
      return (t.components.length ? t.components : ["DIRECT"]).every(function (c) { return !!status && status[[t.className, t.subject, t.bucket, c].join("|")] === false; });
    });
  }
  function examsView(assigned, pendingMarks, todayIso) {
    var up = upcomingExams(assigned, todayIso), marks = pendingMarks || [], missing = up.filter(function (e) { return !e.hasSyllabus; }).length;
    return { upcoming: up, syllabusMissing: missing, marks: marks, pending: marks.length + missing };
  }

  /* ---------- syllabus: same rule as the Syllabus Tracker, for this teacher's own class-subjects ---------- */
  function syllabusView(pairs, catalogs, todayIso) {
    var report = [];
    (pairs || []).forEach(function (pr, i) {
      var cat = catalogs[i]; if (!Array.isArray(cat)) return;
      report.push({ grade: pr.className, subject: pr.subject, teacherName: "", lessonsList: cat.map(function (l) {
        return { type: l.type, targetMonth: l.targetMonth, completed: S(l.currentState).toUpperCase() === "TRUE" || l.completed === true }; }) });
    });
    var v = H.syllabusView(report, todayIso), total = v.rows.reduce(function (n, r) { return n + r.overdue; }, 0);
    return { rows: v.rows, overdue: total, checked: report.length, asked: (pairs || []).length };
  }

  window.TeacherLogic = { cleanName: cleanName, normCampus: normCampus, classAttendance: classAttendance, campusAttendance: campusAttendance, feeView: feeView, examsView: examsView, upcomingExams: upcomingExams, marksTargets: marksTargets, marksPending: marksPending, marksPendingFromStatus: marksPendingFromStatus, gridHasMarks: gridHasMarks, syllabusView: syllabusView };
})();
